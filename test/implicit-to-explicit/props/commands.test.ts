// Properties of the commands through main(), with fake outside tools (decision G1):
// 7, 8, 9, 33, 34, 36, 38, 39, 40, 46, 49, 51, 53, 54.
import { test } from "node:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as hegel from "@hegeldev/hegel";
import type { TestCase } from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { main, type Tools } from "../../../skills/implicit-to-explicit/scripts/ledger.ts";
import { drawLedger } from "./gen.ts";
import { mermaidText } from "../../../skills/implicit-to-explicit/scripts/build.ts";
import { realPele } from "./pele.ts";

type J = Record<string, any>;
const show = (x: unknown) => JSON.stringify(x);
const CASES = { testCases: 25 };

function repo(g: { ledger: J; files: Set<string> }): { root: string; file: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-prop-"));
  fs.mkdirSync(path.join(root, ".git"));
  for (const f of g.files) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), "x\n");
  }
  const file = path.join(root, "docs", "state-machines.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(g.ledger, null, 2) + "\n");
  return { root, file };
}

function snapshot(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.set(path.relative(root, p), fs.readFileSync(p, "latin1"));
    }
  };
  walk(root);
  return out;
}
const same = (a: Map<string, string>, b: Map<string, string>) => show([...a].sort()) === show([...b].sort());

// Fake /statechart: every rule gets the verdict 'truth' chooses; a breaking rule gets a one-step path.
function fakeTools(tc: TestCase | null, ledger: J, opts: { mismatch?: boolean; chart?: boolean } = {}): Tools {
  return {
    statechart: async (spec, config, _view, out) => {
      const mm = ledger.machines.find((m: J) => m.model && spec.endsWith(path.sep + path.join(...m.model.spec.split("/"))));
      const run = mm.model.runs.find((r: J) => r.config === path.basename(config));
      const label = mm.model.chartStates[0]?.label;
      const lines = ["# Spec", "", "TLC reached 7 states and 3 steps."];
      const holds: string[] = [];
      for (const r of run.rules) {
        const v = opts.mismatch ? (r.expect === "holds" ? "breaks" : "holds") : r.expect;
        if (v === "breaks") lines.push("", "## " + r.rule + " breaks", "The shortest path has 0 steps:", "0. " + label);
        else holds.push(r.rule);
      }
      if (holds.length) lines.push("", "## Rules that hold", holds.join(", "));
      fs.writeFileSync(path.join(out, "report.md"), lines.join("\n") + "\n");
      fs.writeFileSync(path.join(out, "tlc.out"), "TLC2 fake (everystate 0.4.3)\n");
      if (opts.chart ?? (tc ? tc.draw(gs.booleans(), "chart") : true)) fs.writeFileSync(path.join(out, "chart.mmd"), "stateDiagram-v2\n  s0: " + mermaidText(label) + "\n");
      return { status: 0, output: "" };
    },
    simulate: async () => Promise.reject(new Error("simulate is not used here")),
    renderMermaid: realPele,
  };
}
const quiet = () => {
  const o: string[] = [];
  return { io: { out: (s: string) => void o.push(s), err: (s: string) => void o.push(s) }, o };
};

test("7, 8 and 9 check: exit-code law, text and --json agree, and check writes nothing", () =>
  hegel.testAsync(async (tc) => {
    const g = drawLedger(tc, { minMachines: 1 });
    if (tc.draw(gs.booleans(), "error")) g.ledger.machines[0].treatment = "not modelled";
    const { root, file } = repo(g);
    const before = snapshot(root);
    const done = tc.draw(gs.booleans(), "done");
    const a = quiet();
    const b = quiet();
    const code = await main(["check", file, ...(done ? ["--done"] : [])], fakeTools(tc, g.ledger), a.io);
    const codeJson = await main(["check", file, "--json", ...(done ? ["--done"] : [])], fakeTools(tc, g.ledger), b.io);
    const f = JSON.parse(b.o.join(""));
    const want = f.errors.length ? 1 : done && f.open.length ? 2 : 0;
    if (code !== want || codeJson !== want) throw new Error("exit " + code + "/" + codeJson + " want " + want);
    const text = a.o.join("");
    for (const x of [...f.errors, ...f.open]) if (!text.includes("(rule " + x.rule + ") " + x.message)) throw new Error("text lacks " + x.message);
    if (!same(before, snapshot(root))) throw new Error("check wrote a file");
    fs.rmSync(root, { recursive: true });
  }, CASES));

test("33, 38, 51, 53 and 54 all = the sequence, idempotent, writes only its own files, keeps hand-written fields", () =>
  hegel.testAsync(async (tc) => {
    const g = drawLedger(tc, { minMachines: 1, modelled: true });
    const A = repo(g);
    const B = repo(g);
    const t = fakeTools(null, g.ledger, { chart: true });
    const q = quiet();
    const c1 = await main(["all", A.file], t, q.io);
    if (c1 !== 0) throw new Error("all exit " + c1 + ": " + q.o.join(""));
    // bird trial problem 14: all exits 0 with open work, and says how much is open
    const cq = quiet();
    await main(["check", A.file, "--json"], t, cq.io);
    const open = JSON.parse(cq.o.join("")).open.length;
    const tail = open ? "all: wrote the report and the page; " + open + " items are still open: ledger check " + A.file + " --done lists them\n" : "all: wrote the report and the page; nothing is open\n";
    if (q.o[q.o.length - 1] !== tail) throw new Error("all's last line " + show(q.o[q.o.length - 1]) + ", want " + show(tail));
    for (const step of ["check", "pictures", "runs", "report", "page"]) {
      const c = await main([step, B.file], t, quiet().io);
      if (c !== 0) throw new Error(step + " exit " + c);
    }
    const sa = snapshot(A.root);
    const sb = snapshot(B.root);
    const rel = (s: Map<string, string>, root: string) => new Map([...s].map(([k, v]) => [k, v.split(root).join("ROOT")]));
    if (!same(rel(sa, A.root), rel(sb, B.root))) throw new Error("all differs from the sequence");
    for (const k of sa.keys())
      if (!(k.startsWith("docs/state-machines/") || k === "docs/state-machines.md" || k === "docs/state-machines.json" || g.files.has(k) || k === ".git")) throw new Error("wrote " + k);
    for (const v of sa.values()) if (v.includes(A.root) || v.includes(os.tmpdir())) throw new Error("absolute path leaked");
    const after = JSON.parse(Buffer.from(sa.get("docs/state-machines.json") as string, "latin1").toString("utf8"));
    // the (tool) fields: picture, and run.checked (verify.checked is hand-written)
    const strip = (l: J) => JSON.parse(JSON.stringify(l, (k, v) => (k === "picture" || (k === "checked" && v && "verdicts" in v) ? undefined : v)));
    if (show(strip(g.ledger)) !== show(strip(after))) throw new Error("hand-written fields changed:\n" + show(strip(g.ledger)) + "\n" + show(strip(after)));
    for (const m of after.machines) if ((m.picture !== undefined) !== (m.cells?.length > 0)) throw new Error("picture field on " + m.id);
    const again = await main(["all", A.file], t, quiet().io);
    if (again !== 0 || !same(sa, snapshot(A.root))) throw new Error("all is not idempotent");
    fs.rmSync(A.root, { recursive: true });
    fs.rmSync(B.root, { recursive: true });
  }, CASES));

test("36 runs: a verdict that differs from expect exits 1 naming machine, config and rule, and keeps checked", () =>
  hegel.testAsync(async (tc) => {
    const g = drawLedger(tc, { minMachines: 1, modelled: true });
    const { root, file } = repo(g);
    const q = quiet();
    const code = await main(["runs", file], fakeTools(tc, g.ledger, { mismatch: true }), q.io);
    const m = g.ledger.machines.find((m: J) => m.model);
    const msg = q.o.join("");
    if (code !== 1) throw new Error("exit " + code);
    if (!msg.includes('"' + m.id + '"') || !msg.includes('"MC_code.cfg"') || !msg.includes('"' + m.model.rules[0].id + '"')) throw new Error("message: " + msg);
    const after = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!after.machines.find((x: J) => x.id === m.id).model.runs[0].checked) throw new Error("checked not written (G14)");
    fs.rmSync(root, { recursive: true });
  }, CASES));

test("34, 46 and 49 a check error stops pictures, report and page with no write; page needs every named file", () =>
  hegel.testAsync(async (tc) => {
    const g = drawLedger(tc, { minMachines: 1, modelled: true });
    const { root, file } = repo(g);
    await main(["all", file], fakeTools(null, g.ledger, { chart: true }), quiet().io);
    const good = snapshot(root);
    const svgs = [...good.keys()].filter((k) => k.endsWith(".svg"));
    tc.assume(svgs.length > 0);
    const gone = tc.draw(gs.sampledFrom(svgs), "delete");
    fs.rmSync(path.join(root, gone));
    const q = quiet();
    if ((await main(["page", file], fakeTools(null, g.ledger), q.io)) !== 1 || !q.o.join("").includes(gone.split(path.sep).join("/"))) throw new Error("page did not name " + gone);
    const broken = JSON.parse(fs.readFileSync(file, "utf8"));
    broken.machines[0].treatment = "not modelled";
    fs.writeFileSync(file, JSON.stringify(broken, null, 2) + "\n");
    const before = snapshot(root);
    for (const c of ["pictures", "runs", "report", "page", "all"]) {
      if ((await main([c, file], fakeTools(null, g.ledger), quiet().io)) !== 1) throw new Error(c + " accepted an invalid ledger");
      if (!same(before, snapshot(root))) throw new Error(c + " wrote on an invalid ledger");
    }
    fs.rmSync(root, { recursive: true });
  }, CASES));

test("39 runs: chart files follow the chart; no chart leaves no stale file", () =>
  hegel.testAsync(async (tc) => {
    const g = drawLedger(tc, { minMachines: 1, modelled: true });
    const { root, file } = repo(g);
    await main(["runs", file], fakeTools(null, g.ledger, { chart: true }), quiet().io);
    const m = JSON.parse(fs.readFileSync(file, "utf8")).machines.find((m: J) => m.model);
    const chart = m.model.runs[0].checked.chart;
    if (chart !== "docs/state-machines/" + m.id + "/charts/MC_code.svg" || !fs.existsSync(path.join(root, chart))) throw new Error("chart " + chart);
    await main(["runs", file], fakeTools(null, g.ledger, { chart: false }), quiet().io);
    const m2 = JSON.parse(fs.readFileSync(file, "utf8")).machines.find((x: J) => x.id === m.id);
    if (m2.model.runs[0].checked.chart !== null || !m2.model.runs[0].checked.chartNote) throw new Error("chart not null");
    const dir = path.join(root, "docs/state-machines", m.id, "charts");
    if (fs.existsSync(dir) && fs.readdirSync(dir).length) throw new Error("stale charts: " + fs.readdirSync(dir));
    fs.rmSync(root, { recursive: true });
  }, CASES));

test("38 runs --machine X: other machines keep their checked; an unknown X exits 1", async () => {
  await hegel.testAsync(async (tc) => {
    const g = drawLedger(tc, { minMachines: 2, modelled: true });
    const { root, file } = repo(g);
    const before = JSON.parse(fs.readFileSync(file, "utf8"));
    const m = before.machines[0];
    await main(["runs", file, "--machine", m.id], fakeTools(null, g.ledger, { chart: false }), quiet().io);
    const after = JSON.parse(fs.readFileSync(file, "utf8"));
    for (let i = 1; i < after.machines.length; i++) if (show(after.machines[i]) !== show(before.machines[i])) throw new Error("machine " + i + " changed");
    const q = quiet();
    if ((await main(["runs", file, "--machine", "nope"], fakeTools(null, g.ledger), q.io)) !== 1 || !q.o.join("").includes('"nope"')) throw new Error("unknown machine");
    fs.rmSync(root, { recursive: true });
  }, CASES);
});

test("54 the ledger is not rewritten when nothing changed, also when it was formatted another way", () =>
  hegel.testAsync(async (tc) => {
    const g = drawLedger(tc, { minMachines: 1, modelled: true });
    const { root, file } = repo(g);
    const t = fakeTools(null, g.ledger, { chart: true });
    if ((await main(["all", file], t, quiet().io)) !== 0) throw new Error("all failed");
    // another formatter's layout: four spaces, short arrays on one line
    const other = JSON.stringify(JSON.parse(fs.readFileSync(file, "utf8")), null, 4).replace(/\[\s+("[^"\n]*")\s+\]/g, "[$1]") + "\n";
    fs.writeFileSync(file, other);
    for (const cmd of ["check", "pictures", "report", "page"]) {
      if ((await main([cmd, file], t, quiet().io)) !== 0) throw new Error(cmd + " failed");
      if (fs.readFileSync(file, "utf8") !== other) throw new Error(cmd + " rewrote a ledger whose tool fields did not change");
    }
    fs.rmSync(root, { recursive: true });
  }, CASES));

test("45 every relative link in the report resolves, from the report's folder, to a file the tool wrote", () =>
  hegel.testAsync(async (tc) => {
    const g = drawLedger(tc, { minMachines: 1, modelled: true });
    const { root, file } = repo(g);
    if ((await main(["all", file], fakeTools(null, g.ledger, { chart: true }), quiet().io)) !== 0) throw new Error("all failed");
    const md = fs.readFileSync(path.join(path.dirname(file), "state-machines.md"), "utf8");
    const links = [...md.matchAll(/\]\(<([^>]+)>\)/g)].map((x) => x[1]);
    if (!links.some((x) => x.endsWith(".svg"))) throw new Error("no chart link in the report");
    for (const x of links) {
      const target = path.resolve(path.dirname(file), ...decodeURIComponent(x).split("/"));
      if (!target.startsWith(root) || !fs.existsSync(target)) throw new Error("dead link " + x);
    }
    fs.rmSync(root, { recursive: true });
  }, CASES));

test("pictures removes the picture field and files of a machine that no longer has cells", () =>
  hegel.testAsync(async (tc) => {
    const g = drawLedger(tc, { minMachines: 1, modelled: true });
    const { root, file } = repo(g);
    const t = fakeTools(null, g.ledger, { chart: true });
    if ((await main(["pictures", file], t, quiet().io)) !== 0) throw new Error("pictures failed");
    const l = JSON.parse(fs.readFileSync(file, "utf8"));
    const m = l.machines[0];
    const files = [".mmd", ".svg", ".tall.svg", ".map.json"].map((x) => path.join(root, "docs/state-machines", m.id, m.id + x));
    if (!m.picture || !files.every((f) => fs.existsSync(f))) throw new Error("no picture to start from");
    m.cells = [];
    fs.writeFileSync(file, JSON.stringify(l, null, 2) + "\n");
    await main(["pictures", file], t, quiet().io);
    const after = JSON.parse(fs.readFileSync(file, "utf8")).machines[0];
    if ("picture" in after || files.some((f) => fs.existsSync(f))) throw new Error("stale picture kept");
    fs.rmSync(root, { recursive: true });
  }, { testCases: 10 }));

test("page draws each machine with cells that has no picture first, as pictures does: the page has its wide and tall drawing", () =>
  hegel.testAsync(async (tc) => {
    // a long run never ran pictures (only all does); page once skipped such a machine and exited 0 with "maps": {}
    const g = drawLedger(tc, { minMachines: 1, modelled: true });
    // no tool output yet: no picture, and no checked run whose chart file page would need
    for (const m of g.ledger.machines) {
      delete m.picture;
      for (const r of m.model?.runs ?? []) delete r.checked;
    }
    const { root, file } = repo(g);
    const q = quiet();
    const code = await main(["page", file], fakeTools(null, g.ledger), q.io);
    if (code !== 0) throw new Error("page exit " + code + ": " + q.o.join(""));
    const html = fs.readFileSync(path.join(root, "docs", "state-machines", "index.html"), "utf8");
    const data = JSON.parse(html.split('<script id="ledger-data" type="application/json">')[1].split("</script>")[0]);
    const after = JSON.parse(fs.readFileSync(file, "utf8"));
    const drawn = g.ledger.machines.filter((m: J) => m.cells?.length > 0);
    tc.assume(drawn.length > 0);
    for (const m of drawn) {
      const map = data.maps[m.id];
      if (!map || !String(map.wide?.svg).includes("<svg") || !String(map.tall?.svg).includes("<svg")) throw new Error("no wide and tall drawing of " + m.id + " in the page");
      if (after.machines.find((x: J) => x.id === m.id).picture !== "docs/state-machines/" + m.id + "/" + m.id + ".svg") throw new Error("picture of " + m.id + " not set");
    }
    for (const m of g.ledger.machines) if (!(m.cells?.length > 0) && data.maps[m.id] !== undefined) throw new Error("a machine without cells got a drawing: " + m.id);
    fs.rmSync(root, { recursive: true });
  }, CASES));

