// The result "fixed": a finding whose bug was fixed (contract "A finding that was fixed", properties 1-5, 7, 8).
import { test } from "node:test";
import * as fs from "node:fs";
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { validate } from "../../../skills/implicit-to-explicit/scripts/validate.ts";
import { renderReport, buildPage } from "../../../skills/implicit-to-explicit/scripts/build.ts";
import { drawLedger, drawCommit, ctxOf } from "./gen.ts";

type J = Record<string, any>;
type TC = Parameters<Parameters<typeof hegel.test>[0]>[0];
const show = (x: unknown) => JSON.stringify(x);
const keys = (xs: { rule: number; path: string }[]) => xs.map((x) => x.rule + " " + x.path).sort();
const TEMPLATE = fs.readFileSync(new URL("../../../skills/implicit-to-explicit/assets/viewer.html", import.meta.url), "utf8");

// a valid ledger whose first machine is modelled and holds the fixed lead L-fixed with the rule NoLost
function withFixed(tc: TC) {
  const g = drawLedger(tc, { minMachines: 1, modelled: true, fixed: true });
  const m = g.ledger.machines[0] as J;
  const i = m.leads.findIndex((l: J) => l.id === "L-fixed");
  if (i < 0) throw new Error("the generator gave no fixed lead");
  return { g, m, i, lead: m.leads[i] as J, at: "machines[0].leads[" + i + "]" };
}

test("fixed 1: a valid ledger with a fixed lead has no error, and the fixed lead adds no open item", () =>
  hegel.test((tc) => {
    const { g } = withFixed(tc);
    const f = validate(g.ledger, ctxOf(g));
    if (f.errors.length) throw new Error("false errors: " + show(f.errors));
    // every fixed lead of the ledger (others are drawn at random), with harmShown true or false
    const fixedAt: string[] = [];
    g.ledger.machines.forEach((m: J, k: number) => (m.leads ?? []).forEach((l: J, j: number) => l.result === "fixed" && fixedAt.push("machines[" + k + "].leads[" + j + "]")));
    const bad = f.open.filter((o) => fixedAt.some((p) => o.path === p || o.path.startsWith(p + ".")));
    if (bad.length) throw new Error("a fixed lead adds open work: " + show(bad));
  }));

test("fixed 2: fixedIn is present exactly on a fixed lead, as a commit hash of 7 to 40 lowercase hex digits", () =>
  hegel.test((tc) => {
    const { g, m, lead, at } = withFixed(tc);
    const which = tc.draw(gs.sampledFrom(["remove", "add", "form"]), "mutation");
    let want: string;
    if (which === "remove") {
      delete lead.fixedIn;
      want = "4 " + at + ".fixedIn";
    } else if (which === "add") {
      // L1 is cleared; also a lead with no result, or a finding or a question
      const other = m.leads[0];
      const result = tc.draw(gs.sampledFrom(["cleared", "none"]), "other result");
      if (result === "none") delete other.result;
      other.fixedIn = drawCommit(tc);
      want = "4 machines[0].leads[0].fixedIn";
    } else {
      const bad = tc.draw(gs.sampledFrom(["ABCDEF1", "abc123", "a".repeat(41), "abcdefg", " abc1234", "abc1234\n", "0x1234567", ""]), "bad commit");
      lead.fixedIn = bad;
      want = "1 " + at + ".fixedIn";
    }
    const got = keys(validate(g.ledger, ctxOf(g)).errors);
    if (show(got) !== show([want])) throw new Error(which + ": want " + want + " got " + show(got));
  }));

test("fixed 3: a fixed lead missing a finding's fields gets the error a finding gets", () =>
  hegel.test((tc) => {
    const { g, lead } = withFixed(tc);
    const mutation = tc.draw(gs.sampledFrom(["steps", "missing", "harm", "replay", "mark"]), "mutation");
    const mark = tc.draw(gs.sampledFrom(["read", "read (helper)", "checked", "checked under an assumption"]), "mark");
    const apply = (l: J) => {
      if (mutation === "mark") {
        l.mark = mark;
        if (mark === "checked under an assumption") l.assumes = "a step the code does not settle";
      } else delete l[mutation];
    };
    // the same lead as a finding is the reference
    const asFinding = structuredClone(g.ledger);
    const fl = asFinding.machines[0].leads.find((l: J) => l.id === "L-fixed");
    fl.result = "finding";
    delete fl.fixedIn;
    apply(fl);
    apply(lead);
    const want = keys(validate(asFinding, ctxOf(g)).errors);
    const got = keys(validate(g.ledger, ctxOf(g)).errors);
    if (!want.some((x) => x.startsWith("4 "))) throw new Error("the reference finding has no rule 4 error: " + show(want));
    if (show(got) !== show(want)) throw new Error(mutation + ": fixed " + show(got) + " finding " + show(want));
  }));

test("fixed 4: a finding run whose only replayed lead with its rule is fixed is a rule 5 error at the run", () =>
  hegel.test((tc) => {
    const g = drawLedger(tc, { minMachines: 1, modelled: true });
    const m = g.ledger.machines[0] as J;
    m.leads = m.leads.filter((l: J) => l.rule === undefined);
    const at = m.carriers[0].at[0];
    m.leads.push({ id: "L-only", kind: "events in another order", text: "found", result: "finding", mark: "replayed", replay: "tests/only.test.ts", rule: "NoLost",
      steps: [{ does: "a step", at }], missing: { does: "a check", at }, harm: "a loss", attempt: { outcome: "reproduced", test: "tests/only.test.ts", harmShown: true } });
    const cs = m.model.chartStates[0];
    m.model.runs.push({ config: "MC_finding.cfg", kind: "finding", rules: [{ rule: "NoLost", expect: "breaks" }],
      checked: { engine: "TLC2", states: 3, verdicts: [{ rule: "NoLost", verdict: "breaks" }], path: [{ step: null, label: cs.label, state: cs.state }], chart: null, chartNote: "no chart" } });
    const valid = validate(g.ledger, ctxOf(g)).errors;
    if (valid.length) throw new Error("the finding run is not valid before: " + show(valid));
    const lead = m.leads[m.leads.length - 1];
    lead.result = "fixed";
    lead.fixedIn = drawCommit(tc);
    const f = validate(g.ledger, ctxOf(g)).errors;
    const want = "5 machines[0].model.runs[" + (m.model.runs.length - 1) + "]";
    if (show(keys(f)) !== show([want])) throw new Error("want " + want + " got " + show(f));
    if (!f[0].message.includes("code")) throw new Error("the message does not say to make it a code run: " + f[0].message);
  }));

test("fixed 5: a fixed lead's rule needs a code run that expects it to hold", () =>
  hegel.test((tc) => {
    const { g, m, lead, at } = withFixed(tc);
    if (tc.draw(gs.booleans(), "drop from code run")) {
      const code = m.model.runs[0];
      code.rules = code.rules.filter((r: J) => r.rule !== "NoLost");
      code.checked.verdicts = code.checked.verdicts.filter((r: J) => r.rule !== "NoLost");
      // the finding lead L-found may also cite NoLost: it needs no code run
    } else lead.rule = "NeverDone"; // only the reaches run lists it, expecting it to break
    const got = keys(validate(g.ledger, ctxOf(g)).errors);
    if (show(got) !== show(["5 " + at + ".rule"])) throw new Error("got " + show(got));
  }));

test("fixed 7: the report names the result fixed on the lead's line and gives a Fixed in line with the commit", () =>
  hegel.test((tc) => {
    const { g, lead } = withFixed(tc);
    const lines = renderReport(g.ledger, "docs").split("\n");
    const i = lines.findIndex((l) => l.startsWith("- **L-fixed** ("));
    if (i < 0) throw new Error("no line for the fixed lead");
    // the generator draws either replayed mark (A2)
    if (!lines[i].startsWith("- **L-fixed** (events in another order, fixed, " + lead.mark + "): ")) throw new Error("lead line " + lines[i]);
    let j = i + 1;
    while (j < lines.length && lines[j].startsWith("  ")) {
      if (lines[j] === "  - Fixed in: `" + lead.fixedIn + "`") return;
      j++;
    }
    throw new Error("no Fixed in line under the lead: " + show(lines.slice(i, j)));
  }));

test("fixed 8: the page's data holds the fixed lead with its fixedIn unchanged", () =>
  hegel.test((tc) => {
    const { g, lead } = withFixed(tc);
    const html = buildPage(TEMPLATE, { ledger: g.ledger, maps: {}, charts: {} });
    const open = '<script id="ledger-data" type="application/json">';
    const start = html.indexOf(open) + open.length;
    const block = html.slice(start, html.indexOf("</script>", start));
    const got = JSON.parse(block).ledger.machines[0].leads.find((l: J) => l.id === "L-fixed");
    if (!got || got.result !== "fixed" || got.fixedIn !== lead.fixedIn) throw new Error("page lead " + show(got));
  }, { testCases: 40 }));
