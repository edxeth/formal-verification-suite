// Properties of runs and changed through main(), with a fake /statechart that writes report.md and
// tlc.out in the forms of statechart/scripts/backends/report.ts (pinned by test/e2e/parser.test.ts).
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { main, type Tools } from "../../../skills/implicit-to-explicit/scripts/ledger.ts";
import { drawLedger } from "./gen.ts";
import { realPele } from "./pele.ts";

type J = Record<string, any>;
const show = (x: unknown) => JSON.stringify(x);
const CASES = { testCases: 25 };
const LINES = (w: string) => Array.from({ length: 60 }, (_, i) => w + " " + (i + 1) + "\n").join("");
type Truth = { verdict: (rule: string, expect: string) => string; deadlock: string; engine: string; stopped: boolean; chart: boolean };

function repo(ledger: J, files: Set<string>): { root: string; file: string } {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ledger-runs-")));
  fs.mkdirSync(path.join(root, ".git"));
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), "x\n");
  }
  const file = path.join(root, "docs", "state-machines.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(ledger, null, 2) + "\n");
  return { root, file };
}

function fake(ledger: J, root: string, t: Truth, failChart = false): Tools {
  return {
    statechart: async (spec, config, _view, out) => {
      // property 40: the scratch folder lies outside the repository
      if (out.startsWith(root)) throw new Error("scratch folder inside the repository: " + out);
      const m = ledger.machines.find((x: J) => x.model && spec.endsWith(path.sep + path.join(...x.model.spec.split("/"))));
      const run = m.model.runs.find((r: J) => r.config === path.basename(config));
      const label = m.model.chartStates[0].label;
      const o = ["# Spec", "", "TLC reached 1,234 states and 3 steps."];
      const holds: string[] = [];
      const not: string[] = [];
      const verdicts = run.rules.map((r: J) => ({ name: r.rule, v: r.rule === "NoDeadlock" ? t.deadlock : t.verdict(r.rule, r.expect) }));
      verdicts.push({ name: "NoDeadlock", v: t.deadlock });
      const seen = new Set<string>();
      for (const { name, v } of verdicts) {
        if (seen.has(name)) continue;
        seen.add(name);
        if (v === "breaks") o.push("", "## " + name + " breaks", "The shortest path has 0 steps:", "0. " + label);
        else if (v === "holds") holds.push(name);
        else not.push(name);
      }
      if (holds.length) o.push("", "## Rules that hold", holds.join(", "));
      if (not.length) o.push("", "## Rules not checked", not.join(", "));
      if (t.stopped) o.push("", "## TLC stopped", "TLC stopped with exit 12:");
      fs.writeFileSync(path.join(out, "report.md"), o.join("\n") + "\n");
      fs.writeFileSync(path.join(out, "tlc.out"), t.engine + "\nmore\n");
      if (t.chart) fs.writeFileSync(path.join(out, "chart.mmd"), "stateDiagram-v2\n  s0: chart\n");
      return { status: 0, output: "" };
    },
    simulate: async () => Promise.reject(new Error("simulate is not used here")),
    renderMermaid: failChart ? async () => Promise.reject(new Error("PeleError: cannot draw")) : realPele,
  };
}
const quiet = () => {
  const o: string[] = [];
  return { io: { out: (s: string) => void o.push(s), err: (s: string) => void o.push(s) }, o };
};
const drawTruth = (tc: Parameters<Parameters<typeof hegel.testAsync>[0]>[0], faithful: boolean): Truth => {
  // one verdict per rule name, drawn once, so that the fake and the oracle agree
  const fixed = new Map<string, string>();
  const verdict = (r: string, e: string) => {
    if (faithful) return e;
    if (!fixed.has(r)) fixed.set(r, tc.draw(gs.sampledFrom([e, e, "holds", "breaks", "not checked"]), "verdict " + r));
    return fixed.get(r) as string;
  };
  return {
  verdict,
  deadlock: tc.draw(gs.sampledFrom(["holds", "breaks"]), "deadlock"),
  engine: tc.draw(gs.sampledFrom(["TLC2 Version 2.19 of 08 August 2024 (everystate 0.4.3)", "  padded engine line  ", "TLC2 Version 2.19 (rev: 5a47802)"]), "engine"),
  // a TLC stop also comes with verdicts that all match, so that only the stop can fail the run
  stopped: tc.draw(gs.booleans(), "stopped"),
  chart: tc.draw(gs.booleans(), "chart"),
  };
};

test("35, 36, 37 and the third batch: runs reads verdicts exactly, ignores an unlisted deadlock, keeps the engine line, writes a path only on a break", () =>
  hegel.testAsync(async (tc) => {
    const g = drawLedger(tc, { minMachines: 1, modelled: true });
    // runs list the deadlock rule only sometimes
    const m = g.ledger.machines[0];
    if (tc.draw(gs.booleans(), "unlist deadlock")) {
      for (const run of m.model.runs) run.rules = run.rules.filter((r: J) => r.rule !== "NoDeadlock");
      m.model.runs = m.model.runs.filter((run: J) => run.rules.length > 0);
    }
    for (const run of m.model.runs) delete run.checked;
    const faithful = tc.draw(gs.booleans(), "faithful");
    const t = drawTruth(tc, faithful);
    const { root, file } = repo(g.ledger, g.files);
    const q = quiet();
    const code = await main(["runs", file, "--machine", m.id], fake(g.ledger, root, t), q.io);
    const after = JSON.parse(fs.readFileSync(file, "utf8")).machines[0];
    let wantFail = t.stopped;
    after.model.runs.forEach((run: J, i: number) => {
      const c = run.checked;
      if (!c) throw new Error("no checked: " + q.o.join(""));
      if (c.engine !== t.engine) throw new Error("engine " + show(c.engine));
      if (c.states !== 1234) throw new Error("states " + c.states);
      const expected = g.ledger.machines[0].model.runs[i].rules.map((r: J) => ({ rule: r.rule, verdict: r.rule === "NoDeadlock" ? t.deadlock : t.verdict(r.rule, r.expect) }));
      if (show(c.verdicts) !== show(expected)) throw new Error("verdicts " + show(c.verdicts) + " want " + show(expected));
      for (const r of run.rules) if (expected.find((x: J) => x.rule === r.rule).verdict !== r.expect) wantFail = true;
      const breaks = c.verdicts.some((v: J) => v.verdict === "breaks");
      // bird trial problem 11: a run that passes still prints its verdicts, one line per run
      const line = 'runs: machine "' + m.id + '", config "' + run.config + '": ' + c.verdicts.map((v: J) => v.rule + " " + v.verdict).join(", ") + ", 1234 states\n";
      if (!q.o.includes(line)) throw new Error("no line " + show(line) + " in " + show(q.o));
      if (("path" in c) !== breaks) throw new Error("path present " + ("path" in c) + " with breaks " + breaks);
    });
    if ((code === 1) !== wantFail) throw new Error("exit " + code + " want fail " + wantFail + ": " + q.o.join(""));
    if (wantFail && !t.stopped) {
      const msg = q.o.join("");
      if (!msg.includes('"' + m.id + '"') || !/config "MC_[a-z_0-9]+\.cfg", rule "[A-Za-z]+"/.test(msg)) throw new Error("message " + msg);
    }
    fs.rmSync(root, { recursive: true });
  }, CASES));

test("a renderer that fails in runs keeps every checked value, writes the ledger, and exits 1", () =>
  hegel.testAsync(async (tc) => {
    const g = drawLedger(tc, { minMachines: 1, modelled: true });
    for (const run of g.ledger.machines[0].model.runs) delete run.checked;
    const { root, file } = repo(g.ledger, g.files);
    const t: Truth = { verdict: (_r, e) => e, deadlock: "holds", engine: "E", stopped: false, chart: true };
    const q = quiet();
    const code = await main(["runs", file], fake(g.ledger, root, t, true), q.io);
    if (code !== 1 || !q.o.join("").includes("PeleError")) throw new Error("exit " + code);
    const after = JSON.parse(fs.readFileSync(file, "utf8")).machines[0];
    for (const run of after.model.runs) {
      if (!run.checked || run.checked.chart !== null || !run.checked.chartNote) throw new Error("checked " + show(run.checked));
      if (!fs.existsSync(path.join(root, "docs/state-machines", after.id, "charts", run.config.replace(/\.cfg$/, ".mmd")))) throw new Error("Mermaid text not kept");
    }
    fs.rmSync(root, { recursive: true });
  }, CASES));

test("changed lists exactly the machines that cite a file changed since the ledger's commit", () =>
  hegel.testAsync(async (tc) => {
    const g = drawLedger(tc, { minMachines: 1 });
    // a finding whose steps and missing step cite files that nothing else cites
    const fm = g.ledger.machines.find((m: J) => Array.isArray(m.leads));
    if (fm) {
      g.ledger.coverage.push({ area: "steps", inScope: true, files: 2, read: "in full", by: "agent", machines: [] });
      fm.leads.push({ id: "L7", kind: "a stuck state", text: "t", result: "finding", mark: "replayed", replay: "t.ts", steps: [{ does: "d", at: "steps/step.ts:1" }], missing: { does: "d", at: "steps/missing.ts:2" }, harm: "h", attempt: { outcome: "reproduced", test: "t.ts", harmShown: true } });
    }
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ledger-changed-")));
    const git = (...a: string[]) => execFileSync("git", a, { cwd: root, encoding: "utf8" });
    git("init", "-q");
    const cited = new Map<string, Set<string>>(); // file -> machine ids
    for (const m of g.ledger.machines)
      JSON.stringify(m, (k, v) => {
        const add = (at: string) => {
          const f = at.replace(/:[0-9]+(-[0-9]+)?$/, "");
          if (!cited.has(f)) cited.set(f, new Set());
          (cited.get(f) as Set<string>).add(m.id);
        };
        if ((k === "at" || k === "clearedBy") && Array.isArray(v)) v.forEach(add);
        else if (k === "at" && typeof v === "string") add(v);
        return v;
      });
    const files = [...cited.keys(), ...g.files, "other/untouched.ts"];
    for (const f of files) {
      fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
      fs.writeFileSync(path.join(root, f), LINES("one"));
    }
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base");
    g.ledger.commit = git("rev-parse", "HEAD").trim();
    const file = path.join(root, "docs", "state-machines.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(g.ledger, null, 2) + "\n");
    const touched = files.filter(() => tc.draw(gs.booleans(), "touch"));
    // a touched file has every line changed, so each of its citations lies in the changed hunk
    for (const f of touched) fs.writeFileSync(path.join(root, f), LINES("two"));
    const q = quiet();
    const code = await main(["changed", file], {} as Tools, q.io);
    // new contract (fourth batch): "<id>: cited lines changed: <citations>", sorted and without repeats
    const citesOf = (m: J) => {
      const out: string[] = [];
      JSON.stringify(m, (k, v) => {
        if ((k === "at" || k === "clearedBy") && Array.isArray(v)) out.push(...v);
        else if (k === "at" && typeof v === "string") out.push(v);
        return v;
      });
      return out;
    };
    const wantLines = g.ledger.machines.flatMap((m: J) => {
      const hit = [...new Set(citesOf(m).filter((at) => touched.includes(at.replace(/:[0-9]+(-[0-9]+)?$/, ""))))].sort();
      return hit.length ? [m.id + ": cited lines changed: " + hit.join(", ")] : [];
    });
    const got = q.o.join("").split("\n").filter((x) => x !== "");
    if (show(got) !== show(wantLines)) throw new Error("got " + show(got) + " want " + show(wantLines));
    if (code !== (wantLines.length ? 3 : 0)) throw new Error("exit " + code);
    fs.rmSync(root, { recursive: true });
  }, { testCases: 15 }));
