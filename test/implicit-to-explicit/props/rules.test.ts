// Properties 15-19, 21, 23-26 of the property list: single rules of check.
import { test } from "node:test";
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { validate } from "../../../skills/implicit-to-explicit/scripts/validate.ts";
import { drawLedger, ctxOf } from "./gen.ts";

type J = Record<string, any>;
const show = (x: unknown) => JSON.stringify(x);
const keys = (xs: { rule: number; path: string }[]) => xs.map((x) => x.rule + " " + x.path);
function modelledLedger(tc: Parameters<Parameters<typeof hegel.test>[0]>[0]) {
  const g = drawLedger(tc, { minMachines: 1, modelled: true });
  return { g, m: g.ledger.machines[0] as J };
}
const expectOnly = (got: string[], want: string) => {
  if (got.length !== 1 || got[0] !== want) throw new Error("want [" + want + "] got " + show(got));
};

test("15 rule 3: a no-meaning state needs a lead of its own machine", () =>
  hegel.test((tc) => {
    const { g, m } = modelledLedger(tc);
    m.states.push({ id: "odd", name: "odd state", kind: "no meaning", means: "x", stored: "y" });
    for (const e of m.events) m.cells.push({ state: "odd", event: e.id, results: [{ outcome: "cannot happen" }] });
    // a sibling machine's lead naming "odd" does not count
    const other = g.ledger.machines.find((x: J, i: number) => i > 0 && x.leads);
    if (other) other.leads.push({ id: "L5", kind: "a stuck state", text: "t", states: [], result: "cleared", mark: "checked" });
    expectOnly(keys(validate(g.ledger, ctxOf(g)).errors), "3 machines[0].states[" + (m.states.length - 1) + "]");
    m.leads[0].states = [...(m.leads[0].states ?? []), "odd"];
    if (validate(g.ledger, ctxOf(g)).errors.length) throw new Error("named state still an error");
  }));

const ROWS: [string, (m: J) => { path: string; rule: number }][] = [
  ["coverage.note", (m) => (delete m.__l.coverage[1].note, { path: "coverage[1].note", rule: 1 })],
  ["machine.model", (m) => ((m.model = null), { path: "machines[0].model", rule: 1 })],
  ["result.does", (m) => ((m.cells[0].results = [{ outcome: "refused", at: [m.carriers[0].at[0]] }]), { path: "machines[0].cells[0].results[0].does", rule: 1 })],
  ["result.to absent otherwise", (m) => ((m.cells[0].results = [{ outcome: "refused", to: "s0", does: "x", at: [m.carriers[0].at[0]] }]), { path: "machines[0].cells[0].results[0].to", rule: 1 })],
  ["result.when", (m) => ((m.cells[0].results = [{ outcome: "cannot happen" }, { outcome: "cannot happen", when: "x" }]), { path: "machines[0].cells[0].results[0].when", rule: 1 })],
  ["kind.none", (m) => (delete m.kinds[0].none, { path: "machines[0].kinds[0].none", rule: 1 })],
  ["lead.assumes", (m) => ((m.leads[0].mark = "checked under an assumption"), { path: "machines[0].leads[0].assumes", rule: 4 })],
  ["lead.question", (m) => ((m.leads[0].result = "question"), (m.leads[0].mark = "read"), { path: "machines[0].leads[0].question", rule: 4 })],
  ["checked.chartNote", (m) => ((m.model.runs[0].checked.chart = null), delete m.model.runs[0].checked.chartNote, { path: "machines[0].model.runs[0].checked.chartNote", rule: 1 })],
  ["model.view", (m) => (delete m.model.view, { path: "machines[0].model.view", rule: 1 })],
  ["run.differs absent on code", (m) => ((m.model.runs[0].differs = "x"), { path: "machines[0].model.runs[0].differs", rule: 5 })],
  ["lead.clearedBy", (m) => ((m.leads[0].mark = "read"), { path: "machines[0].leads[0].clearedBy", rule: 4 })],
  ["finding steps", (m) => ((m.leads[0].result = "finding"), (m.leads[0].mark = "replayed"), (m.leads[0].replay = "t.ts"), { path: "machines[0].leads[0].steps", rule: 4 })],
  ["finding missing", (m) => ((m.leads[0].result = "finding"), (m.leads[0].mark = "replayed"), (m.leads[0].replay = "t.ts"), { path: "machines[0].leads[0].missing", rule: 4 })],
  ["finding harm", (m) => ((m.leads[0].result = "finding"), (m.leads[0].mark = "replayed"), (m.leads[0].replay = "t.ts"), { path: "machines[0].leads[0].harm", rule: 4 })],
  ["finding mark", (m) => ((m.leads[0].result = "finding"), { path: "machines[0].leads[0].mark", rule: 4 })],
  ["lead.replay", (m) => ((m.leads[0].mark = "replayed"), { path: "machines[0].leads[0].replay", rule: 4 })],
  ["result.at", (m) => ((m.cells[0].results = [{ outcome: "refused", does: "x" }]), { path: "machines[0].cells[0].results[0].at", rule: 1 })],
  ["result.lead", (m) => ((m.cells[0].results = [{ outcome: "unspecified", to: "s0", does: "x", at: [m.carriers[0].at[0]] }]), { path: "machines[0].cells[0].results[0].lead", rule: 3 })],
  ["machine.why", (m) => ((m.treatment = "left as is"), { path: "machines[0].why", rule: 1 })],
  ["machine.verify", (m) => ((m.treatment = "verify skill"), (m.why = "w"), { path: "machines[0].verify", rule: 1 })],
  ["chart label note", (m) => ((m.model.chartStates[0].state = null), { path: "machines[0].model.chartStates[0].note", rule: 1 })],
  ["chart label note absent otherwise", (m) => ((m.model.chartStates[0].note = "n"), { path: "machines[0].model.chartStates[0].note", rule: 1 })],
  ["checked.path absent without a break", (m) => ((m.model.runs[0].checked.path = []), { path: "machines[0].model.runs[0].checked.path", rule: 1 })],
  ["checked.path with a break", (m) => (delete m.model.runs[1].checked.path, { path: "machines[0].model.runs[1].checked.path", rule: 1 })],
  ["reaches differs", (m) => (delete m.model.runs[m.model.runs.length - 1].differs, { path: "machines[0].model.runs[" + (m.model.runs.length - 1) + "].differs", rule: 5 })],
];

// every row runs in every case, each on its own copy of the drawn ledger
test("16 the conditional requirements table", () =>
  hegel.test((tc) => {
    const { g } = modelledLedger(tc);
    for (const [name, mut] of ROWS) {
      const l = JSON.parse(JSON.stringify(g.ledger));
      const m = l.machines[0];
      m.__l = l;
      const site = mut(m);
      delete m.__l;
      const got = keys(validate(l, ctxOf(g)).errors);
      if (!got.includes(site.rule + " " + site.path)) throw new Error(name + ": want " + site.path + " got " + show(got));
    }
  }));

test("17 rule 5: a finding run needs a replayed lead with its rule in the same machine", () =>
  hegel.test((tc) => {
    const { g, m } = modelledLedger(tc);
    const rule = m.model.rules.find((r: J) => r.kind === "rule").id;
    // no lead of the drawn ledger replays this rule yet
    m.leads = m.leads.filter((l: J) => l.rule !== rule);
    const rr = [{ rule, expect: "breaks" }];
    const proof = m.model.runs.find((x: J) => x.kind === "broken on purpose" && x.rules[0].rule === rule);
    m.model.runs.push({ config: "MC_finding.cfg", kind: "finding", rules: rr, checked: { ...proof.checked } });
    expectOnly(keys(validate(g.ledger, ctxOf(g)).errors), "5 machines[0].model.runs[" + (m.model.runs.length - 1) + "]");
    m.leads.push({ id: "L3", kind: "a stuck state", text: "t", result: "cleared", mark: "replayed", replay: "tests/x.test.ts", clearedBy: [m.carriers[0].at[0]], rule });
    if (validate(g.ledger, ctxOf(g)).errors.length) throw new Error(show(validate(g.ledger, ctxOf(g)).errors));
  }));

test("18 run.rules: two breaks, a rule twice, an unknown rule", () =>
  hegel.test((tc) => {
    const { g, m } = modelledLedger(tc);
    const run = m.model.runs[0];
    const which = tc.draw(gs.sampledFrom(["twice", "unknown", "twoBreaks"]), "which");
    if (which === "twice") run.rules.push({ ...run.rules[0] });
    if (which === "unknown") run.rules.push({ rule: "Nope", expect: "holds" });
    if (which === "twoBreaks") for (const r of run.rules) r.expect = "breaks";
    const errs = validate(g.ledger, ctxOf(g)).errors;
    const n = run.rules.length - 1;
    const want = which === "twoBreaks" ? (run.rules.length > 1 ? "1 machines[0].model.runs[0].rules[1].expect" : null) : "2 machines[0].model.runs[0].rules[" + n + "].rule";
    tc.assume(want !== null);
    if (!keys(errs).includes(want as string)) throw new Error(which + " want " + want + " got " + show(keys(errs)));
  }));

test("19 rule 7: a verdict mismatch names machine, config and rule; an unknown label names the label", () =>
  hegel.test((tc) => {
    const { g, m } = modelledLedger(tc);
    const verdictCase = tc.draw(gs.booleans(), "verdict");
    // a verdict case uses the code run; a label case uses a run that breaks, so that it has a path
    const c = verdictCase ? m.model.runs[0].checked : m.model.runs[1].checked;
    if (verdictCase) {
      c.verdicts[0].verdict = "breaks";
      const e = validate(g.ledger, ctxOf(g)).errors;
      if (e.length !== 1 || !e[0].message.includes('"' + m.id + '"') || !e[0].message.includes('"MC_code.cfg"') || !e[0].message.includes('"' + c.verdicts[0].rule + '"')) throw new Error(show(e));
    } else {
      c.path = [{ step: null, label: "no such label", state: "s0" }];
      const e = validate(g.ledger, ctxOf(g)).errors;
      if (e.length !== 1 || e[0].rule !== 7 || !e[0].message.includes("no such label")) throw new Error(show(e));
    }
  }));

test("21 rule 11: type and deadlock never; a rule holding on code needs a broken-on-purpose run", () =>
  hegel.test((tc) => {
    const { g, m } = modelledLedger(tc);
    const open11 = () => validate(g.ledger, ctxOf(g)).open.filter((o) => o.rule === 11 && o.path.startsWith("machines[0]"));
    if (open11().length) throw new Error("clean ledger has rule 11 items");
    // only the code run: each rule and the deadlock rule lack a broken-on-purpose run, the reaches-only
    // rule now has no run at all, and the machine has no reaches run; a type rule is never open work
    m.model.runs = m.model.runs.slice(0, 1);
    const n = m.model.rules.filter((r: J) => r.kind === "rule" || r.kind === "deadlock").length + 1;
    if (open11().length !== n) throw new Error("want " + n + " got " + show(open11()));
    m.model.runs = [];
    const n2 = m.model.rules.filter((r: J) => r.kind === "rule").length + 1;
    if (open11().length !== n2) throw new Error("no code run: want " + n2 + " got " + show(open11()));
  }));

test("23 rule 14: the longest area decides, for modelled machines (and left-as-is ones)", () =>
  hegel.test((tc) => {
    const { g, m } = modelledLedger(tc);
    const parentPart = tc.draw(gs.booleans(), "parent in part");
    g.ledger.coverage.push({ area: "src/" + m.id + "/deep", files: 1, read: parentPart ? "in full" : "in part", by: "agent", note: "n", machines: [] });
    g.ledger.coverage[0].read = parentPart ? "in part" : "in full";
    if (parentPart) g.ledger.coverage[0].note = "n";
    m.carriers[0].at = ["src/" + m.id + "/deep/x.ts:1"];
    const items = validate(g.ledger, ctxOf(g)).open.filter((o) => o.rule === 14 && o.path === "machines[0].carriers[0].at[0]");
    if (items.length !== (parentPart ? 0 : 1)) throw new Error("rule 14 items " + items.length);
  }));

test("24 rule 10: pending, a lead without result, an unanswered question a finding names", () =>
  hegel.test((tc) => {
    const { g, m } = modelledLedger(tc);
    m.leads.push({ id: "L4", kind: "a stuck state", text: "t", result: "finding", mark: "replayed", replay: "t.ts", steps: [{ does: "d", at: m.carriers[0].at[0] }], missing: { does: "d", at: m.carriers[0].at[0] }, harm: "h", question: "Q9", attempt: { outcome: "reproduced", test: "t.ts", harmShown: true } });
    g.ledger.questions.push({ id: "Q9", leads: [m.id + "/L4"], asks: "a", recommended: "r", because: "b", answer: null });
    const f = validate(g.ledger, ctxOf(g));
    if (f.errors.length) throw new Error(show(f.errors));
    const q = "10 questions[" + (g.ledger.questions.length - 1) + "].answer";
    if (!keys(f.open).includes(q)) throw new Error("no open item for the question");
    g.ledger.questions[g.ledger.questions.length - 1].answer = tc.draw(gs.sampledFrom(["keep", "Yes, refuse it."]), "answer");
    if (keys(validate(g.ledger, ctxOf(g)).open).includes(q)) throw new Error("answered question still open");
  }));

test("25 and 26 uniqueness beyond ids and the draft-1 shapes are errors", () =>
  hegel.test((tc) => {
    const { g, m } = modelledLedger(tc);
    const which = tc.draw(gs.sampledFrom(["cell", "config", "event name", "label", "run.rule", "question.machine", "cell.outcome"]), "which");
    let want = "";
    if (which === "cell") {
      m.cells.push({ ...m.cells[0] });
      want = "2 machines[0].cells[" + (m.cells.length - 1) + "]";
    } else if (which === "config") {
      m.model.runs.push({ ...m.model.runs[0] });
      want = "2 machines[0].model.runs[" + (m.model.runs.length - 1) + "].config";
    } else if (which === "event name") {
      m.events.push({ ...m.events[0], id: "zz" });
      want = "2 machines[0].events[" + (m.events.length - 1) + "].name";
    } else if (which === "label") {
      m.model.chartStates.push({ ...m.model.chartStates[0] });
      want = "2 machines[0].model.chartStates[" + (m.model.chartStates.length - 1) + "].label";
    } else if (which === "run.rule") {
      m.model.runs[0].rule = "X";
      want = "1 machines[0].model.runs[0].rule";
    } else if (which === "question.machine") {
      g.ledger.questions.push({ id: "Q5", leads: [], asks: "a", recommended: "r", because: "b", answer: null, machine: m.id });
      want = "1 questions[" + (g.ledger.questions.length - 1) + "].machine";
    } else {
      m.cells[0].outcome = "moves";
      want = "1 machines[0].cells[0].outcome";
    }
    const got = keys(validate(g.ledger, ctxOf(g)).errors);
    if (!got.includes(want)) throw new Error(which + " want " + want + " got " + show(got));
  }));

test("second batch: creates once, otherwise last, cited lines outside, broken-only states, label mapping, reaches breaks", () =>
  hegel.test((tc) => {
    const { g, m } = modelledLedger(tc);
    const which = tc.draw(gs.sampledFrom(["creates", "otherwise", "cited", "brokenNoLabel", "brokenTarget", "labelLead", "pathState", "reachesHolds"]), "which");
    let want = "";
    if (which === "creates") {
      m.events.push({ id: "again", name: "made again", by: "request", creates: true });
      for (const s of m.states) if (s.kind !== "broken only") m.cells.push({ state: s.id, event: "again", results: [{ outcome: "cannot happen" }] });
      want = "1 machines[0].events[" + (m.events.length - 1) + "].creates";
    } else if (which === "otherwise") {
      m.cells[0].results = [{ outcome: "cannot happen", when: "otherwise" }, { outcome: "cannot happen", when: "else" }];
      want = "1 machines[0].cells[0].results[0].when";
    } else if (which === "cited") {
      g.ledger.coverage[0].read = "cited lines";
      g.ledger.coverage[0].note = "only the cited lines";
      want = "1 coverage[0].read";
    } else if (which === "brokenNoLabel") {
      m.states.push({ id: "gone", name: "gone state", kind: "broken only", means: "m", stored: "s" });
      want = "3 machines[0].states[" + (m.states.length - 1) + "]";
    } else if (which === "brokenTarget") {
      m.states.push({ id: "gone", name: "gone state", kind: "broken only", means: "m", stored: "s" });
      m.model.chartStates.push({ label: "gone label", state: "gone" });
      m.cells[0].results = [{ outcome: "moves", to: "gone", does: "d", at: [m.carriers[0].at[0]] }];
      want = "2 machines[0].cells[0].results[0].to";
    } else if (which === "labelLead") {
      m.model.chartStates[0].lead = "L99";
      want = "2 machines[0].model.chartStates[0].lead";
    } else if (which === "pathState") {
      const c = m.model.runs[1].checked;
      c.path = [{ step: null, label: m.model.chartStates[0].label, state: "nowhere" }];
      want = "7 machines[0].model.runs[1].checked.path[0].state";
    } else {
      const run = m.model.runs[m.model.runs.length - 1];
      run.rules[0].expect = "holds";
      run.checked.verdicts[0].verdict = "holds";
      delete run.checked.path;
      want = "5 machines[0].model.runs[" + (m.model.runs.length - 1) + "].rules";
    }
    const got = keys(validate(g.ledger, ctxOf(g)).errors);
    if (got.length !== 1 || got[0] !== want) throw new Error(which + " want [" + want + "] got " + show(got));
  }));

test("rule 14: one item per machine and in-scope area not read in full; none outside the scope", () =>
  hegel.test((tc) => {
    const { g, m } = modelledLedger(tc);
    const inScope = tc.draw(gs.booleans(), "in scope");
    const k = tc.draw(gs.integers({ minValue: 1, maxValue: 4 }), "cites");
    g.ledger.coverage.push({ area: "src/part", inScope, files: 2, read: inScope ? "in part" : "cited lines", by: "agent", note: "n", machines: [] });
    for (let i = 0; i < k; i++) m.carriers.push({ what: "w", at: ["src/part/f" + i + ".ts:" + (i + 1)] });
    const f = validate(g.ledger, ctxOf(g));
    if (f.errors.length) throw new Error(show(f.errors));
    const items = f.open.filter((o) => o.rule === 14 && o.message.includes('"src/part"'));
    // in scope: one item for the machine that cites the area, and one for the area itself (A7)
    if (items.length !== (inScope ? 2 : 0) || (inScope && items.filter((o) => o.path.startsWith("coverage[")).length !== 1)) throw new Error("rule 14 items " + items.length);
  }));

test("G20 a lead that names a question the question does not list is an error, in both directions", () =>
  hegel.test((tc) => {
    const { g, m } = modelledLedger(tc);
    const at = m.carriers[0].at[0];
    m.leads.push({ id: "LQ", kind: "a stuck state", text: "t", result: "question", mark: "read", question: "Q8" });
    g.ledger.questions.push({ id: "Q8", leads: [m.id + "/LQ"], asks: "a", recommended: "r", because: "b", at: [at], answer: null });
    if (validate(g.ledger, ctxOf(g)).errors.length) throw new Error("linked pair refused");
    const qi = g.ledger.questions.length - 1;
    const li = m.leads.length - 1;
    const reverse = tc.draw(gs.booleans(), "reverse");
    let want: string;
    if (reverse) {
      // the lead names Q8, Q8 does not list it: another lead is listed instead
      m.leads.push({ id: "LR", kind: "a stuck state", text: "t", result: "question", mark: "read", question: "Q8" });
      g.ledger.questions[qi].leads = [m.id + "/LR"];
      want = "2 machines[0].leads[" + li + "].question";
    } else {
      // Q8 lists the lead, the lead names no question
      Object.assign(m.leads[li], { result: "cleared", mark: "checked" });
      delete m.leads[li].question;
      want = "2 questions[" + qi + "].leads[0]";
    }
    const got = keys(validate(g.ledger, ctxOf(g)).errors);
    if (got.length !== 1 || got[0] !== want) throw new Error((reverse ? "reverse" : "forward") + " want [" + want + "] got " + show(got));
  }));

test("G17 a config name is a .cfg file name in the spec's folder", () =>
  hegel.test((tc) => {
    const { g, m } = modelledLedger(tc);
    const bad = tc.draw(gs.sampledFrom(["a/b.cfg", "../x.cfg", "x.txt", "x", ".cfg/..", "a b.cfg", "x.cfg/"]), "config");
    m.model.runs[0].config = bad;
    const got = keys(validate(g.ledger, ctxOf(g)).errors);
    if (!got.includes("1 machines[0].model.runs[0].config")) throw new Error(show(bad) + " accepted: " + show(got));
  }));

test("sixth batch: commit form, the owner's answer, model and verify by treatment, a high-harm finding needs an attempt, a failing verify check is open", () =>
  hegel.test((tc) => {
    const { g, m } = modelledLedger(tc);
    const which = tc.draw(gs.sampledFrom(["commit", "answer", "model", "verify", "finding", "verifyFail"]), "which");
    const at = m.carriers[0].at[0];
    let want: string[] = [];
    let open = "";
    if (which === "commit") {
      g.ledger.commit = tc.draw(gs.sampledFrom(["--output=/tmp/x", "HEAD", "abc", "ABCDEF0", "abc1234 ", "-p"]), "commit");
      want = ["1 commit"];
    } else if (which === "answer") {
      // rule 6 does not apply to the owner's answer
      g.ledger.questions.push({ id: "Q6", leads: [], asks: "a", recommended: "r", because: "b", answer: "Refuse it when refund_status is TRUE" });
    } else if (which === "model") {
      const o = g.ledger.machines.find((x: J, i: number) => i > 0 && x.treatment !== "modelled" && x.treatment !== "pending");
      tc.assume(o !== undefined);
      o.model = m.model;
      want = ["1 machines[" + g.ledger.machines.indexOf(o) + "].model"];
    } else if (which === "verify") {
      m.verify = { skill: m.model.spec, command: "c", inSync: "i", checked: { result: "pass", engine: "e", states: 1, summary: "s" }, notCovered: "n" };
      want = ["1 machines[0].verify"];
    } else if (which === "finding") {
      m.leads.push({ id: "LF", kind: "a stuck state", text: "t", result: "finding", mark: "replayed", replay: "t.ts", steps: [{ does: "d", at }], missing: { does: "d", at }, harm: "h" });
      want = ["4 machines[0].leads[" + (m.leads.length - 1) + "].attempt"];
    } else {
      const o = g.ledger.machines.find((x: J) => x.treatment === "verify skill");
      tc.assume(o !== undefined);
      o.verify.checked.result = "fail";
      open = "13 machines[" + g.ledger.machines.indexOf(o) + "].verify.checked.result";
    }
    const f = validate(g.ledger, ctxOf(g));
    if (show(keys(f.errors)) !== show(want)) throw new Error(which + " want " + show(want) + " got " + show(keys(f.errors)));
    if (open && !keys(f.open).includes(open)) throw new Error(which + " no open item " + open);
  }));

test("ninth batch: a lead about overlapping actors names its gap, unless cleared", () =>
  hegel.test((tc) => {
    const { g, m } = modelledLedger(tc);
    const at = m.carriers[0].at[0];
    const kind = tc.draw(gs.sampledFrom(["check, then act", "suspensions", "overlaps", "stored state", "a stuck state"]), "kind");
    const result = tc.draw(gs.sampledFrom(["question", "cleared"]), "result");
    const lead: J = { id: "LG", kind, text: "t", result, mark: "checked" };
    if (result === "question") lead.question = "Q4";
    m.leads.push(lead);
    if (result === "question") g.ledger.questions.push({ id: "Q4", leads: [m.id + "/LG"], asks: "a", recommended: "r", because: "b", answer: null });
    const needs = result !== "cleared" && kind !== "a stuck state";
    const want = needs ? ["4 machines[0].leads[" + (m.leads.length - 1) + "].gap"] : [];
    const got = keys(validate(g.ledger, ctxOf(g)).errors);
    if (show(got) !== show(want)) throw new Error(kind + "/" + result + " want " + show(want) + " got " + show(got));
    lead.gap = { at, what: "The handler waits for the bank." };
    if (validate(g.ledger, ctxOf(g)).errors.length) throw new Error("a lead with its gap refused");
    lead.gap.at = "src/elsewhere/x.ts:3";
    if (!keys(validate(g.ledger, ctxOf(g)).errors).includes("8 machines[0].leads[" + (m.leads.length - 1) + ".gap.at".replace("[", "[").replace(".gap", "].gap"))) throw new Error("the gap's line is not checked against coverage");
  }));

test("eleventh batch: lead.kind is one of the named kinds; a spelling of its own is a rule 1 error", () =>
  hegel.test((tc) => {
    const { g, m } = modelledLedger(tc);
    const kind = tc.draw(gs.sampledFrom(["Overlaps", "overlaps.", "two cancels overlap", "events twice", ""]), "kind");
    m.leads[0].kind = kind;
    const got = keys(validate(g.ledger, ctxOf(g)).errors);
    if (!got.includes("1 machines[0].leads[0].kind")) throw new Error(show(kind) + " accepted: " + show(got));
  }));

// A5: a run's checked holds one verdict for each rule; a second verdict for a rule is a rule 7 error at it
test("rule 7: a second verdict for one rule in checked is an error at that verdict", () =>
  hegel.test((tc) => {
    const { g, m } = modelledLedger(tc);
    const runIdx = tc.draw(gs.integers({ minValue: 0, maxValue: m.model.runs.length - 1 }), "run");
    const verdicts = m.model.runs[runIdx].checked.verdicts;
    const v = verdicts[tc.draw(gs.integers({ minValue: 0, maxValue: verdicts.length - 1 }), "verdict")];
    verdicts.push({ ...v });
    expectOnly(keys(validate(g.ledger, ctxOf(g)).errors), "7 machines[0].model.runs[" + runIdx + "].checked.verdicts[" + (verdicts.length - 1) + "].rule");
  }));

// A7: the sweep is part of the finish line; each in-scope area whose read is not "in full" is one rule 14 open
// item at its read, whether or not a machine cites it
test("rule 14: each in-scope area not read in full is one open item at its read", () =>
  hegel.test((tc) => {
    const g = drawLedger(tc);
    const f = validate(g.ledger, ctxOf(g));
    const want = g.ledger.coverage.flatMap((c: J, i: number) => (c.inScope && c.read !== "in full" ? ["14 coverage[" + i + "].read"] : []));
    const got = keys(f.open).filter((k) => k.startsWith("14 coverage["));
    if (show(got) !== show(want)) throw new Error("want " + show(want) + " got " + show(got));
  }));
