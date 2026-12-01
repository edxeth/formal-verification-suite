// "left as is" must hold (contract of the left-as-is rule): a machine left as is is traced like a modelled one
// (rules 9, 12, 14), and its treatment holds (rule 10): two phases at most, interleavings 0, no lead a finding
// or a question. Every new item is open work, never an error.
import { test } from "node:test";
import * as hegel from "@hegeldev/hegel";
import type { TestCase } from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { validate, type Item } from "../../../skills/implicit-to-explicit/scripts/validate.ts";
import { next } from "../../../skills/implicit-to-explicit/scripts/next.ts";
import { drawLedger, ctxOf, type Gen } from "./gen.ts";

type J = Record<string, any>;
const show = (x: unknown) => JSON.stringify(x);
const key = (i: Item) => i.rule + " " + i.path + " " + i.message;
// the open items a change adds, and the errors after it
function added(g: Gen, change: () => void): { added: Item[]; errors: Item[] } {
  const before = new Set(validate(g.ledger, ctxOf(g)).open.map(key));
  change();
  const f = validate(g.ledger, ctxOf(g));
  return { added: f.open.filter((i) => !before.has(key(i))), errors: f.errors };
}
const honest = (tc: TestCase) => {
  const g = drawLedger(tc, { minMachines: 1, leftAsIs: true });
  return { g, m: g.ledger.machines[0] as J };
};
const expectOne = (r: { added: Item[]; errors: Item[] }, rule: number, path: string, what: string, has = "") => {
  if (r.errors.length) throw new Error(what + ": errors " + show(r.errors));
  if (r.added.length !== 1 || r.added[0].rule !== rule || r.added[0].path !== path || !r.added[0].message.includes(has))
    throw new Error(what + ": want one rule " + rule + " item at " + path + ", got " + show(r.added));
};
const atOf = (m: J) => m.carriers[0].at[0] as string;

// property 1
test("left as is, property 1: a generated ledger with honest left-as-is machines has no open item of the new rules", () =>
  hegel.test((tc) => {
    const g = drawLedger(tc, { minMachines: 1, leftAsIs: true });
    const f = validate(g.ledger, ctxOf(g));
    if (f.errors.length) throw new Error("drawn ledger not valid: " + show(f.errors));
    g.ledger.machines.forEach((m: J, i: number) => {
      if (m.treatment !== "left as is") return;
      const p = "machines[" + i + "]";
      const hit = f.open.filter((o) => o.path.startsWith(p + ".") && (o.rule === 9 || o.rule === 14 || (o.rule === 10 && o.path === p + ".treatment") || (o.rule === 12 && o.path === p + ".kinds")));
      if (hit.length) throw new Error("honest left-as-is machine " + m.id + " has open items " + show(hit));
    });
  }));

// property 2
test("left as is, property 2: each reason the treatment does not hold gives one rule 10 item at the treatment; a cleared or fixed lead none", () =>
  hegel.test((tc) => {
    const { g, m } = honest(tc);
    const reason = tc.draw(gs.sampledFrom(["interleavings", "third state", "question", "finding", "cleared", "fixed"]), "reason");
    const at = atOf(m);
    const l1 = m.leads[0];
    const r = added(g, () => {
      if (reason === "interleavings") m.scores.interleavings = tc.draw(gs.integers({ minValue: 1, maxValue: 5 }), "interleavings");
      else if (reason === "third state")
        while (m.states.length < 3) {
          const id = "extra" + m.states.length;
          m.states.push({ id, name: "extra state " + m.states.length, kind: "normal", means: "x", stored: "y" });
          for (const e of m.events) m.cells.push({ state: id, event: e.id, results: [{ outcome: "cannot happen" }] });
        }
      else if (reason === "question") {
        Object.assign(l1, { result: "question", mark: "read", question: "Q7", attempt: { outcome: "could not build", why: "w", harmShown: false } });
        g.ledger.questions.push({ id: "Q7", leads: [m.id + "/" + l1.id], asks: "a", recommended: "r", because: "b", answer: null });
      } else if (reason === "finding" || reason === "fixed")
        Object.assign(l1, { result: reason, mark: "replayed", replay: "t.ts", steps: [{ does: "d", at }], missing: { does: "d", at }, harm: "h", attempt: { outcome: "reproduced", test: "t.ts", harmShown: true }, ...(reason === "fixed" ? { fixedIn: "abc1234" } : {}) });
      else Object.assign(l1, { result: "cleared", mark: "checked", clearedBy: [at] });
    });
    if (reason === "cleared" || reason === "fixed") {
      if (r.errors.length || r.added.length) throw new Error(reason + " lead: " + show(r));
      return;
    }
    expectOne(r, 10, "machines[0].treatment", reason, show(m.id));
    if (!r.added[0].message.includes('"modelled"')) throw new Error("the message does not say to give it the treatment modelled: " + r.added[0].message);
  }));

// property 3
test("left as is, property 3: it is traced like a modelled machine: a missing cell, a missing kind, an area in part, no table", () =>
  hegel.test((tc) => {
    const { g, m } = honest(tc);
    const change = tc.draw(gs.sampledFrom(["cell", "kind", "area", "table"]), "change");
    const r = added(g, () => {
      if (change === "cell") m.cells.splice(tc.draw(gs.integers({ minValue: 0, maxValue: m.cells.length - 1 }), "cell"), 1);
      else if (change === "kind") m.kinds.splice(tc.draw(gs.integers({ minValue: 0, maxValue: m.kinds.length - 1 }), "kind"), 1);
      else if (change === "area") Object.assign(g.ledger.coverage.find((c: J) => c.area === "src/" + m.id), { read: "in part", note: "n" });
      else {
        m.states = [];
        m.events = [];
        m.cells = [];
        for (const l of m.leads) delete l.states;
      }
    });
    if (change === "cell") expectOne(r, 9, "machines[0].cells", change, "no cell for state");
    else if (change === "kind") expectOne(r, 12, "machines[0].kinds", change);
    else if (change === "area") {
      // the machine's item for the area it cites, as for a modelled machine; the area's own item (A7) comes after
      const areaItem = r.added.filter((x: J) => x.path.startsWith("coverage["));
      if (areaItem.length !== 1 || areaItem[0].rule !== 14) throw new Error("area: want one rule 14 item of the area, got " + show(r.added));
      expectOne({ ...r, added: r.added.filter((x: J) => !x.path.startsWith("coverage[")) }, 14, r.added[0]?.path ?? "?", change, '"src/' + m.id + '"');
    }
    else expectOne(r, 9, "machines[0].cells", change, "has no table");
  }));

// property 5
test("left as is, property 5: next names the rule 10 item with the machine's id and says to set the treatment to modelled", () =>
  hegel.test((tc) => {
    const { g, m } = honest(tc);
    m.scores.interleavings = 1;
    const f = validate(g.ledger, ctxOf(g));
    const item = f.open.find((i) => i.rule === 10 && i.path === "machines[0].treatment");
    if (!item) throw new Error("no rule 10 item: " + show(f.open));
    const n = next(g.ledger, { errors: [], open: [item] }, "L.json");
    const want = "Machine " + m.id + " is left as is, but its interleavings score is 1, above 0. Set its treatment to modelled, then run ledger next L.json again.";
    if (n.kind !== "left as is does not hold" || n.do !== want) throw new Error(show(n));
  }));
