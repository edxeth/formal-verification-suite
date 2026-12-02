// scaffold: a TLA+ model generated from a machine's table (states, events, cells).
// Pure: it returns file texts; the command writes them. Every generated file holds its generated part
// between two marker lines; the first keeps a hash of that part, so that a hand edit inside it is found.
import { createHash } from "node:crypto";

type J = Record<string, any>;
const show = (v: unknown) => JSON.stringify(v);

// Ids are lower-kebab with no "_", so "-" -> "_" is one to one, and "__" can separate two ids.
export const ident = (id: string) => id.replace(/-/g, "_");
export const camel = (id: string) => id.split("-").map((s) => s.charAt(0).toUpperCase() + s.slice(1)).join("");
export const moduleName = (id: string) => (/^[0-9]/.test(id) ? "M" : "") + camel(id);
export const actionName = (eventId: string) => "Ev_" + ident(eventId);
export const guardName = (eventId: string, stateId: string, k: number) => "When_" + ident(eventId) + "__" + ident(stateId) + "__" + k;
// The states a reaches run shows: each end state; with none, the state the table reaches last from the start, so
// that rule 11 finds a reaches run. A rule id is letters and digits only; a later state whose name would repeat an
// earlier one gets its index.
export function reachesRules(m: J): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>();
  const hasEnd = m.states.some((s: J) => s.kind === "end");
  const farthest = hasEnd ? null : [...tableGraph(m).states].slice(1).pop() ?? null;
  m.states.forEach((s: J, i: number) => {
    if (hasEnd ? s.kind !== "end" : s.id !== farthest) return;
    let id = "NeverReaches" + camel(s.id).replace(/[^A-Za-z0-9]/g, "");
    if (used.has(id)) id = "NeverReachesState" + i;
    used.add(id);
    out.set(s.id, id);
  });
  return out;
}
// one line, no comment end: for TLA+ "\*" comments and cfg comments
const oneLine = (s: string) => s.replace(/[\r\n\u2028\u2029]+/g, " ");
const tlaString = (s: string) => '"' + s + '"'; // state ids hold only [a-z0-9-]
// the chart label of a state: its name on one line; a name that repeats after that gets its id
export function labelsOf(m: J): Map<string, string> {
  const out = new Map<string, string>();
  const seen = new Set<string>();
  for (const s of m.states) {
    if (s.kind === "broken only") continue;
    let l = oneLine(s.name).trim();
    if (seen.has(l) || l === "") l = l + " (" + s.id + ")";
    seen.add(l);
    out.set(s.id, l);
  }
  return out;
}

const drawn = (r: J) => r.outcome === "moves" || r.outcome === "unspecified";

// What the table says: states reachable from the start state, and its steps (from, event, to).
export function tableGraph(m: J): { states: Set<string>; steps: Set<string>; deadlock: boolean } {
  const start = m.states.find((s: J) => s.kind === "start").id;
  const states = new Set<string>([start]);
  const steps = new Set<string>();
  const queue = [start];
  while (queue.length) {
    const s = queue.shift() as string;
    for (const c of m.cells)
      if (c.state === s)
        for (const r of c.results)
          if (drawn(r)) {
            steps.add(s + " " + c.event + " " + r.to);
            if (!states.has(r.to)) {
              states.add(r.to);
              queue.push(r.to);
            }
          }
  }
  const kind = new Map(m.states.map((s: J) => [s.id, s.kind]));
  const deadlock = [...states].some((s) => kind.get(s) !== "end" && ![...steps].some((x) => x.startsWith(s + " ")));
  return { states, steps, deadlock };
}

export const BEGIN = "BEGIN ledger scaffold";
export const END = "END ledger scaffold";
const hash = (body: string) => createHash("sha256").update(body).digest("hex").slice(0, 16);
export function block(comment: string, body: string): string {
  return comment + " " + BEGIN + " sha256=" + hash(body) + " (generated from the table by ledger scaffold; edit outside these markers)\n" + body + comment + " " + END + "\n";
}

// Puts a new generated part into a file. Absent file: head + block + tail. Present: only the block changes.
export function merge(file: string, old: string | null, comment: string, body: string, head: string, tail: string): string {
  if (old === null) return head + block(comment, body) + tail;
  const lines = old.split("\n");
  const b = lines.findIndex((l) => l.startsWith(comment + " " + BEGIN + " sha256="));
  const e = lines.findIndex((l) => l === comment + " " + END);
  if (b < 0 || e < b) throw new Error("scaffold: " + file + " has no scaffold markers; move it away or add the generated part by hand");
  const was = /sha256=([0-9a-f]+)/.exec(lines[b]) as RegExpExecArray;
  const inside = lines.slice(b + 1, e).join("\n") + (e > b + 1 ? "\n" : "");
  if (hash(inside) !== was[1]) throw new Error("scaffold: the generated part of " + file + " was edited by hand; move the edit outside the markers, then delete the part between them");
  return [...lines.slice(0, b), block(comment, body).replace(/\n$/, ""), ...lines.slice(e + 1)].join("\n");
}

export type Scaffold = {
  files: { name: string; comment: string; body: string; head: string; tail: string }[];
  rules: J[];
  runs: J[];
  chartStates: J[];
};

// The generated parts of a machine's model. dir is the folder of the spec, relative to the root.
export function scaffold(m: J, specName: string): Scaffold {
  if (!m.cells?.length) throw new Error("scaffold: the machine " + show(m.id) + " has no cells to build a model from");
  const mod = specName.replace(/\.tla$/, "");
  const st = m.states.filter((s: J) => s.kind !== "broken only");
  const start = m.states.find((s: J) => s.kind === "start");
  const ends = st.filter((s: J) => s.kind === "end");
  const leadText = new Map<string, string>((m.leads ?? []).map((l: J) => [l.id, l.text]));
  const guards: string[] = [];
  const t: string[] = [];
  t.push("VARIABLE state", "", "\\* the machine's states: " + st.map((s: J) => s.id).join(", "));
  t.push("TableTypeOK == state \\in {" + st.map((s: J) => tlaString(s.id)).join(", ") + "}", "TableInit == state = " + tlaString(start.id), "");
  for (const e of m.events) {
    const ds: string[] = [];
    for (const c of m.cells.filter((x: J) => x.event === e.id)) {
      c.results.forEach((r: J, k: number) => {
        if (!drawn(r)) return;
        let g = "";
        if (r.when !== undefined) {
          const name = guardName(e.id, c.state, k);
          guards.push(name);
          g = " /\\ " + name;
          ds.push("    \\* when " + oneLine(r.when));
        }
        if (r.outcome === "unspecified") ds.push("    \\* nobody decided" + (r.lead ? ": " + oneLine(leadText.get(r.lead) ?? r.lead) + " (lead " + r.lead + ")" : ""));
        ds.push("    \\/ state = " + tlaString(c.state) + g + " /\\ state' = " + tlaString(r.to));
      });
    }
    t.push("\\* " + oneLine(e.name));
    t.push(actionName(e.id) + " ==" + (ds.length ? "" : " FALSE"), ...ds, "");
  }
  const endSet = "{" + ends.map((s: J) => tlaString(s.id)).join(", ") + "}";
  if (ends.length) {
    t.push("\\* an end state stays as it is, so that only a state that is not an end can deadlock");
    t.push("\\* DoneOn is TRUE in every config but MC_break_stuck.cfg, which switches it off to show that a stuck state breaks NoDeadlock");
    t.push("Done == DoneOn /\\ state \\in " + endSet + " /\\ UNCHANGED state", "");
  } else t.push("\\* the table has no end state, so nothing stays as it is", "Done == FALSE", "");
  t.push("TableNext == " + [...m.events.map((e: J) => actionName(e.id)), "Done"].join(" \\/ "), "");
  // a cell is in the invariant only when every result of it cannot happen: a branch that cannot happen
  // beside a branch that moves depends on a condition the table does not model
  const never = m.cells.filter((c: J) => c.results.every((r: J) => r.outcome === "cannot happen"));
  t.push("\\* the cells that cannot happen: the event is never enabled in that state");
  t.push("CannotHappen == " + (never.length ? never.map((c: J) => "~(state = " + tlaString(c.state) + " /\\ ENABLED " + actionName(c.event) + ")").join(" /\\ ") : "TRUE"));
  const reach = reachesRules(m);
  for (const [sid, rid] of reach) t.push(rid + " == state # " + tlaString(sid));
  const consts = [...(ends.length ? ["DoneOn"] : []), ...guards];
  const body = (consts.length ? "CONSTANTS " + consts.join(", ") + "\n\n" : "") + t.join("\n") + "\n";
  const head = "---- MODULE " + mod + " ----\n\\* " + oneLine(m.name) + ": the table's part is generated; the rest is yours.\nEXTENDS Naturals\n";
  const tail = "\n\\* Yours: add variables, actions and rules here, and change Init, Next and Spec to use them.\nvars == <<state>>\nInit == TableInit\nNext == TableNext\nSpec == Init /\\ [][Next]_vars\nTypeOK == TableTypeOK\n====\n";
  const cfg = (rules: string[], doneOn = true) =>
    (consts.length ? "CONSTANTS\n" + [...(ends.length ? ["  DoneOn = " + (doneOn ? "TRUE" : "FALSE")] : []), ...guards.map((g) => "  " + g + " = TRUE")].join("\n") + "\n" : "") +
    "SPECIFICATION Spec\n" + (rules.length ? "INVARIANTS\n" + rules.map((r) => "  " + r).join("\n") + "\n" : "");
  const files = [
    { name: specName, comment: "\\*", body, head, tail },
    { name: "MC_code.cfg", comment: "\\*", body: cfg(["TypeOK", "CannotHappen"]), head: "", tail: "" },
  ];
  const g = tableGraph(m);
  // an end state the table reaches with no way out: switching Done off makes it stuck, which shows NoDeadlock can break
  const stuckEnd = [...g.states].some((sid) => ends.some((e: J) => e.id === sid) && ![...g.steps].some((x) => x.startsWith(sid + " ")));
  const deadlockRule = g.deadlock || stuckEnd;
  const codeRules: J[] = [{ rule: "TypeOK", expect: "holds" }, { rule: "CannotHappen", expect: "holds" }];
  if (deadlockRule) codeRules.push({ rule: "NoDeadlock", expect: g.deadlock ? "breaks" : "holds" });
  const runs: J[] = [{ config: "MC_code.cfg", kind: "code", rules: codeRules }];
  const rules: J[] = [
    { id: "TypeOK", kind: "type", says: "The machine is always in one of its states." },
    // it guards that the model agrees with its own table, as TypeOK guards its typing: no config can break it
    { id: "CannotHappen", kind: "type", says: "An event that cannot happen in a state never happens there." },
  ];
  if (deadlockRule) rules.push({ id: "NoDeadlock", kind: "deadlock", says: "Every state that is not an end has a way out." });
  if (stuckEnd && !g.deadlock) {
    files.push({ name: "MC_break_stuck.cfg", comment: "\\*", body: cfg(["TypeOK", "CannotHappen"], false), head: "", tail: "" });
    runs.push({ config: "MC_break_stuck.cfg", kind: "broken on purpose", differs: "An end state may not stay as it is, so the machine gets stuck there.", rules: [{ rule: "TypeOK", expect: "holds" }, { rule: "CannotHappen", expect: "holds" }, { rule: "NoDeadlock", expect: "breaks" }] });
  }
  for (const [sid, rid] of reach) {
    const s = m.states.find((x: J) => x.id === sid);
    const config = "MC_reaches_" + ident(sid) + ".cfg";
    files.push({ name: config, comment: "\\*", body: cfg([rid]), head: "", tail: "" });
    rules.push({ id: rid, kind: "rule", says: "The machine never reaches the " + (s.kind === "end" ? "end " : "") + "state " + show(oneLine(s.name)) + "; the checker breaks it to show that it can." });
    runs.push({ config, kind: "reaches", differs: "Shows that the machine can reach " + oneLine(s.name) + ".", rules: [{ rule: rid, expect: "breaks" }] });
  }
  const labels = labelsOf(m);
  const view =
    "// Plain words for the checker's charts: each state's name, each event's name.\n" +
    "const states = " + JSON.stringify(Object.fromEntries(labels)) + ";\n" +
    "const steps = " + JSON.stringify(Object.fromEntries([...m.events.map((e: J) => [actionName(e.id), oneLine(e.name)]), ["Done", "nothing more happens"]])) + ";\n" +
    "const tableState = (v) => states[v.state];\n" +
    "const tableStep = (action) => steps[action.replace(/\\(.*$/, \"\")] ?? action;\n";
  const viewTail = "\n// Yours: refine the labels when you add variables; keep each label in the ledger's chartStates.\nexport const state = (v) => tableState(v);\nexport const step = (action) => tableStep(action);\n";
  files.push({ name: "view.mjs", comment: "//", body: view, head: "", tail: viewTail });
  const chartStates = [...labels].map(([state, label]) => ({ label, state }));
  // a broken-only state is not in the generated model; its label is the agent's view to return
  for (const b of m.states.filter((x: J) => x.kind === "broken only")) chartStates.push({ label: oneLine(b.name).trim() + " (" + b.id + ")", state: b.id });
  return { files, rules, runs, chartStates };
}
