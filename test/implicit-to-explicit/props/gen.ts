// Generator of valid ledgers (property list, section 2), built directly, never by filtering.
import type { TestCase } from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { KINDS } from "../../../skills/implicit-to-explicit/scripts/kinds.ts";

type J = Record<string, any>;

// Chunks of hostile and non-ASCII reader text; joined with spaces so that no rule-6 token can form.
const CHUNKS = ["shop", "Order", "é", "中文", "🙂", "שלום", "|", "`", "\\", "\n", "\r\n", "<", ">", "&", "*", "_", "[", "]", "#", "$", '"', "'", "</script>", "</SCRIPT ", "<!--", "-->", "$&", "$'", "$1", "$$", "\u2028", "\u2029", "API", "a < b", "TRUEST", "e-mail", "<img src=x onerror=alert(1)>", "&amp;", ":", ";", "-->", "%%", "[*]", "{", "}", "end", "<br/>", "#35;"];

export function words(tc: TestCase, label = "text"): string {
  const parts = tc.draw(gs.arrays(gs.sampledFrom(CHUNKS), { minSize: 1, maxSize: 4 }), label);
  return parts.join(" ");
}

export type Gen = { ledger: J; files: Set<string> };

// a commit hash of 7 to 40 lowercase hexadecimal digits, the form of the ledger's commit
export function drawCommit(tc: TestCase, label = "commit"): string {
  return tc.draw(gs.arrays(gs.sampledFrom([..."0123456789abcdef"]), { minSize: 7, maxSize: 40 }), label).join("");
}

// fixed: machine 0 holds a fixed lead (it has cells: use it with modelled); leftAsIs: machine 0 is left as is
export function drawLedger(tc: TestCase, opts: { minMachines?: number; modelled?: boolean; verifySkill?: boolean; fixed?: boolean; leftAsIs?: boolean } = {}): Gen {
  // Replay fixtures referenced by generated leads and the mutations of those leads.
  const files = new Set(["tests/found.test.ts", "tests/fixed.test.ts", "tests/refused.test.ts", "tests/only.test.ts", "tests/x.test.ts", "t.ts"]);
  const nMachines = tc.draw(gs.integers({ minValue: opts.minMachines ?? 0, maxValue: 4 }), "machines");
  const machines: J[] = [];
  const coverage: J[] = [];
  const questionLeads: string[] = [];
  for (let mi = 0; mi < nMachines; mi++) {
    const id = "m" + mi + (mi % 2 ? "-x" : "");
    const treatment = opts.modelled && mi === 0 ? "modelled" : opts.leftAsIs && mi === 0 ? "left as is" : opts.verifySkill && mi === 1 ? "verify skill" : tc.draw(gs.sampledFrom(["modelled", "left as is", "verify skill", "pending"]), "treatment");
    const area = "src/" + id;
    coverage.push({ area, inScope: true, files: 1, read: "in full", by: "agent", machines: [id] });
    // a sibling area that is a string prefix of this one, to test segment-wise containment
    coverage.push({ area: "src/" + id + "b", inScope: true, files: 1, read: "in part", by: "helper", note: words(tc, "note"), machines: [] });
    // a single file outside the scope, of which only the cited lines were read
    coverage.push({ area: "lib/" + id + ".ts", inScope: false, files: 1, read: "cited lines", by: "agent", note: words(tc, "note"), machines: [id] });
    const at = area + "/f.ts:1-2";
    const m: J = { id, name: words(tc, "name") + " #" + mi, loss: words(tc, "loss"), treatment };
    if (treatment !== "modelled") m.why = words(tc, "why");
    machines.push(m);
    if (treatment === "pending") continue;
    // a machine left as is is honest (rule 10): at most two states, interleavings 0, no lead a finding or a question
    const honest = treatment === "left as is";
    m.scores = { harm: "high", interleavings: honest ? 0 : 1, noMeaning: 0, modules: 1 };
    m.carriers = [{ what: words(tc, "what"), at: [at] }];
    m.writers = [{ what: words(tc, "what"), by: "worker", at: [tc.draw(gs.booleans(), "outside") ? "lib/" + id + ".ts:4" : at] }];
    const withCells = treatment !== "verify skill";
    const nStates = withCells ? tc.draw(gs.integers({ minValue: 1, maxValue: honest ? 2 : 5 }), "states") : 0;
    const nEvents = withCells ? tc.draw(gs.integers({ minValue: 1, maxValue: 4 }), "events") : 0;
    m.states = [];
    for (let i = 0; i < nStates; i++) {
      const kind = i === 0 ? "start" : tc.draw(gs.sampledFrom(["normal", "end", "no meaning"]), "kind");
      // ids "s1" and "s10" style prefixes come from the shared "s" + index
      m.states.push({ id: "s" + i, name: words(tc, "state name") + " #" + i, kind, means: words(tc, "means"), stored: "status_" + i });
    }
    m.events = [];
    for (let i = 0; i < nEvents; i++) m.events.push({ id: "e" + i, name: words(tc, "event name") + " #" + i, by: "request", creates: i === 0 });
    m.leads = [];
    const noMeaning = m.states.filter((s: J) => s.kind === "no meaning").map((s: J) => s.id);
    if (withCells) {
      const l1: J = { id: "L1", kind: "a case that nothing handles", text: words(tc, "lead text"), result: "cleared", mark: "checked" };
      if (noMeaning.length) l1.states = noMeaning;
      m.leads.push(l1);
    }
    if (withCells && !honest && tc.draw(gs.booleans(), "question lead")) {
      // a question lead of a high-harm machine owes a replay attempt (rule 12); the only outcome that keeps it a
      // question is "could not build"
      m.leads.push({ id: "L10", kind: "a stuck state", text: words(tc, "lead text"), result: "question", mark: "read", question: "Q1",
        attempt: { outcome: "could not build", why: words(tc, "why"), harmShown: tc.draw(gs.booleans(), "question harm shown") } });
      questionLeads.push(id + "/L10");
    }
    // findings (a reproduced attempt goes with either replayed mark: A2), replay attempts of each outcome, and an assumption (review: the valid ledger reaches them)
    if (withCells && !honest && tc.draw(gs.booleans(), "finding")) {
      const f: J = { id: "L-found", kind: "events in another order", text: words(tc, "lead text"), result: "finding", mark: tc.draw(gs.sampledFrom(["replayed", "replayed (fault)"]), "found mark"), replay: "tests/found.test.ts",
        steps: [{ does: words(tc, "step"), at }], missing: { does: words(tc, "missing"), at }, harm: words(tc, "harm"),
        attempt: { outcome: "reproduced", test: "tests/found.test.ts", harmShown: tc.draw(gs.booleans(), "harm shown") } };
      if (treatment === "modelled") f.rule = "NoLost";
      m.leads.push(f);
    }
    // a finding whose bug was fixed: the story as found, the change that fixed it; its rule holds on the code
    if (withCells && ((opts.fixed && mi === 0) || tc.draw(gs.booleans(), "fixed"))) {
      const f: J = { id: "L-fixed", kind: "events in another order", text: words(tc, "lead text"), result: "fixed", fixedIn: drawCommit(tc, "fixed in"), mark: tc.draw(gs.sampledFrom(["replayed", "replayed (fault)"]), "fixed mark"), replay: "tests/fixed.test.ts",
        steps: [{ does: words(tc, "step"), at }], missing: { does: words(tc, "missing"), at }, harm: words(tc, "harm"),
        attempt: { outcome: "reproduced", test: "tests/fixed.test.ts", harmShown: tc.draw(gs.booleans(), "fixed harm shown") } };
      if (treatment === "modelled") f.rule = "NoLost";
      m.leads.push(f);
    }
    if (withCells && tc.draw(gs.booleans(), "refused")) {
      m.leads.push({ id: "L-refused", kind: "a step that nothing checks", text: words(tc, "lead text"), result: "cleared", mark: "checked", clearedBy: [at],
        attempt: { outcome: "refused by the code", test: "tests/refused.test.ts", at, harmShown: false } });
    }
    if (withCells && !honest && tc.draw(gs.booleans(), "assumed")) {
      m.leads.push({ id: "L-assumed", kind: "check, then act", text: words(tc, "lead text"), result: "question", mark: "checked under an assumption", assumes: words(tc, "assumes"), question: "Q1", gap: { at, what: words(tc, "gap") },
        attempt: { outcome: "could not build", why: words(tc, "why"), harmShown: false } });
      questionLeads.push(id + "/L-assumed");
    }
    m.cells = [];
    for (const s of m.states)
      for (const e of m.events) {
        const n = tc.draw(gs.integers({ minValue: 1, maxValue: 3 }), "results");
        const results: J[] = [];
        for (let k = 0; k < n; k++) {
          const outcome = tc.draw(gs.sampledFrom(["moves", "refused", "unspecified", "cannot happen"]), "outcome");
          const r: J = { outcome };
          if (outcome === "moves" || outcome === "unspecified") r.to = "s" + tc.draw(gs.integers({ minValue: 0, maxValue: nStates - 1 }), "to");
          if (n > 1) r.when = k === n - 1 && tc.draw(gs.booleans(), "otherwise") ? "otherwise" : words(tc, "when") + " #" + k;
          if (outcome !== "cannot happen") r.does = words(tc, "does");
          if (outcome !== "cannot happen") r.at = [at];
          if (outcome === "unspecified") r.lead = "L1";
          results.push(r);
        }
        m.cells.push({ state: s.id, event: e.id, results });
      }
    m.kinds = KINDS.map((k) => ({ kind: k, leads: [], none: words(tc, "none") }));
    m.model = null;
    m.verify = null;
    if (treatment === "verify skill") {
      files.add("skills/verify-" + id + "/SKILL.md");
      m.verify = { skill: "skills/verify-" + id + "/SKILL.md", command: "npm run verify", inSync: words(tc, "insync"), checked: { result: "pass", engine: "everystate 0.4.3", states: 3, summary: words(tc, "summary") }, notCovered: words(tc, "notcovered") };
    }
    if (treatment === "modelled") {
      const dir = "docs/state-machines/" + id;
      files.add(dir + "/Spec.tla");
      files.add(dir + "/view.mjs");
      const nRules = tc.draw(gs.integers({ minValue: 1, maxValue: 3 }), "rules");
      const rules: J[] = [{ id: "TypeOK", kind: "type", says: words(tc, "says") }, { id: "NoDeadlock", kind: "deadlock", says: words(tc, "says") }];
      // NoLost and NoLostRows: rule ids that are prefixes of each other
      for (let i = 0; i < nRules; i++) rules.push({ id: ["NoLost", "NoLostRows", "Once"][i], kind: "rule", says: words(tc, "says") });
      // a label is one line: /statechart prints each path step on one line
      const chartStates: J[] = m.states.map((s: J, i: number) => ({ label: words(tc, "label").replace(/[\r\n\u2028\u2029]/g, " ") + " #" + i, state: s.id }));
      // a 'broken only' state: no cells, not in the picture, the state of a chart label
      if (tc.draw(gs.booleans(), "broken only")) {
        m.states.push({ id: "broken", name: words(tc, "state name") + " #broken", kind: "broken only", means: words(tc, "means"), stored: "x" });
        chartStates.push({ label: "broken label", state: "broken", lead: "L1" });
      }
      // a label that spans several states and lights none
      if (tc.draw(gs.booleans(), "null label")) chartStates.push({ label: "spans states", state: null, note: words(tc, "note") });
      if (chartStates.length && tc.draw(gs.booleans(), "label lead")) chartStates[0].lead = "L1";
      const withChart = tc.draw(gs.booleans(), "chart");
      // the label of the path step: any chart label, the one with no single state too (A4)
      const stepLabel = chartStates.length ? chartStates[tc.draw(gs.integers({ minValue: 0, maxValue: chartStates.length - 1 }), "path label")] : null;
      const checked = (rs: J[]) => ({
        engine: "TLC2 Version 2.19 (everystate 0.4.3)",
        states: 7,
        verdicts: rs.map((r) => ({ rule: r.rule, verdict: r.expect })),
        ...(rs.some((r) => r.expect === "breaks") ? { path: stepLabel ? [{ step: null, label: stepLabel.label, state: stepLabel.state }] : [] } : {}),
        ...(withChart ? { chart: dir + "/charts/x.svg" } : { chart: null, chartNote: words(tc, "chart note") }),
      });
      const codeRules = rules.map((r) => ({ rule: r.id, expect: "holds" }));
      const runs: J[] = [{ config: "MC_code.cfg", kind: "code", rules: codeRules, checked: checked(codeRules) }];
      rules
        .filter((r) => r.kind === "rule" || r.kind === "deadlock")
        .forEach((r, i) => {
          const rr = [{ rule: r.id, expect: "breaks" }];
          runs.push({ config: "MC_broken_" + i + ".cfg", kind: "broken on purpose", differs: words(tc, "differs"), rules: rr, checked: checked(rr) });
        });
      rules.push({ id: "NeverDone", kind: "rule", says: words(tc, "says") });
      const reach = [{ rule: "NeverDone", expect: "breaks" }];
      runs.push({ config: "MC_reaches.cfg", kind: "reaches", differs: words(tc, "differs"), rules: reach, checked: checked(reach) });
      m.model = { spec: dir + "/Spec.tla", view: dir + "/view.mjs", bounds: words(tc, "bounds"), leavesOut: words(tc, "leaves out"), chartStates, rules, runs };
    }
  }
  const questions: J[] = questionLeads.length
    ? [{ id: "Q1", leads: questionLeads, asks: words(tc, "asks"), ...(tc.draw(gs.booleans(), "options") ? { options: [{ id: "yes", text: words(tc, "option") }, { id: "no-way", text: words(tc, "option") }], recommended: tc.draw(gs.sampledFrom(["yes", "no-way"]), "rec") } : { recommended: words(tc, "rec") }), because: words(tc, "because"), at: [coverage[0].area + "/f.ts:3"], answer: null }]
    : [];
  return {
    ledger: { schema: "implicit-to-explicit/ledger@1", project: "shop", scope: words(tc, "scope"), commit: "abc1234", ...(tc.draw(gs.booleans(), "dated") ? { updated: "2026-11-30" } : {}), coverage, machines, questions },
    files,
  };
}

export const ctxOf = (g: Gen, ledgerDir = "docs") => ({ ledgerDir, exists: (p: string) => g.files.has(p) });
