// Seventh batch: try. Random runs through a fake checker's simulation mode; nothing is written.
import { test } from "node:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { main, type Tools } from "../../../skills/implicit-to-explicit/scripts/ledger.ts";
import { drawLedger } from "./gen.ts";

type J = Record<string, any>;
const quiet = () => {
  const o: string[] = [];
  return { io: { out: (s: string) => void o.push(s), err: (s: string) => void o.push(s) }, o };
};

test("try: the ledger is byte-identical afterwards; a break prints its rule and path, else 'no break in N runs'", () =>
  hegel.testAsync(async (tc) => {
    const g = drawLedger(tc, { minMachines: 1, modelled: true });
    const m = g.ledger.machines[0];
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ledger-try-")));
    fs.mkdirSync(path.join(root, ".git"));
    for (const f of g.files) {
      fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
      // the view: the state's value as the label
      fs.writeFileSync(path.join(root, f), f.endsWith(".mjs") ? "export const state = (v) => 'at ' + v.state;\nexport const step = (a) => 'do ' + a;\n" : "x\n");
    }
    const file = path.join(root, "docs", "state-machines.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // another layout than the canonical one, so that a rewrite would show
    fs.writeFileSync(file, JSON.stringify(g.ledger, null, 3) + "\n");
    const before = fs.readFileSync(file);
    const runs = tc.draw(gs.integers({ minValue: 1, maxValue: 5000 }), "runs");
    const seed = tc.draw(gs.integers({ minValue: 0, maxValue: 99 }), "seed");
    const outcome = new Map<string, J>();
    const tools: Tools = {
      statechart: async () => Promise.reject(new Error("not used")),
      renderMermaid: async () => Promise.reject(new Error("not used")),
      simulate: async (_spec, config, o) => {
        if (o.runs !== runs || o.seed !== seed) throw new Error("runs or seed not passed: " + JSON.stringify(o));
        const run = m.model.runs.find((r: J) => r.config === path.basename(config));
        const breaks = tc.draw(gs.booleans(), "breaks " + run.config);
        const n = tc.draw(gs.integers({ minValue: 1, maxValue: 4 }), "steps");
        const res: J = breaks
          ? { status: "invariant", name: run.rules[0].rule, trace: [{ action: null, state: { state: '"s0"' } }, ...Array.from({ length: n }, (_, i) => ({ action: "Ev_" + i, state: { state: '"s' + (i + 1) + '"' } }))] }
          : { status: "ok", mode: "simulate", traces: runs };
        outcome.set(run.config, res);
        return { status: breaks ? 12 : 0, output: JSON.stringify(res) + "\n" };
      },
    };
    const q = quiet();
    const code = await main(["try", file, "--machine", m.id, "--runs", String(runs), "--seed", String(seed)], tools, q.io);
    const out = q.o.join("");
    if (code !== 0) throw new Error("exit " + code + ": " + out);
    if (Buffer.compare(before, fs.readFileSync(file)) !== 0) throw new Error("try changed the ledger");
    for (const run of m.model.runs) {
      const res = outcome.get(run.config) as J;
      const head = m.id + "/" + run.config + ": ";
      if (res.status === "ok") {
        if (!out.includes(head + "no break in " + runs + " runs\n")) throw new Error("no 'no break' line for " + run.config + ":\n" + out);
      } else {
        const at = out.indexOf(head + res.name + " breaks after " + (res.trace.length - 1) + " steps");
        if (at < 0) throw new Error("no break line for " + run.config + ":\n" + out);
        const lines = out.slice(at).split("\n").slice(1, res.trace.length + 1);
        const want = res.trace.map((s: J, i: number) => "  " + i + ". " + (s.action ? "do " + s.action + ": " : "") + "at " + JSON.parse(s.state.state));
        if (JSON.stringify(lines) !== JSON.stringify(want)) throw new Error("path " + JSON.stringify(lines) + " want " + JSON.stringify(want));
      }
    }
    fs.rmSync(root, { recursive: true });
  }, { testCases: 30 }));

// Fork: upstream's ninth batch tested the choice between the everystate on PATH and npx; this fork has neither.
// test/implicit-to-explicit/props/fork.test.ts tests that try runs the everystate that everystate-java picks.

test("try says why when it cannot load the view, before it prints raw values", () =>
  hegel.testAsync(async (tc) => {
    const g = drawLedger(tc, { minMachines: 1, modelled: true });
    const m = g.ledger.machines[0];
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ledger-try-view-")));
    fs.mkdirSync(path.join(root, ".git"));
    for (const f of g.files) {
      fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
      fs.writeFileSync(path.join(root, f), f.endsWith(".mjs") ? "export const state = (v) => (;\n" : "x\n");
    }
    const file = path.join(root, "docs", "state-machines.json");
    fs.writeFileSync(file, JSON.stringify(g.ledger, null, 2) + "\n");
    const tools: Tools = {
      statechart: async () => Promise.reject(new Error("not used")),
      renderMermaid: async () => Promise.reject(new Error("not used")),
      simulate: async (_s, config) => {
        const run = m.model.runs.find((r: J) => r.config === path.basename(config));
        return { status: 12, output: JSON.stringify({ status: "invariant", name: run.rules[0].rule, trace: [{ action: null, state: { state: '"s0"' } }] }) + "\n" };
      },
    };
    const q = quiet();
    await main(["try", file, "--machine", m.id], tools, q.io);
    const out = q.o.join("");
    const why = out.indexOf("try: cannot load the view " + m.model.view);
    if (why < 0 || why > out.indexOf("  0. ")) throw new Error(out);
    fs.rmSync(root, { recursive: true });
  }, { testCases: 5 }));
