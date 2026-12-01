// Eighth batch: next. It names an item check reports (or a ready question), it says "nothing open" exactly
// when check --done passes, doing what it says removes the item and brings back no earlier kind, and every
// kind of its table is reached.
import { test } from "node:test";
import * as hegel from "@hegeldev/hegel";
import type { TestCase } from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { validate } from "../../../skills/implicit-to-explicit/scripts/validate.ts";
import { KINDS } from "../../../skills/implicit-to-explicit/scripts/kinds.ts";
import { ready, outline, outlineFastCheck } from "../../../skills/implicit-to-explicit/scripts/agent.ts";
import { stripTypeScriptTypes } from "node:module";
import { next, NEXT, kindOf } from "../../../skills/implicit-to-explicit/scripts/next.ts";
import { drawLedger, ctxOf, type Gen } from "./gen.ts";

type J = Record<string, any>;
const show = (x: unknown) => JSON.stringify(x);
const ORDER = new Map(NEXT.map((n, i) => [n.kind, i]));

// injections that open one kind of item on a drawn ledger; each returns false when the ledger has no site
const INJECT: Record<string, (tc: TestCase, l: J) => boolean> = {
  "run failed": (_tc, l) => {
    const m = l.machines.find((x: J) => x.model?.runs?.[0]?.checked);
    if (!m) return false;
    m.model.runs[0].checked.stopped = true;
    return true;
  },
  empty: (_tc, l) => {
    l.machines = [];
    l.coverage = [];
    l.questions = [];
    return true;
  },
  "no model": (_tc, l) => {
    const m = l.machines.find((x: J) => x.treatment === "modelled");
    if (!m) return false;
    m.model = null;
    for (const ld of m.leads) delete ld.rule;
    return true;
  },
  error: (_tc, l) => ((l.scope = "has_snake_case"), true),
  pending: (_tc, l) => (l.machines.push({ id: "late", name: "Late", loss: "l", treatment: "pending", why: "w" }), true),
  // a machine left as is, traced in full, whose interleavings score says it is not two plain phases
  "left as is does not hold": (_tc, l) => (l.coverage.push({ area: "src/lax", inScope: true, files: 1, read: "in full", by: "agent", machines: [] }), l.machines.push({ ...traced(), carriers: [{ what: "w", at: ["src/lax/f.ts:1"] }], id: "lax", name: "Lax", loss: "l", treatment: "left as is", why: "w", scores: { harm: "low", interleavings: 1, noMeaning: 0, modules: 1 } }), true),
  "not analysed": (_tc, l) => {
    const m = l.machines.find((x: J) => x.cells?.length);
    if (!m) return false;
    m.cells[0].results = [{ outcome: "not analysed" }];
    return true;
  },
  "kind not considered": (_tc, l) => {
    const m = l.machines.find((x: J) => x.treatment === "modelled");
    if (!m) return false;
    m.kinds.pop();
    return true;
  },
  "lead without result": (_tc, l) => {
    const m = l.machines.find((x: J) => x.cells?.length);
    if (!m) return false;
    delete m.leads[0].result;
    delete m.leads[0].attempt;
    m.leads[0].mark = "read";
    return true;
  },
  "run not checked": (_tc, l) => {
    const m = l.machines.find((x: J) => x.model);
    if (!m) return false;
    delete m.model.runs[0].checked;
    return true;
  },
  "project check fails": (_tc, l) => {
    const m = l.machines.find((x: J) => x.verify);
    if (!m) return false;
    m.verify.checked.result = "fail";
    return true;
  },
  "never seen to fail": (_tc, l) => {
    const m = l.machines.find((x: J) => x.model);
    if (!m) return false;
    m.model.runs = m.model.runs.filter((r: J) => r.kind !== "reaches");
    return true;
  },
  "no attempt": (_tc, l) => {
    const m = l.machines.find((x: J) => x.cells?.length);
    if (!m) return false;
    m.scores.harm = "high";
    Object.assign(m.leads[0], { result: "cleared", mark: "checked" });
    delete m.leads[0].attempt;
    return true;
  },
  "area not read in full": (_tc, l) => {
    const m = l.machines.find((x: J) => x.treatment === "modelled");
    if (!m) return false;
    const c = l.coverage.find((x: J) => x.area === "src/" + m.id);
    c.read = "in part";
    c.note = "n";
    return true;
  },
  "ready question": (_tc, l) => {
    const m = l.machines.find((x: J) => x.cells?.length);
    if (!m) return false;
    const at = m.carriers[0].at[0];
    m.leads.push({ id: "LQ", kind: "a stuck state", text: "t", result: "finding", mark: "replayed", replay: "t.ts", steps: [{ does: "d", at }], missing: { does: "d", at }, harm: "h", question: "Q9", attempt: { outcome: "reproduced", test: "t.ts", harmShown: true } });
    l.questions.push({ id: "Q8", leads: [], asks: "first?", recommended: "r", because: "b", answer: null });
    l.questions.push({ id: "Q9", leads: [m.id + "/LQ"], after: ["Q8"], asks: "then?", recommended: "r", because: "b", answer: null });
    return true;
  },
};

// the table and kinds of a one-state, one-event machine, traced in full
function traced(): J {
  return { carriers: [], writers: [], states: [{ id: "a", name: "A", kind: "start", means: "x", stored: "y" }], events: [{ id: "e", name: "E", by: "request", creates: false }], cells: [{ state: "a", event: "e", results: [{ outcome: "cannot happen" }] }], kinds: KINDS.map((k) => ({ kind: k, leads: [], none: "n" })), leads: [{ id: "L1", kind: "a case that nothing handles", text: "t", result: "cleared", mark: "checked" }] };
}

function drawOpen(tc: TestCase): Gen {
  const g = drawLedger(tc, { minMachines: 1, modelled: true });
  for (const k of Object.keys(INJECT)) if (tc.draw(gs.booleans(), "inject " + k)) INJECT[k](tc, g.ledger);
  return g;
}

test("next: 'nothing open' exactly when check --done passes, and it names an item check reports or a ready question", () =>
  hegel.test((tc) => {
    const g = drawOpen(tc);
    const f = validate(g.ledger, ctxOf(g));
    const n = next(g.ledger, f, "L.json");
    if ((n.kind === "nothing open") !== (f.errors.length === 0 && f.open.length === 0)) throw new Error("next " + n.kind + " with " + f.errors.length + " errors, " + f.open.length + " open");
    if (n.kind === "nothing open") return;
    const paths = [...f.errors, ...f.open].map((i) => i.path);
    if (n.kind === "ready question") {
      const id = g.ledger.questions[Number(/questions\[(\d+)\]/.exec(n.path as string)?.[1])].id;
      if (!ready(g.ledger).includes(id)) throw new Error("named question " + id + " is not ready");
    } else if (!paths.includes(n.path as string)) throw new Error("next names " + n.path + ", which check does not report");
    if (!n.do || n.do.includes("{")) throw new Error("instruction not filled: " + n.do);
  }));

// what an agent does about each kind, simulated on the ledger
function repair(l: J, kind: string, p: string): void {
  const mi = Number(/^machines\[(\d+)\]/.exec(p)?.[1]);
  const m = l.machines[mi];
  const at = (m?.carriers?.[0]?.at?.[0] as string) ?? "src/m0/f.ts:1";
  const li = Number(/\.leads\[(\d+)\]/.exec(p)?.[1]);
  // a machine left as is is traced in full: its table and its kinds (left-as-is rule)
  if (kind === "pending") Object.assign(m, { ...traced(), treatment: "left as is", scores: { harm: "low", interleavings: 0, noMeaning: 0, modules: 1 } });
  else if (kind === "left as is does not hold") Object.assign(m, { treatment: "modelled", model: null });
  else if (kind === "not analysed") {
    const ci = /\.cells\[(\d+)\]\.results\[(\d+)\]/.exec(p);
    if (ci) m.cells[Number(ci[1])].results[Number(ci[2])] = { outcome: "cannot happen", ...(m.cells[Number(ci[1])].results.length > 1 ? { when: "w" + ci[2] } : {}) };
    else
      for (const s of m.states)
        for (const e of m.events) if (s.kind !== "broken only" && !m.cells.some((c: J) => c.state === s.id && c.event === e.id)) m.cells.push({ state: s.id, event: e.id, results: [{ outcome: "cannot happen" }] });
  } else if (kind === "kind not considered") {
    for (const k of KINDS) if (!m.kinds.some((x: J) => x.kind === k)) m.kinds.push({ kind: k, leads: [], none: "n" });
  } else if (kind === "lead without result") Object.assign(m.leads[li], { result: "cleared", mark: "checked" });
  else if (kind === "run not checked") {
    const run = m.model.runs[Number(/\.runs\[(\d+)\]/.exec(p)?.[1])];
    const label = m.model.chartStates.find((c: J) => c.state !== null) ?? m.model.chartStates[0];
    run.checked = { engine: "e", states: 1, verdicts: run.rules.map((r: J) => ({ rule: r.rule, verdict: r.expect })), chart: null, chartNote: "n" };
    if (run.rules.some((r: J) => r.expect === "breaks")) run.checked.path = [{ step: null, label: label.label, state: label.state }];
  } else if (kind === "project check fails") m.verify.checked.result = "pass";
  else if (kind === "never seen to fail") {
    const label = m.model.chartStates.find((c: J) => c.state !== null) ?? m.model.chartStates[0];
    const checked = (rs: J[]) => ({ engine: "e", states: 1, verdicts: rs.map((r) => ({ rule: r.rule, verdict: r.expect })), ...(rs.some((r) => r.expect === "breaks") ? { path: [{ step: null, label: label.label, state: label.state }] } : {}), chart: null, chartNote: "n" });
    const ri = /\.rules\[(\d+)\]/.exec(p);
    const n = m.model.runs.length;
    if (!ri) {
      m.model.rules.push({ id: "NeverFixed", kind: "rule", says: "s" });
      const rr = [{ rule: "NeverFixed", expect: "breaks" }];
      m.model.runs.push({ config: "MC_fix_" + n + ".cfg", kind: "reaches", differs: "d", rules: rr, checked: checked(rr) });
    } else {
      const rule = m.model.rules[Number(ri[1])].id;
      if (!m.model.runs.some((r: J) => r.kind === "code" && r.rules.some((x: J) => x.rule === rule))) {
        const rr = [{ rule, expect: "holds" }];
        m.model.runs.push({ config: "MC_fix_" + n + ".cfg", kind: "code", rules: rr, checked: checked(rr) });
      }
      const rb = [{ rule, expect: "breaks" }];
      m.model.runs.push({ config: "MC_fix_b" + n + ".cfg", kind: "broken on purpose", differs: "d", rules: rb, checked: checked(rb) });
    }
  } else if (kind === "no attempt") {
    const ld = m.leads[li];
    if (p.endsWith(".harmShown")) ld.attempt.harmShown = true;
    else {
      Object.assign(ld, { result: "cleared", mark: "checked", clearedBy: [at], attempt: { outcome: "refused by the code", test: "t.ts", at, harmShown: false } });
      if (ld.question) {
        const q = l.questions.find((x: J) => x.id === ld.question);
        q.leads = q.leads.filter((x: string) => x !== m.id + "/" + ld.id);
        delete ld.question;
      }
    }
  } else if (kind === "area not read in full") {
    const area = /in the area "([^"]+)"/.exec(p)?.[1];
    void area;
  } else if (kind === "ready question") {
    const q = l.questions[Number(/questions\[(\d+)\]/.exec(p)?.[1])];
    q.answer = "keep";
  }
}

test("next: doing what it says removes that item and brings back no earlier kind", () =>
  hegel.test((tc) => {
    const g = drawOpen(tc);
    let f = validate(g.ledger, ctxOf(g));
    tc.assume(f.errors.length === 0);
    for (let step = 0; step < 6; step++) {
      const n = next(g.ledger, f, "L.json");
      if (n.kind === "nothing open" || n.kind === "error" || n.kind === "no model" || n.kind === "empty" || n.kind === "run failed") return;
      const before = [...f.open].map((i) => kindOf(i, false) + " " + i.path);
      if (n.kind === "area not read in full") {
        const i = f.open.find((x) => x.path === n.path) as J;
        const area = /in the area "([^"]+)"/.exec(i.message)?.[1];
        const c = g.ledger.coverage.find((x: J) => x.area === area);
        c.read = "in full";
        delete c.note;
      } else repair(g.ledger, n.kind, n.path as string);
      f = validate(g.ledger, ctxOf(g));
      // setting the treatment to modelled leaves the model to write: next's "no model" step, and nothing else
      if (n.kind === "left as is does not hold") {
        const mp = /^machines\[\d+\]/.exec(n.path as string)?.[0];
        if (!f.errors.length || f.errors.some((e) => kindOf(e, true) !== "no model" || e.path !== mp + ".model")) throw new Error("repair of " + n.kind + " gave " + show(f.errors));
        return;
      }
      if (f.errors.length) throw new Error("repair of " + n.kind + " gave errors " + show(f.errors));
      const after = [...f.open].map((i) => kindOf(i, false) + " " + i.path);
      if (n.kind !== "ready question" && after.includes(n.kind + " " + n.path)) throw new Error(n.kind + " at " + n.path + " still open after its repair");
      const k = ORDER.get(n.kind) as number;
      const back = after.filter((x) => !before.includes(x) && (ORDER.get(x.slice(0, x.lastIndexOf(" machines") > 0 ? x.indexOf(" machines") : x.indexOf(" "))) as number) < k);
      if (back.length) throw new Error("repairing " + n.kind + " brought back " + show(back));
    }
  }, { testCases: 80 }));

test("next: every kind of its table is reached by some ledger, and --json carries the same", () => {
  // each kind gets its own cases, and every case must reach it: nothing here is left to the luck of a draw
  for (const kind of Object.keys(INJECT)) hegel.test((tc) => {
    // a modelled machine and one with the project's own check, so that every kind has a place in every case
    const g = drawLedger(tc, { minMachines: 2, modelled: true, verifySkill: true });
    // only one kind open, so that it is the one next names
    // clear what the drawn ledger has open, then inject
    for (let k = 0; k < 20; k++) {
      const f = validate(g.ledger, ctxOf(g));
      const n = next(g.ledger, f, "L.json");
      if (n.kind === "nothing open" || n.kind === "error") break;
      if (n.kind === "area not read in full") {
        const area = /in the area "([^"]+)"/.exec((f.open.find((x) => x.path === n.path) as J).message)?.[1];
        const c = g.ledger.coverage.find((x: J) => x.area === area);
        c.read = "in full";
        delete c.note;
      } else repair(g.ledger, n.kind, n.path as string);
    }
    tc.assume(INJECT[kind](tc, g.ledger));
    const n = next(g.ledger, validate(g.ledger, ctxOf(g)), "L.json");
    if (n.kind !== kind) throw new Error("opened " + show(kind) + " alone and next names " + show(n.kind) + ": " + n.do);
    if (JSON.stringify(JSON.parse(JSON.stringify(n))) !== JSON.stringify(n)) throw new Error("json");
  }, { testCases: 30 });
  const missing = NEXT.map((x) => x.kind).filter((k) => k !== "nothing open" && !(k in INJECT));
  if (missing.length) throw new Error("kinds never reached: " + show(missing));
});

test("next: the item it names comes first by machine rank, then by the table's order", () =>
  hegel.test((tc) => {
    const g = drawOpen(tc);
    const f = validate(g.ledger, ctxOf(g));
    tc.assume(f.errors.length === 0);
    const n = next(g.ledger, f, "L.json");
    const items = f.open.map((i) => ({ k: kindOf(i, false), m: Number(/^machines\[(\d+)\]/.exec(i.path)?.[1] ?? 1e9) })).filter((x) => x.k !== "ready question");
    tc.assume(items.length > 0);
    const best = items.sort((a, b) => a.m - b.m || (ORDER.get(a.k) as number) - (ORDER.get(b.k) as number))[0];
    const nm = Number(/^machines\[(\d+)\]/.exec(n.path as string)?.[1] ?? 1e9);
    if (n.kind !== best.k || nm !== best.m) throw new Error("next " + n.kind + " of machine " + nm + ", want " + best.k + " of machine " + best.m);
  }));

test("next: a question no finding needs is not open work; next says nothing open and names it as optional", () =>
  hegel.test((tc) => {
    const g = drawLedger(tc, { minMachines: 1, modelled: true });
    for (let k = 0; k < 30; k++) {
      const f = validate(g.ledger, ctxOf(g));
      const n = next(g.ledger, f, "L.json");
      if (n.kind === "nothing open" || n.kind === "error") break;
      if (n.kind === "area not read in full") {
        const area = /in the area "([^"]+)"/.exec((f.open.find((x) => x.path === n.path) as J).message)?.[1];
        const c = g.ledger.coverage.find((x: J) => x.area === area);
        c.read = "in full";
        delete c.note;
      } else repair(g.ledger, n.kind, n.path as string);
    }
    g.ledger.questions.push({ id: "Q5", leads: [], asks: "a", recommended: "r", because: "b", answer: null });
    const f = validate(g.ledger, ctxOf(g));
    tc.assume(f.errors.length === 0 && f.open.length === 0);
    const n = next(g.ledger, f, "L.json");
    if (n.kind !== "nothing open" || !n.also.join(" ").includes("Q5")) throw new Error(show(n));
  }));

test("next: its sentences read whole, an error under checked sends the agent to runs, and an empty ledger is the start", () =>
  hegel.test((tc) => {
    const g = drawOpen(tc);
    const n = next(g.ledger, validate(g.ledger, ctxOf(g)), "L.json");
    if (/\.\. |\. and |\.\)|\.\.$/.test(n.do)) throw new Error("broken sentence: " + n.do);
    if (/[^.!?:] (Then run|Add the run|Fix what)/.test(n.do)) throw new Error("a sentence runs on: " + n.do);
    if (n.kind === "not analysed" && !/^Read the code for state "[^"]*" and event "[^"]*" of "[^"]*" and write/.test(n.do)) throw new Error(n.do);
    const f0 = validate(g.ledger, ctxOf(g));
    if (n.path && f0.errors.some((x) => x.path === n.path) && /\.checked(\.|$)/.test(n.path) && (n.kind !== "run failed" || !n.do.includes("ledger runs L.json"))) throw new Error("checked error routed to " + n.kind + ": " + n.do);
    // a stopped run alone: next sends the agent to runs, never to the field
    const g2 = drawLedger(tc, { minMachines: 1, modelled: true });
    const run = g2.ledger.machines[0].model.runs[0];
    run.checked.stopped = true;
    const f2 = validate(g2.ledger, ctxOf(g2));
    if (f2.errors.length === 1) {
      const n2 = next(g2.ledger, f2, "L.json");
      if (n2.kind !== "run failed" || !n2.do.includes("ledger runs L.json --machine " + g2.ledger.machines[0].id) || !n2.do.includes("Do not edit checked")) throw new Error("stopped run: " + n2.do);
    }
    // an error at a cell keeps the error's own words; the cell's state and event are the wording of a cell not analysed yet
    const g3 = drawLedger(tc, { minMachines: 1 });
    const r3 = g3.ledger.machines[0].cells?.[0]?.results?.[0];
    if (r3) {
      r3.lead = "no-such-lead";
      const f3 = validate(g3.ledger, ctxOf(g3));
      const n3 = next(g3.ledger, f3, "L.json");
      const e3 = f3.errors.find((x) => x.path === n3.path);
      if (n3.kind === "error" && e3 && /\.cells\[/.test(e3.path)) {
        if (!n3.do.includes(e3.message.slice(e3.path.length + 2))) throw new Error("the error's words are lost: " + n3.do);
        if (/[^.!?:] Then run/.test(n3.do)) throw new Error("a sentence runs on: " + n3.do);
      }
    }
    const empty = { schema: g.ledger.schema, project: "p", scope: "s", commit: "abc1234", coverage: [], machines: [], questions: [] };
    const e = next(empty, validate(empty, ctxOf(g)), "L.json");
    if (e.kind !== "empty") throw new Error("empty ledger: " + e.kind);
  }));

// property 6: the "no attempt" instruction is doable for a question lead from reading: the outline it names
// runs on a lead with no rule, or with a rule no checked run breaks, and works from the lead's own cells.
test("next: for a question lead with no rule (or one no run breaks), the outline that 'no attempt' names runs, from the lead's cells", () =>
  hegel.test((tc) => {
    const g = drawLedger(tc, { minMachines: 1, modelled: true });
    const m = g.ledger.machines[0];
    m.scores.harm = "high";
    const lead: J = { id: "LQ", kind: "a stuck state", text: "t", result: "question", mark: tc.draw(gs.sampledFrom(["read", "read (helper)"]), "mark"), question: "Q7" };
    // TypeOK holds in every run of the drawn model: no checked run breaks it
    if (tc.draw(gs.booleans(), "rule no run breaks")) lead.rule = "TypeOK";
    const nCells = tc.draw(gs.integers({ minValue: 0, maxValue: 3 }), "lead cells");
    lead.cells = Array.from({ length: nCells }, (_, k) => ({ state: m.states[tc.draw(gs.integers({ minValue: 0, maxValue: m.states.length - 1 }), "cell state " + k)].id, event: m.events[tc.draw(gs.integers({ minValue: 0, maxValue: m.events.length - 1 }), "cell event " + k)].id }));
    if (!nCells) delete lead.cells;
    if (tc.draw(gs.booleans(), "lead states")) lead.states = [m.states[m.states.length - 1].id];
    m.leads.push(lead);
    g.ledger.questions.push({ id: "Q7", leads: [m.id + "/LQ"], asks: "a", recommended: "r", because: "b", answer: null });
    const f = validate(g.ledger, ctxOf(g));
    if (f.errors.length) throw new Error("errors " + show(f.errors));
    const item = f.open.find((i) => i.path === "machines[0].leads[" + (m.leads.length - 1) + "].attempt");
    if (!item) throw new Error("no rule 12 item for the question lead: " + show(f.open));
    // next on that item alone: its instruction
    const n = next(g.ledger, { errors: [], open: [item] }, "L.json");
    if (n.kind !== "no attempt") throw new Error(n.kind);
    const cmd = /run ledger outline L\.json (\S+) --fast-check/.exec(n.do);
    if (!cmd || cmd[1] !== m.id + "/LQ") throw new Error("names no outline of the lead: " + n.do);
    const text = outline(g.ledger, cmd[1]);
    const ts = outlineFastCheck(g.ledger, cmd[1]);
    stripTypeScriptTypes(ts); // throws on a syntax error
    // each of the lead's cells is a step, marked as not checked by the model
    // names may hold line breaks: a step is the text from "\nK. " to the next step or the rule line
    const cells: J[] = lead.cells ?? [];
    let from = 0;
    for (const [k, c] of cells.entries()) {
      const ev = m.events.find((e: J) => e.id === c.event).name;
      const start = text.indexOf("\n" + (k + 1) + ". " + ev + " in ", from);
      if (start < 0) throw new Error("step " + (k + 1) + " missing or out of order:\n" + text);
      const end = k + 1 < cells.length ? text.indexOf("\n" + (k + 2) + ". ", start + 1) : text.indexOf("\n\nThe rule that must break: ", start);
      if (!text.slice(start, end).includes("the model has not checked this step")) throw new Error("step " + (k + 1) + " not marked:\n" + text);
      if (!ts.includes("class Step" + (k + 1) + " ")) throw new Error("fast-check step " + (k + 1) + ":\n" + ts);
      from = start + 1;
    }
    if (ts.includes("class Step" + (cells.length + 1) + " ")) throw new Error("one step too many:\n" + ts);
    if (!text.includes("The loss to assert on: " + m.loss)) throw new Error("loss:\n" + text);
  }));
