// Seventh batch: scaffold. The generated model parses and checks with the real checker with no hand
// edit, and its reachable states and steps equal what the table says (computed here, apart from the tool).
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import * as hegel from "@hegeldev/hegel";
import type { TestCase } from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { scaffold, merge } from "../../../skills/implicit-to-explicit/scripts/scaffold.ts";
import { main, type Tools } from "../../../skills/implicit-to-explicit/scripts/ledger.ts";
import { drawLedger } from "./gen.ts";

type J = Record<string, any>;
const show = (x: unknown) => JSON.stringify(x);
// names with characters TLA+ does not allow in an identifier, and two that differ only in them
const NAMES = ["Paid!", "Paid?", "a: b", "x*)y", "\\* not a comment", "end", "É", "two\nlines", "Order (1)", "\"q\""];

export function drawMachine(tc: TestCase): J {
  const nStates = tc.draw(gs.integers({ minValue: 1, maxValue: 5 }), "states");
  const nEvents = tc.draw(gs.integers({ minValue: 1, maxValue: 3 }), "events");
  const states = Array.from({ length: nStates }, (_, i) => ({
    id: ["s", "s-1", "s1", "1s", "a-b"][i],
    name: tc.draw(gs.sampledFrom(NAMES), "name") + " #" + i,
    kind: i === 0 ? "start" : tc.draw(gs.sampledFrom(["normal", "end", "no meaning"]), "kind"),
    means: "m",
    stored: "s",
  }));
  const events = Array.from({ length: nEvents }, (_, i) => ({ id: ["e", "e-1", "e1"][i], name: tc.draw(gs.sampledFrom(NAMES), "event name") + " #" + i, by: "request", creates: false }));
  const cells: J[] = [];
  for (const s of states)
    for (const e of events) {
      const n = tc.draw(gs.integers({ minValue: 1, maxValue: 3 }), "results");
      const results = Array.from({ length: n }, (_, k) => {
        const outcome = tc.draw(gs.sampledFrom(["moves", "refused", "unspecified", "cannot happen", "not analysed"]), "outcome");
        const r: J = { outcome };
        if (outcome === "moves" || outcome === "unspecified") r.to = states[tc.draw(gs.integers({ minValue: 0, maxValue: nStates - 1 }), "to")].id;
        if (n > 1) r.when = k === n - 1 ? "otherwise" : tc.draw(gs.sampledFrom(NAMES), "when");
        if (outcome === "unspecified") r.lead = "L1";
        return r;
      });
      cells.push({ state: s.id, event: e.id, results });
    }
  return { id: "m-1", name: "M", states, events, cells, leads: [{ id: "L1", text: "nobody decided *) this" }] };
}

// the table's side, computed apart from the tool
function table(m: J) {
  const start = m.states[0].id;
  const seen = new Set([start]);
  const steps = new Set<string>();
  const todo = [start];
  while (todo.length) {
    const s = todo.pop() as string;
    for (const c of m.cells.filter((x: J) => x.state === s))
      for (const r of c.results)
        if (r.to !== undefined) {
          steps.add(s + " Ev_" + c.event.replace(/-/g, "_") + " " + r.to);
          if (!seen.has(r.to)) {
            seen.add(r.to);
            todo.push(r.to);
          }
        }
  }
  return { states: [...seen].sort(), steps: [...steps].sort() };
}

const checker = (dir: string, cfg: string, spec: string, extra: string[] = []) => {
  // Fork: the everystate that this repository's everystate-java picks for the folder, the one try runs
  const which = spawnSync(path.resolve(import.meta.dirname, "..", "..", "..", "bin", "everystate-java"), ["--which", dir], { encoding: "utf8" });
  if (which.status !== 0) throw new Error("everystate-java --which " + dir + ": " + which.stderr);
  const r = spawnSync(which.stdout.trim(), ["-config", cfg, ...extra, spec], { cwd: dir, encoding: "utf8" });
  return r.stdout;
};

test("scaffold: the module checks with the real checker, and its states and steps are the table's", () =>
  hegel.testAsync(async (tc) => {
    const m = drawMachine(tc);
    const sc = scaffold(m, "M1.tla");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-scaffold-"));
    for (const f of sc.files) fs.writeFileSync(path.join(dir, f.name), merge(f.name, null, f.comment, f.body, f.head, f.tail));
    checker(dir, "MC_code.cfg", "M1.tla", ["-deadlock", "-dump", "dot,actionlabels", "g.dot"]);
    const dot = fs.existsSync(path.join(dir, "g.dot")) ? fs.readFileSync(path.join(dir, "g.dot"), "utf8") : "";
    const node = new Map([...dot.matchAll(/^(-?\d+) \[label="state = \\"([^\\]+)\\""/gm)].map((x) => [x[1], x[2]]));
    const steps = [...dot.matchAll(/^(-?\d+) -> (-?\d+) \[label="([^"]+)"/gm)].filter((x) => x[3] !== "Done").map((x) => node.get(x[1]) + " " + x[3] + " " + node.get(x[2]));
    const want = table(m);
    if (show([...new Set(node.values())].sort()) !== show(want.states)) throw new Error("states " + show([...node.values()]) + " want " + show(want.states) + "\n" + dot);
    if (show([...new Set(steps)].sort()) !== show(want.steps)) throw new Error("steps " + show(steps) + " want " + show(want.steps));
    // eleventh batch: each result with when has its own guard constant in its own disjunct
    const mod = fs.readFileSync(path.join(dir, "M1.tla"), "utf8");
    for (const c of m.cells)
      c.results.forEach((r: J, k: number) => {
        if (r.when === undefined || r.to === undefined) return;
        const line = "\\/ state = " + JSON.stringify(c.state) + " /\\ When_" + c.event.replace(/-/g, "_") + "__" + c.state.replace(/-/g, "_") + "__" + k + " /\\ state' = " + JSON.stringify(r.to);
        if (!mod.includes(line)) throw new Error("no guard in the disjunct: " + line);
      });
    // the view names each state and each event as the table does
    const view = await import(pathToFileURL(path.join(dir, "view.mjs")).href);
    for (const s of m.states) {
      const want = s.name.replace(/[\r\n\u2028\u2029]+/g, " ").trim();
      if (!String(view.state({ state: s.id })).startsWith(want)) throw new Error("view state " + s.id + ": " + view.state({ state: s.id }));
    }
    for (const e of m.events) if (view.step("Ev_" + e.id.replace(/-/g, "_")) !== e.name.replace(/[\r\n\u2028\u2029]+/g, " ")) throw new Error("view step " + e.id);
    // the code run checks clean, or reports exactly the deadlock that the table predicts
    const res = JSON.parse(checker(dir, "MC_code.cfg", "M1.tla", ["-json"]));
    const run = sc.runs.find((r) => r.config === "MC_code.cfg") as J;
    const dl = run.rules.find((r: J) => r.rule === "NoDeadlock")?.expect === "breaks";
    // the generated breaking run of NoDeadlock: with Done off, the checker reports the deadlock
    const stuck = sc.runs.find((r) => r.config === "MC_break_stuck.cfg");
    if (stuck && JSON.parse(checker(dir, "MC_break_stuck.cfg", "M1.tla", ["-json"])).status !== "deadlock") throw new Error("MC_break_stuck.cfg does not break NoDeadlock");
    // every rule scaffold adds is a type rule, or has a run that breaks it
    for (const r of sc.rules) if (r.kind !== "type" && !sc.runs.some((x) => x.rules.some((y: J) => y.rule === r.id && y.expect === "breaks"))) throw new Error("no breaking run for " + r.id);
    if (res.status !== (dl ? "deadlock" : "ok")) throw new Error("code run " + show(res) + " want deadlock " + dl);
    // one reaches run: the end state, or with no end state the table's farthest state, is reached exactly when the table reaches it
    const reach = sc.runs.find((r) => r.kind === "reaches");
    if (!m.states.some((s: J) => s.kind === "end") && want.states.length > 1 && !reach) throw new Error("no reaches run for a machine without an end state");
    if (reach) {
      const rr = JSON.parse(checker(dir, reach.config, "M1.tla", ["-json", "-deadlock"]));
      const sid = m.states.find((s: J) => reach.config === "MC_reaches_" + s.id.replace(/-/g, "_") + ".cfg").id;
      if ((rr.status === "invariant") !== want.states.includes(sid)) throw new Error("reaches " + show(rr) + " for " + sid);
    }
    fs.rmSync(dir, { recursive: true });
  }, { testCases: 12 }));

test("scaffold: a second run replaces only the block, refuses a hand edit inside it and a file with no markers", () =>
  hegel.test((tc) => {
    const m = drawMachine(tc);
    const a = scaffold(m, "M1.tla").files[0];
    const first = merge("M1.tla", null, a.comment, a.body, a.head, a.tail);
    const outside = "\nMine == state = state \\* the agent's line\n";
    const edited = first.replace("\n====\n", outside + "====\n");
    // a change of the table
    m.cells[0].results = [{ outcome: "moves", to: m.states[m.states.length - 1].id }];
    const b = scaffold(m, "M1.tla").files[0];
    const second = merge("M1.tla", edited, b.comment, b.body, b.head, b.tail);
    const cut = (t: string) => [t.slice(0, t.indexOf("\\* BEGIN ledger scaffold")), t.slice(t.indexOf("\\* END ledger scaffold"))];
    if (show(cut(second)) !== show(cut(edited))) throw new Error("text outside the block changed");
    if (!second.includes(b.body)) throw new Error("block not replaced");
    let msg = "";
    try {
      merge("M1.tla", second.replace("TableNext ==", "TableNext == FALSE \\/"), b.comment, b.body, b.head, b.tail);
    } catch (e) {
      msg = (e as Error).message;
    }
    if (!msg.includes("M1.tla") || !msg.includes("by hand")) throw new Error("hand edit: " + show(msg));
    msg = "";
    try {
      merge("M1.tla", "---- MODULE M1 ----\n====\n", b.comment, b.body, b.head, b.tail);
    } catch (e) {
      msg = (e as Error).message;
    }
    if (!msg.includes("M1.tla") || !msg.includes("no scaffold markers")) throw new Error("no markers: " + show(msg));
  }));

const b0spec = (a: J, mi: number) => a.machines[mi].model.view;
const quiet = () => {
  const o: string[] = [];
  return { io: { out: (s: string) => void o.push(s), err: (s: string) => void o.push(s) }, o };
};

test("scaffold on a ledger: creates the model, adds only what is absent, changes nothing that exists", () =>
  hegel.testAsync(async (tc) => {
    const g = drawLedger(tc, { minMachines: 1 });
    const mi = g.ledger.machines.findIndex((m: J) => m.cells?.length && m.treatment !== "verify skill");
    tc.assume(mi >= 0);
    const m = g.ledger.machines[mi];
    m.treatment = "modelled";
    delete m.why;
    m.model = null;
    // a lead's rule names the old model's rules, which are gone
    for (const l of m.leads) delete l.rule;
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ledger-scaffold-cmd-")));
    fs.mkdirSync(path.join(root, ".git"));
    // the files of the other machines; this machine's model is about to be generated
    for (const f of g.files) {
      if (f.startsWith("docs/state-machines/" + m.id + "/")) continue;
      fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
      fs.writeFileSync(path.join(root, f), "x\n");
    }
    const file = path.join(root, "docs", "state-machines.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(g.ledger, null, 2) + "\n");
    const q = quiet();
    if ((await main(["scaffold", file, m.id], {} as Tools, q.io)) !== 0) throw new Error(q.o.join(""));
    const a = JSON.parse(fs.readFileSync(file, "utf8"));
    // nothing outside this machine's model changed
    const strip = (l: J) => JSON.stringify({ ...l, machines: l.machines.map((x: J, i: number) => (i === mi ? { ...x, model: null } : x)) });
    if (strip(a) !== strip(g.ledger)) throw new Error("scaffold changed something outside the model");
    const c = quiet();
    await main(["check", file, "--json"], {} as Tools, c.io);
    const errs = JSON.parse(c.o.join("")).errors;
    if (errs.length) throw new Error("the scaffolded ledger has errors: " + JSON.stringify(errs));
    // a run of the agent's, and changed generated entries, survive a second scaffold
    const model = a.machines[mi].model;
    model.rules[0].says = "Mine.";
    model.runs[0].rules.reverse();
    model.runs.push({ config: "MC_mine.cfg", kind: "lead", differs: "d", rules: [{ rule: "TypeOK", expect: "holds" }] });
    model.bounds = "Mine.";
    fs.writeFileSync(path.join(root, model.spec.replace(/[^/]+$/, "MC_mine.cfg")), "x\n");
    fs.writeFileSync(file, JSON.stringify(a, null, 2) + "\n");
    const before = JSON.stringify(model);
    const q2 = quiet();
    if ((await main(["scaffold", file, m.id], {} as Tools, q2.io)) !== 0) throw new Error("second scaffold: " + q2.o.join("") + fs.readFileSync(path.join(root, b0spec(a, mi)), "utf8"));
    const b = JSON.parse(fs.readFileSync(file, "utf8")).machines[mi].model;
    if (JSON.stringify(b) !== before) throw new Error("a second scaffold changed the model: " + JSON.stringify(b));
    // a spec with no markers is refused, naming the file, and the ledger is left as it was
    fs.writeFileSync(path.join(root, b.spec), "---- MODULE X ----\n====\n");
    const bytes = fs.readFileSync(file, "utf8");
    const r = quiet();
    if ((await main(["scaffold", file, m.id], {} as Tools, r.io)) !== 1 || !r.o.join("").includes(b.spec)) throw new Error("no refusal: " + r.o.join(""));
    if (fs.readFileSync(file, "utf8") !== bytes) throw new Error("ledger changed on a refusal");
    fs.rmSync(root, { recursive: true });
  }, { testCases: 20 }));

// the reachable end and the stuck state, which random machines reach only now and then
test("scaffold: an end state may stay, a reachable state with no way out is the deadlock the code run expects", () => {
  for (const stuckKind of ["end", "normal"]) {
    const m = { id: "m", name: "M", leads: [], states: [{ id: "a", name: "A", kind: "start" }, { id: "b", name: "B", kind: stuckKind }], events: [{ id: "go", name: "go" }],
      cells: [{ state: "a", event: "go", results: [{ outcome: "moves", to: "b" }] }, { state: "b", event: "go", results: [{ outcome: "refused" }] }] };
    const sc = scaffold(m, "M1.tla");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-scaffold-dl-"));
    for (const f of sc.files) fs.writeFileSync(path.join(dir, f.name), merge(f.name, null, f.comment, f.body, f.head, f.tail));
    const res = JSON.parse(checker(dir, "MC_code.cfg", "M1.tla", ["-json"]));
    const expect = (sc.runs[0].rules as J[]).find((r) => r.rule === "NoDeadlock")?.expect;
    if (expect !== (stuckKind === "end" ? "holds" : "breaks") || res.status !== (stuckKind === "end" ? "ok" : "deadlock")) throw new Error(stuckKind + ": expect " + expect + ", checker " + show(res));
    fs.rmSync(dir, { recursive: true });
  }
});

// bird trial problems 6 and 14: a machine with no end state got no reaches run (rule 11 then asked for one) and a
// generated part with DoneOn and "state \in {}" that meant nothing
test("scaffold: a machine without an end state gets a reaches run for the farthest state, and no DoneOn", () => {
  const m = { id: "m", name: "M", leads: [], states: [{ id: "a", name: "A", kind: "start" }, { id: "b", name: "B", kind: "normal" }, { id: "c", name: "C", kind: "normal" }], events: [{ id: "go", name: "go" }],
    cells: [{ state: "a", event: "go", results: [{ outcome: "moves", to: "b" }] }, { state: "b", event: "go", results: [{ outcome: "moves", to: "c" }] }, { state: "c", event: "go", results: [{ outcome: "moves", to: "a" }] }] };
  const sc = scaffold(m, "M1.tla");
  const reach = sc.runs.filter((r) => r.kind === "reaches");
  if (reach.length !== 1 || reach[0].config !== "MC_reaches_c.cfg" || reach[0].rules[0].rule !== "NeverReachesC") throw new Error("reaches runs " + show(reach));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-scaffold-noend-"));
  for (const f of sc.files) fs.writeFileSync(path.join(dir, f.name), merge(f.name, null, f.comment, f.body, f.head, f.tail));
  const mod = fs.readFileSync(path.join(dir, "M1.tla"), "utf8");
  if (mod.includes("DoneOn") || mod.includes("\\in {}") || fs.readFileSync(path.join(dir, "MC_code.cfg"), "utf8").includes("DoneOn")) throw new Error("DoneOn or an empty end set:\n" + mod);
  if (JSON.parse(checker(dir, "MC_reaches_c.cfg", "M1.tla", ["-json"])).status !== "invariant") throw new Error("the reaches run does not break");
  if (JSON.parse(checker(dir, "MC_code.cfg", "M1.tla", ["-json"])).status !== "ok") throw new Error("the code run fails");
  fs.rmSync(dir, { recursive: true });
});

test("ninth batch: scaffold refuses only on errors its own model adds; a lead naming a hand-written rule does not block it", () =>
  hegel.testAsync(async (tc) => {
    const g = drawLedger(tc, { minMachines: 1 });
    const mi = g.ledger.machines.findIndex((m: J) => m.cells?.length && m.treatment !== "verify skill");
    tc.assume(mi >= 0);
    const m = g.ledger.machines[mi];
    m.treatment = "modelled";
    delete m.why;
    m.model = null;
    // a lead names a rule that only the hand part will add
    m.leads[0].rule = "HandWritten";
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ledger-scaffold-mid-")));
    fs.mkdirSync(path.join(root, ".git"));
    for (const f of g.files) {
      if (f.startsWith("docs/state-machines/" + m.id + "/")) continue;
      fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
      fs.writeFileSync(path.join(root, f), "x\n");
    }
    const file = path.join(root, "docs", "state-machines.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(g.ledger, null, 2) + "\n");
    const q = quiet();
    if ((await main(["scaffold", file, m.id], {} as Tools, q.io)) !== 0) throw new Error("refused: " + q.o.join(""));
    if (!q.o.join("").includes("left for the hand part") || !q.o.join("").includes("HandWritten")) throw new Error("the error left for the hand part is not named: " + q.o.join(""));
    fs.rmSync(root, { recursive: true });
  }, { testCases: 15 }));
