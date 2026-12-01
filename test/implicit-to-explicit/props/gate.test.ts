// Sixth batch, P1 of the review: runs never leaves a ledger that check --done passes after a failed or
// partial run. For any output of the checker: either runs exits 0 and check reports nothing for that run,
// or check reports an error, or the open item "not checked" (rule 13), for that run, so check --done fails.
import { test } from "node:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { main, type Tools } from "../../../skills/implicit-to-explicit/scripts/ledger.ts";
import { drawLedger } from "./gen.ts";
import { realPele } from "./pele.ts";

type J = Record<string, any>;
const quiet = () => {
  const o: string[] = [];
  return { io: { out: (s: string) => void o.push(s), err: (s: string) => void o.push(s) }, o };
};

test("gate: after runs, check fails for every run that runs could not establish, and runs exit 0 leaves no error", () =>
  hegel.testAsync(async (tc) => {
    const g = drawLedger(tc, { minMachines: 1, modelled: true });
    const m = g.ledger.machines[0];
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ledger-gate-")));
    fs.mkdirSync(path.join(root, ".git"));
    for (const f of g.files) {
      fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
      fs.writeFileSync(path.join(root, f), "x\n");
    }
    const file = path.join(root, "docs", "state-machines.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(g.ledger, null, 2) + "\n");
    // the checker's output for each run, drawn
    const forms = new Map<string, string>();
    const tools: Tools = {
      statechart: async (_spec, config, _view, out) => {
        const run = m.model.runs.find((r: J) => r.config === path.basename(config));
        let form = tc.draw(gs.sampledFrom(["faithful", "faithful", "wrong verdict", "not checked", "stopped", "unknown label", "extra rule", "no path", "no report"]), "form " + run.config);
        // a path form only shows on a run where a rule breaks
        if ((form === "unknown label" || form === "no path") && !run.rules.some((r: J) => r.expect === "breaks")) form = "faithful";
        forms.set(run.config, form);
        if (form === "no report") return { status: 1, output: "TLC failed" };
        const labels = m.model.chartStates.map((c: J) => c.label);
        const o = ["# Spec", "", "TLC reached 9 states and 3 steps."];
        const holds: string[] = [];
        const not: string[] = [];
        for (const r of run.rules) {
          let v = r.expect;
          if (form === "wrong verdict" && r === run.rules[0]) v = v === "holds" ? "breaks" : "holds";
          if (form === "not checked" && r === run.rules[0]) v = "not checked";
          if (v === "breaks") {
            o.push("", "## " + r.rule + " breaks");
            if (form === "no path") o.push("TLC found a counterexample. It is in tlc-" + r.rule + ".out.");
            else {
              o.push("The shortest path has 1 steps:", "0. " + labels[0]);
              o.push("1. a step: " + (form === "unknown label" ? "a label nobody mapped" : labels[labels.length - 1]));
            }
          } else if (v === "holds") holds.push(r.rule);
          else not.push(r.rule);
        }
        if (form === "extra rule") holds.push("SomethingElse");
        if (holds.length) o.push("", "## Rules that hold", holds.join(", "));
        if (not.length) o.push("", "## Rules not checked", not.join(", "));
        if (form === "stopped") o.push("", "## TLC stopped", "TLC stopped with exit 12:");
        fs.writeFileSync(path.join(out, "report.md"), o.join("\n") + "\n");
        fs.writeFileSync(path.join(out, "tlc.out"), "TLC2 fake\n");
        return { status: 0, output: "" };
      },
      simulate: async () => Promise.reject(new Error("simulate is not used here")),
      renderMermaid: realPele,
    };
    const rq = quiet();
    const code = await main(["runs", file, "--machine", m.id], tools, rq.io);
    const c = quiet();
    await main(["check", file, "--json"], tools, c.io);
    const f = JSON.parse(c.o.join(""));
    // per run: a faithful output leaves nothing for check to report; any other output leaves an error or rule 13
    let allFaithful = true;
    m.model.runs.forEach((run: J, i: number) => {
      const p = "machines[0].model.runs[" + i + "]";
      const bad = [...f.errors, ...f.open.filter((x: J) => x.rule === 13)].filter((x: J) => x.path === p || x.path.startsWith(p + "."));
      const form = forms.get(run.config);
      if (form === "faithful" && bad.length) throw new Error(run.config + " faithful but check reports " + JSON.stringify(bad));
      if (form !== "faithful" && !bad.length) throw new Error(run.config + " " + form + ": runs exit " + code + " and check reports nothing for the run");
      if (form !== "faithful") allFaithful = false;
    });
    if ((code === 0) !== allFaithful) throw new Error("runs exit " + code + " with forms " + JSON.stringify([...forms]) + ": " + rq.o.join(""));
    fs.rmSync(root, { recursive: true });
  }, { testCases: 60 }));
