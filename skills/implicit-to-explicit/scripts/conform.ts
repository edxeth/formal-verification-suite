// ledger conform: walks an explicit XState 5 machine and checks each of its transitions against the machine's TLA+
// model with everystate conform. references/make-explicit.md ("Check the XState machine against its model") says what
// it maps, what it refuses and what its exits mean.
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { jsonResult, loadView, sh } from "./ledger.ts";

type J = Record<string, any>;
type Io = { out: (s: string) => void; err: (s: string) => void };

// The walk stops with exit 2 past this many transitions: about 10 ms of everystate each when they come one at a time.
const LIMIT = 5000;

// Every reason the check cannot run is an error whose message starts "conform: "; conformCmd prints it with exit 2.
const refuse = (why: string): never => {
  throw new Error("conform: " + why);
};

// TLC configuration keywords: a name after one of these belongs to its section.
const CFG_KEYWORDS = new Set(["CONSTANT", "CONSTANTS", "INIT", "NEXT", "SPECIFICATION", "INVARIANT", "INVARIANTS", "PROPERTY", "PROPERTIES", "CONSTRAINT", "CONSTRAINTS", "ACTION_CONSTRAINT", "ACTION_CONSTRAINTS", "SYMMETRY", "VIEW", "CHECK_DEADLOCK", "POSTCONDITION", "ALIAS"]);

/**
 * The configuration text with the named invariants taken out of its INVARIANT sections; comments, strings and
 * every other section stay as they are.
 *
 * @param cfg - The text of a TLC configuration file.
 * @param names - The invariants to leave out.
 * @returns The new text.
 */
export function withoutInvariants(cfg: string, names: string[]): string {
  const masked = cfg.replace(/\(\*[\s\S]*?\*\)|\\\*[^\n]*|"(?:[^"\\\n]|\\.)*"/g, (m) => m.replace(/[^\n]/g, " "));
  const cuts: number[][] = [];
  let section = "";
  for (const m of masked.matchAll(/[A-Za-z_][A-Za-z0-9_]*/g)) {
    if (CFG_KEYWORDS.has(m[0])) section = m[0];
    else if ((section === "INVARIANT" || section === "INVARIANTS") && names.includes(m[0])) cuts.push([m.index, m.index + m[0].length]);
  }
  let text = cfg;
  for (const [a, b] of cuts.reverse()) text = text.slice(0, a) + text.slice(b);
  return text;
}

// The project's XState, resolved from the machine's module so that the walk and the machine share one copy.
async function xstateOf(module: string): Promise<{ createActor: (m: J) => J; getAdjacencyMap: (m: J, o: J) => J; via: string }> {
  const req = createRequire(module);
  let version: string;
  let main: J;
  try {
    version = JSON.parse(fs.readFileSync(req.resolve("xstate/package.json"), "utf8")).version;
    main = await import(pathToFileURL(req.resolve("xstate")).href);
  } catch {
    return refuse("the project of " + module + " has no xstate package");
  }
  if (!version.startsWith("5.")) refuse("the project's xstate is " + version + "; this check needs XState 5");
  for (const name of ["xstate/graph", "@xstate/graph"]) {
    let file: string;
    try {
      file = req.resolve(name);
    } catch {
      continue;
    }
    const g = await import(pathToFileURL(file).href);
    if (typeof g.getAdjacencyMap === "function") return { createActor: main.createActor, getAdjacencyMap: g.getAdjacencyMap, via: name + " (xstate " + version + ")" };
  }
  return refuse("the project's xstate " + version + " has no xstate/graph (XState ships it from 5.20) and the project has no @xstate/graph; make-explicit.md names the version that fits");
}

const isMachine = (x: unknown): x is J => typeof x === "object" && x !== null && typeof (x as J).getInitialSnapshot === "function" && typeof (x as J).transition === "function" && typeof (x as J).root === "object";

async function machineOf(spec: string): Promise<{ machine: J; file: string; name: string }> {
  const hash = spec.lastIndexOf("#");
  const file = path.resolve(hash > 0 ? spec.slice(0, hash) : spec);
  const wanted = hash > 0 ? spec.slice(hash + 1) : null;
  if (!fs.existsSync(file)) refuse("no file " + file);
  let mod: J = {};
  try {
    mod = await import(pathToFileURL(file).href);
  } catch (e) {
    refuse("cannot load " + file + ": " + (e as Error).message.split("\n")[0] + (file.endsWith(".ts") ? " (Node runs a TypeScript file whose own imports name their files with the extension; else point --xstate at the built JavaScript)" : ""));
  }
  const machines = Object.entries(mod).filter(([, v]) => isMachine(v));
  if (wanted !== null) {
    if (!isMachine(mod[wanted])) refuse(file + " exports no XState machine " + JSON.stringify(wanted) + "; its machines: " + (machines.map(([k]) => k).join(", ") || "none"));
    return { machine: mod[wanted], file, name: wanted };
  }
  if (machines.length !== 1) refuse(file + " exports " + (machines.length === 0 ? "no XState machine" : machines.length + " machines (" + machines.map(([k]) => k).join(", ") + "); name one as --xstate " + spec + "#NAME"));
  return { machine: machines[0][1], file, name: machines[0][0] };
}

// The first part of the machine that the check cannot turn into steps of the model, in words, or null. An invoked
// or spawned actor and a delayed event happen outside the transition that the walk takes; a state whose children are
// partly atomic and partly nested has a value that is a name in one and a record in the other, which a TLA+ variable
// cannot compare.
function unmappable(machine: J): string | null {
  const impl: J = machine.implementations?.actions ?? {};
  const resolve = (a: unknown): unknown => (typeof a === "string" ? impl[a] : typeof a === "object" && a !== null && typeof (a as J).type === "string" && impl[(a as J).type] ? impl[(a as J).type] : a);
  const visit = (node: J): string | null => {
    const at = "state " + JSON.stringify(node.id);
    if (node.invoke?.length) return at + " invokes an actor (invoke)";
    if (node.after?.length) return at + " has a delayed event (after)";
    for (const key of node.transitions.keys()) if (key === "*" || key.endsWith(".*")) return at + " handles a wildcard event " + JSON.stringify(key) + ", which the walk cannot list";
    const transitions: J[] = [...node.transitions.values()].flat();
    const actions = [...node.entry, ...node.exit, ...transitions.flatMap((t) => t.actions ?? []), ...(node.always ?? []).flatMap((t: J) => t.actions ?? [])].map(resolve);
    for (const a of actions) {
      if (typeof a !== "function" && (typeof a !== "object" || a === null)) continue;
      const act = a as J;
      if (act.type === "xstate.spawnChild") return at + " spawns an actor (spawnChild)";
      if (act.delay !== undefined) return at + " sends a delayed event (" + String(act.type).replace(/^xstate\./, "") + " with a delay)";
    }
    const kids: J[] = Object.values(node.states as J).filter((k: J) => k.type !== "history");
    if (node.type === "compound") {
      const leaves = kids.filter((k) => k.type === "atomic" || k.type === "final").map((k) => k.key);
      const nested = kids.filter((k) => k.type === "compound" || k.type === "parallel").map((k) => k.key);
      if (leaves.length && nested.length) return at + " has children of two shapes (" + leaves.join(", ") + " without children; " + nested.join(", ") + " with children), so its value is a name in one and a record in the other, which a TLA+ variable cannot compare";
    }
    for (const child of kids) {
      const r = visit(child);
      if (r) return r;
    }
    return null;
  };
  return visit(machine.root);
}

// Every transition the machine defines, each with a name for the reader.
function inventory(machine: J): Map<unknown, string> {
  const all = new Map<unknown, string>();
  const visit = (node: J): void => {
    for (const [event, defs] of node.transitions as Map<string, J[]>) defs.forEach((d, i) => all.set(d, node.id + " on " + event + (defs.length > 1 ? " (branch " + (i + 1) + ")" : "")));
    (node.always ?? []).forEach((d: J, i: number, defs: J[]) => all.set(d, node.id + " always" + (defs.length > 1 ? " (branch " + (i + 1) + ")" : "")));
    for (const child of Object.values(node.states as J)) visit(child as J);
  };
  visit(machine.root);
  return all;
}

// What JSON cannot hold in a value, named, or null: the walk and everystate compare JSON.
function notJson(x: unknown): string | null {
  if (x === null || typeof x === "string" || typeof x === "boolean") return null;
  if (typeof x === "number") return Number.isFinite(x) ? null : String(x);
  if (x === undefined) return "undefined";
  if (typeof x !== "object") return "a " + typeof x;
  if (Array.isArray(x)) {
    for (const v of x) {
      const r = notJson(v);
      if (r) return r;
    }
    return null;
  }
  const proto = Object.getPrototypeOf(x);
  if (proto !== Object.prototype && proto !== null) return "a " + (proto?.constructor?.name ?? "object of a class");
  for (const v of Object.values(x)) {
    const r = notJson(v);
    if (r) return r;
  }
  return null;
}

// runs the jobs with at most n at a time; the results in the order of the jobs
async function pool<T>(jobs: (() => Promise<T>)[], n: number): Promise<T[]> {
  const out: T[] = [];
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const i = next++;
      out[i] = await jobs[i]();
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, worker));
  return out;
}

// A state of the walk: the machine's own snapshot, its key (state value, context and history), the model's values,
// the observations of the model from the start (one per step that changed them) and the events that led here.
type Snap = { s: J; key: string; vars: J; model: string };
type Node = Snap & { obs: J[]; events: J[] };
type Verdict = { status: number; result: J | null; output: string };

/**
 * Checks every transition of an explicit XState machine against the code run of its model, and prints the outcome.
 *
 * @param input - The ledger, the repository root its paths are relative to, the machine's id, the module
 * (\`FILE[#EXPORT]\`) and the everystate to run for a spec folder.
 * @param io - Where the outcome is printed.
 * @returns 0 when every transition is a step of the model, 1 when one is not (the first is printed in the view's
 * words), 2 when the check cannot run (the reason is printed).
 */
export async function conformCmd(input: { ledger: J; root: string; machine: string; module: string; engine: (folder: string) => { file: string; via: string } }, io: Io): Promise<number> {
  try {
    return await check(input, io);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    io.err((msg.startsWith("conform: ") ? msg : "conform: the check failed: " + msg) + "\n");
    return 2;
  }
}

async function check(input: { ledger: J; root: string; machine: string; module: string; engine: (folder: string) => { file: string; via: string } }, io: Io): Promise<number> {
  const m: J | undefined = input.ledger.machines?.find((x: J) => x.id === input.machine);
  if (!m) return refuse("no machine " + JSON.stringify(input.machine) + " in the ledger");
  if (!m.model) refuse("machine " + JSON.stringify(m.id) + " has no model; scaffold it and check it first");
  const codeRuns: J[] = m.model.runs.filter((r: J) => r.kind === "code");
  if (codeRuns.length === 0) refuse("machine " + JSON.stringify(m.id) + " has no run of kind \"code\", whose config says what the code must keep");
  const spec = path.join(input.root, ...String(m.model.spec).split("/"));
  const folder = path.dirname(spec);
  const engine = input.engine(folder);
  const view = await loadView(path.join(input.root, ...String(m.model.view).split("/")), m.model.view, "conform", io);
  const { machine, file, name } = await machineOf(input.module);
  const xs = await xstateOf(file);
  const why = unmappable(machine);
  if (why) refuse("the machine " + name + " in " + file + " cannot be checked: " + why);

  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-conform-"));
  try {
    // the model's variables, from everystate itself: a trace of one empty observation, with -behavior
    const probe = path.join(scratch, "probe.jsonl");
    fs.writeFileSync(probe, '{"state":{}}\n');
    const pv = await sh(engine.file, ["conform", "-json", "-behavior", "-config", path.join(folder, codeRuns[0].config), "-trace", probe, spec], { cwd: folder });
    const vars: unknown = jsonResult(pv.output)?.vars;
    if (!Array.isArray(vars)) refuse("everystate gave no variables of " + m.model.spec + " (exit " + pv.status + "):\n" + pv.output.trim());
    const names = vars as string[];
    if (!names.includes("state")) refuse("the model " + m.model.spec + " has no variable \"state\", which holds the machine's state value; its variables: " + names.join(", "));
    const ctxVars = names.filter((v) => v !== "state");

    // the model's words: the view's label for a state, with its values
    const raw = (v: J) => Object.entries(v).map(([k, x]) => k + " = " + JSON.stringify(x)).join(", ");
    const words = (v: J) => {
      try {
        const s = view.state?.(v);
        if (typeof s === "string") return JSON.stringify(s) + " (" + raw(v) + ")";
      } catch {
        // raw values below
      }
      return raw(v);
    };
    const eventWords = (e: J) => {
      const ev = (m.events ?? []).find((x: J) => x.id === String(e.type).toLowerCase().replace(/_/g, "-"));
      return ev ? ev.name + " (" + e.type + ")" : String(e.type);
    };
    const actionWords = (a: string) => {
      try {
        const s = view.step?.(a);
        if (typeof s === "string") return s;
      } catch {
        // the action's name
      }
      return a;
    };

    // A snapshot as the walk keys it and as the model sees it. Its context must be JSON; each model variable other
    // than state is the context field of its name.
    const snaps = new WeakMap<J, Snap>();
    const snap = (s: J): Snap => {
      const known = snaps.get(s);
      if (known) return known;
      const at = " in state " + JSON.stringify(s.value);
      if (s.status === "error") refuse("the machine failed" + at + ": " + String(s.error));
      if (s.children && Object.keys(s.children).length) refuse("the machine holds an actor (" + Object.keys(s.children).join(", ") + ")" + at + ", which the walk cannot map");
      const context: J = s.context ?? {};
      for (const [k, v] of Object.entries(context)) {
        // a field the model lacks may be undefined (JSON leaves it out); a model variable may not
        if (v === undefined && !ctxVars.includes(k)) continue;
        const bad = notJson(v);
        if (bad) refuse("the context field " + JSON.stringify(k) + at + " holds " + bad + ", which JSON cannot hold" + (bad === "undefined" ? " (the walk sends each event without a payload, so an action that stores a field of the event stores undefined)" : ""));
      }
      const o: J = { state: s.value };
      for (const v of ctxVars) {
        if (!(v in context)) refuse("the model's variable " + JSON.stringify(v) + " has no context field of that name in the machine " + name + at + "; name the context field after the variable");
        o[v] = context[v];
      }
      const r = { s, key: JSON.stringify([s.value, context, machine.getPersistedSnapshot(s).historyValue ?? null]), vars: o, model: JSON.stringify(o) };
      snaps.set(s, r);
      return r;
    };

    // Every microstep's transitions, also those taken on a raised event or by always, through XState's inspection.
    const actor = xs.createActor(machine);
    const taken = new Set<unknown>();
    // an observer, not a function: XState 5.13 calls observer.next and wraps a function only from 5.14 on
    actor.system.inspect({ next: (ev: J) => {
      if (ev.type === "@xstate.microstep") for (const t of ev._transitions ?? []) taken.add(t);
    } });
    const scope = { self: actor, system: actor.system, id: "", sessionId: "", defer() {}, logger() {}, stopChild() {}, emit() {}, actionExecutor() {} };
    const logic = Object.create(machine, { transition: { value: (s: J, e: J) => machine.transition(s, e, scope) } });
    // one step out of a snapshot: XState's graph walk from it, stopped at every other state
    const expand = (node: Node): J[] => {
      const adj = xs.getAdjacencyMap(logic, { fromState: node.s, stopWhen: (x: J) => x !== node.s, serializeState: (x: J) => snap(x).key, filterEvents: (_s: J, e: J) => !String(e.type).startsWith("xstate.") });
      return Object.values(adj[node.key]?.transitions ?? {});
    };

    const checkTrace = async (cfg: string, i: number, lines: J[], bounds: boolean): Promise<Verdict> => {
      const f = path.join(scratch, i + ".jsonl");
      fs.writeFileSync(f, lines.map((l) => JSON.stringify({ state: l })).join("\n") + "\n");
      const r = await sh(engine.file, ["conform", "-json", ...(bounds ? [] : ["-noconstraints"]), "-config", cfg, "-trace", f, spec], { cwd: folder });
      return { status: r.status, result: jsonResult(r.output), output: r.output };
    };

    const lines: string[] = [];
    let traces = 0;
    for (const codeRun of codeRuns) {
      // the rules the code run expects to break are left out: the machine keeps those findings on purpose
      const leaveOut: string[] = codeRun.rules.filter((r: J) => r.expect === "breaks").map((r: J) => r.rule);
      const cfg = path.join(scratch, codeRun.config);
      fs.writeFileSync(cfg, withoutInvariants(fs.readFileSync(path.join(folder, codeRun.config), "utf8"), leaveOut));
      const against = m.model.spec + " with " + codeRun.config + (leaveOut.length ? ", leaving out " + leaveOut.join(", ") + ", which the code run expects to break" : "");
      if (!codeRun.checked) io.out("conform: the run " + codeRun.config + " of " + m.id + " has not been checked: run ledger runs, so that the model this check trusts is checked itself\n");
      const fail = (head: string, node: Node | null, step: { event: J; vars: J } | null, v: Verdict): number => {
        io.out("conform: " + m.id + ": " + head + " (" + against + "):\n");
        if (node) io.out("  reached by: " + (node.events.length ? node.events.map(eventWords).join(", ") : "nothing, the start") + "\n");
        if (node && step) io.out("  in " + words(node.vars) + ", " + eventWords(step.event) + " leads to " + words(step.vars) + "\n");
        else if (step) io.out("  the machine starts in " + words(step.vars) + "\n");
        const res = v.result ?? {};
        if (res.status === "invariant") {
          const rule = m.model.rules.find((r: J) => r.id === res.name);
          io.out("  it breaks the rule " + res.name + (rule ? ": " + rule.says : "") + "\n");
        } else if (Array.isArray(res.enabled)) {
          const allowed = res.enabled.map((x: J) => actionWords(String(x.action)) + ", to " + words(x.produces));
          io.out("  the model's steps here, its bounds aside: " + (allowed.length ? allowed.join("; ") : "none") + "\n");
        }
        io.out("  the model's bounds: " + m.model.bounds + "\n");
        io.out("  everystate: " + (res.message ?? v.output.trim()) + "\n");
        return 1;
      };
      // 0: a step of the model; 20 or 12: not one, unless the trace without the model's bounds conforms, so the step
      // leaves the bounds; 12 there too is a broken rule, since the model check also judges the first state past a bound
      const judge = async (lines: J[]): Promise<{ kind: "step" | "bounds" | "fails"; v: Verdict }> => {
        const v = await checkTrace(cfg, traces++, lines, true);
        if (v.status === 0) return { kind: "step", v };
        if (v.status !== 20 && v.status !== 12) refuse("everystate conform exited " + v.status + " (" + against + "):\n" + v.output.trim());
        if (v.status === 12) return { kind: "fails", v };
        const u = await checkTrace(cfg, traces++, lines, false);
        if (u.status === 0) return { kind: "bounds", v: u };
        if (u.status === 20 || u.status === 12) return { kind: "fails", v: u };
        return refuse("everystate conform -noconstraints exited " + u.status + " (" + against + "):\n" + u.output.trim());
      };

      const s0 = snap(machine.getInitialSnapshot(scope));
      const start: Node = { ...s0, obs: [s0.vars], events: [] };
      const j0 = await judge([s0.vars]);
      if (j0.kind !== "step") return fail("the machine starts in a state that the model does not start in", null, { event: {}, vars: s0.vars }, j0.v);

      // Breadth first, each state of the machine expanded once from its own snapshot. A step that changes a model
      // value is checked and its target followed only when it is a step of the model; a step that changes none is
      // followed without a check (every TLA+ spec allows a step that changes none of its variables).
      const seen = new Map<string, Node>([[start.key, start]]);
      let layer = [start];
      let transitions = 0;
      let quiet = 0;
      let outside = 0;
      while (layer.length) {
        const fresh: { node: Node; event: J; to: Snap }[] = [];
        const next: Node[] = [];
        const admit = (n: Node) => {
          if (seen.has(n.key)) return;
          seen.set(n.key, n);
          next.push(n);
        };
        for (const node of layer) {
          for (const t of expand(node)) {
            const to = snap(t.state);
            // an event the state ignores leaves the snapshot as it was
            if (to.key === node.key) continue;
            if (++transitions > LIMIT) {
              const count = (f: (n: Node) => unknown) => new Set([...seen.values()].map((n) => JSON.stringify(f(n)))).size;
              const fields = [["the state value", count((n) => n.s.value)] as const, ...Object.keys(node.s.context ?? {}).map((k) => ["context field " + k, count((n) => n.s.context?.[k])] as const)].filter(([, c]) => c > 1).sort((a, b) => b[1] - a[1]);
              refuse("the walk of the machine " + name + " passed " + LIMIT + " transitions from " + seen.size + " states and has not ended; the values that kept changing: " + fields.map(([f, c]) => f + " (" + c + " values)").join(", ") + ". A value that never repeats (a timestamp, an id, a count with no bound) keeps the walk going: bound it in the model with a CONSTRAINT, or keep it out of the machine's context");
            }
            if (to.model === node.model) {
              quiet++;
              admit({ ...to, obs: node.obs, events: [...node.events, t.event] });
            } else fresh.push({ node, event: t.event, to });
          }
        }
        const verdicts = await pool(fresh.map((f) => () => judge([...f.node.obs, f.to.vars])), Math.max(1, os.availableParallelism()));
        const bad = verdicts.findIndex((j) => j.kind === "fails");
        if (bad >= 0) {
          const f = fresh[bad];
          const code = fail("a transition of the machine is not a step of the model", f.node, { event: f.event, vars: f.to.vars }, verdicts[bad].v);
          const others = verdicts.filter((j) => j.kind === "fails").length - 1;
          if (others > 0) io.out("  and " + others + " more transitions of the same depth\n");
          return code;
        }
        fresh.forEach((f, i) => {
          if (verdicts[i].kind === "bounds") outside++;
          else admit({ ...f.to, obs: [...f.node.obs, f.to.vars], events: [...f.node.events, f.event] });
        });
        layer = next;
      }
      if (transitions === 0) refuse("the walk of the machine " + name + " found no transition: it checks nothing (does the machine handle any event?)");
      const untaken = [...inventory(machine)].filter(([d]) => !taken.has(d)).map(([, n]) => n);
      if (untaken.length) refuse("the walk never took " + untaken.length + " transitions of the machine " + name + ", so it says nothing about them: " + untaken.join("; ") + ". A guard that reads the event's payload, a flag or the clock is walked with no payload and as the context stands" + (outside ? "; and " + outside + " steps left the model's bounds, past which the walk does not go" : ""));
      lines.push("conform: " + m.id + ": the machine " + name + " takes " + transitions + " transitions from " + seen.size + " states; " + (transitions - quiet - outside) + " are steps of the model" + (quiet ? ", " + quiet + " change no variable of the model" : "") + (outside ? ", " + outside + " leave the model's bounds and are not followed" : "") + " (" + against + ")\n");
    }
    io.out("conform: walked with " + xs.via + "; checker " + engine.via + "\n");
    for (const l of lines) io.out(l);
    return 0;
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}
