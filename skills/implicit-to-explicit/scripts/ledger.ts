// ledger: check a ledger of implicit-to-explicit and generate its pictures, runs, report and page.
// Usage: ledger <check|pictures|runs|report|page|all> FILE [--json] [--done] [--machine ID]
import { execFile, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildPage, machineMap, machineMermaid, parseStatechart, plainLegend, renderReport, splitStep, type PeleGraph } from "./build.ts";
import { PELE_OPTIONS, PELE_VERSION, withColors } from "./render.ts";
import { applyAnswer, changesSince, classify, outline, outlineFastCheck, type Runner } from "./agent.ts";
import { merge, moduleName, scaffold } from "./scaffold.ts";
import { mergeLedgers, partOf } from "./merge.ts";
import { replaySnapshot, sourceSnapshot } from "./source.ts";
import { conformCmd } from "./conform.ts";
import { next, nextText } from "./next.ts";
import { part, partText, rowText, rows } from "./read.ts";
import { areaOf, generatedBase, validate, validPath, type Findings } from "./validate.ts";

type J = Record<string, any>;
export type Tools = {
  // runs /statechart on a spec; writes report.md, tlc.out and maybe chart.mmd into out
  statechart: (spec: string, config: string, view: string, out: string) => Promise<{ status: number; output: string }>;
  // runs the checker's simulation mode on a config; returns its JSON result line (everystate -json)
  simulate: (spec: string, config: string, opts: { runs: number; seed: number; deadlock: boolean }) => Promise<{ status: number; output: string; via?: string }>;
  // the files under an area at a commit (git ls-tree); absent in tests of the pure core
  listFiles?: (root: string, commit: string, area: string) => string[];
  sourceSnapshot?: typeof sourceSnapshot;
  // renders Mermaid text with Pele: the SVG text and the graph Pele drew (node ids, edge ids)
  renderMermaid: (mermaid: string) => Promise<{ svg: string; graph: PeleGraph }>;
};
export type Io = { out: (s: string) => void; err: (s: string) => void };

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const TEMPLATE = path.join(HERE, "..", "assets", "viewer.html");

export function sh(cmd: string, args: string[], opts: { cwd?: string } = {}): Promise<{ status: number; output: string }> {
  return new Promise((resolve) => {
    execFile(cmd, args, { cwd: opts.cwd, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      const status = error ? (typeof (error as J).code === "number" ? (error as J).code : 1) : 0;
      resolve({ status, output: String(stdout) + String(stderr) });
    });
  });
}

const DEADLOCK = "NoDeadlock";
const SIBLING = path.join(HERE, "..", "..", "statechart");

// The checker that statechart runs. statechart (this setup's fork) runs $JAVA with TLA2TOOLS as its jar, and refuses
// without them or with a relative JAVA; try follows the same rule. In this setup JAVA is everystate-java, the
// stand-in for Java, and `$JAVA --which FOLDER` names the binary it runs for a spec in FOLDER (the repository's pin,
// else the fallback), or stops with exit 2 naming the file to fix. try asks that same program before every simulation
// and runs the binary it names and no other (conform does the same). statechart runs $JAVA from a temporary folder,
// so JAVA must be absolute.
class EngineRefused extends Error {}
function everystateCommand(folder: string, op = "try"): { file: string; via: string } {
  const { JAVA, TLA2TOOLS } = process.env;
  if (!JAVA || !TLA2TOOLS) throw new EngineRefused(op + ": JAVA and TLA2TOOLS must both be set (JAVA=" + JSON.stringify(JAVA ?? "") + ", TLA2TOOLS=" + JSON.stringify(TLA2TOOLS ?? "") + "): statechart runs $JAVA with TLA2TOOLS and refuses without them, so " + op + " refuses too");
  if (!path.isAbsolute(JAVA)) throw new EngineRefused(op + ": JAVA must be an absolute path, got " + JSON.stringify(JAVA) + ": statechart runs it from another folder, where it can name another program");
  const w = spawnSync(JAVA, ["--which", folder], { encoding: "utf8" });
  if (w.error) throw new EngineRefused(op + ": cannot run JAVA=" + JAVA + ", which picks the everystate that statechart runs: " + w.error.message);
  if (w.status !== 0) throw new EngineRefused(op + ": " + JAVA + " --which " + folder + " exited " + (w.status ?? w.signal) + ":\n" + (w.stderr + w.stdout).trim());
  const file = w.stdout.trim();
  const v = spawnSync(file, ["--version"], { encoding: "utf8" });
  const version = /^everystate \S+/.exec(v.stdout ?? "")?.[0];
  if (v.status !== 0 || !version) throw new EngineRefused(op + ": " + file + " --version gave no everystate version (exit " + (v.status ?? v.signal) + "): " + ((v.stderr ?? "") + (v.stdout ?? "")).trim());
  return { file, via: version + " at " + file + " (picked by " + JAVA + ")" };
}

// One Pele version for the tool, PELE_VERSION. It is installed once into a cache folder outside any
// repository; that first install needs the network.
async function peleModule(): Promise<J> {
  const dir = path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache"), "implicit-to-explicit", "pele-" + PELE_VERSION);
  const entry = path.join(dir, "node_modules", "pele", "dist", "pele.js");
  if (!fs.existsSync(entry)) {
    fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(path.join(dir, "package.json"))) fs.writeFileSync(path.join(dir, "package.json"), '{"private":true}\n');
    const r = await sh("npm", ["install", "--no-audit", "--no-fund", "--no-save", "pele@" + PELE_VERSION], { cwd: dir });
    if (r.status !== 0) throw new Error("install pele@" + PELE_VERSION + " into " + dir + " failed:\n" + r.output);
  }
  return import(entry);
}

/** Test files do not count toward the size of a coverage area. */
export const isTestFile = (p: string) =>
  /(^|\/)(test|tests|__tests__|spec)\//.test(p) || /\.(test|spec)\.[^./]+$/.test(p) || /_test\.(go|py|rb)$/.test(p) || /(^|\/)test_[^/]*\.py$/.test(p) || p.endsWith("_spec.rb");
export function gitListFiles(root: string, commit: string, area: string): string[] {
  const git = (args: string[]) => spawnSync("git", ["-c", "core.quotePath=false", ...args], { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (git(["cat-file", "-e", "--end-of-options", commit + "^{commit}"]).status !== 0) throw new Error("no commit " + JSON.stringify(commit) + " in the repository at " + root + "; the file counts cannot be checked");
  const r = git(["ls-tree", "-r", "-z", "--name-only", "--end-of-options", commit, "--", area]);
  if (r.status !== 0) throw new Error("git ls-tree " + commit + " " + area + " failed: " + r.stderr.trim());
  return r.stdout.split("\0").filter((x) => x !== "" && (x === area || x.startsWith(area + "/")));
}

export const realTools: Tools = {
  listFiles: gitListFiles,
  statechart: (spec, config, view, out) => {
    const script = path.join(SIBLING, "scripts", "statechart");
    if (!fs.existsSync(script)) throw new Error("no statechart skill at " + SIBLING + "; install the statechart skill beside this skill (in " + path.dirname(SIBLING) + ")");
    return sh(script, [spec, "--config", config, "--view", view, "--out", out], { cwd: path.dirname(spec) });
  },
  simulate: async (spec, config, o) => {
    const cmd = everystateCommand(path.dirname(path.resolve(spec)));
    const r = await sh(cmd.file, ["-config", config, "-simulate", "num=" + o.runs, "-seed", String(o.seed), "-depth", "100", ...(o.deadlock ? [] : ["-deadlock"]), "-json", spec], { cwd: path.dirname(spec) });
    return { ...r, via: cmd.via };
  },
  renderMermaid: async (mermaid) => {
    const pele = await peleModule();
    const graph = pele.parse(mermaid).graph;
    const svg: string = pele.render(mermaid, PELE_OPTIONS).svg;
    return { svg: withColors(svg), graph: { nodes: graph.nodes.map((n: J) => n.id), edges: graph.edges.map((e: J) => ({ id: e.id, start: e.start, end: e.end })) } };
  },
};

export function findRoot(start: string): string {
  let dir = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(dir, ".git"))) return dir;
    const up = path.dirname(dir);
    if (up === dir) throw new Error("find the repository root: no .git above " + start);
    dir = up;
  }
}

type Loaded = { file: string; root: string; ledgerDir: string; text: string; ledger: J; findings: Findings; added?: string[] };

// The ledger may still be under construction, with errors for check to report.
function replayPaths(ledger: J): Set<string> {
  const tests = new Set<string>();
  for (const machine of Array.isArray(ledger.machines) ? ledger.machines : []) {
    for (const lead of Array.isArray(machine?.leads) ? machine.leads : []) {
      for (const name of [lead?.replay, lead?.attempt?.test])
        if (typeof name === "string" && validPath(name)) tests.add(name);
    }
  }
  return tests;
}

// Bind a replay when it is recorded, never as a side effect of check or merge.
function bindReplays(root: string, ledger: J): string | null {
  const names = replayPaths(ledger);
  if (!names.size) {
    delete ledger.partReplays;
    return null;
  }
  const snapshot = replaySnapshot(root, [...names]);
  if ("error" in snapshot) return snapshot.error;
  ledger.partReplays = snapshot.digest;
  return null;
}

function load(file: string, tools: Tools = {} as Tools): Loaded {
  const abs = path.resolve(file);
  const text = fs.readFileSync(abs, "utf8");
  const root = findRoot(path.dirname(abs));
  const ledgerDir = path.relative(root, path.dirname(abs)).split(path.sep).join("/");
  let ledger: J;
  try {
    ledger = JSON.parse(text);
  } catch (e) {
    return { file: abs, root, ledgerDir, text, ledger: {}, findings: { errors: [{ rule: 1, path: "$", message: "$: not JSON: " + (e as Error).message }], open: [] } };
  }
  const findings = findingsOf(ledger, root, ledgerDir, tools);
  let added: string[] = [];
  if (ledger?.partSource !== undefined && !findings.errors.some((e) => /^(coverage|partSource|partFiles)/.test(e.path))) {
    const snapshot = (tools.sourceSnapshot ?? sourceSnapshot)(root, ledger.coverage.map((c: J) => c.area), ledger.partFiles);
    if ("error" in snapshot || snapshot.digest !== ledger.partSource) {
      const reason = "error" in snapshot ? snapshot.error : "covered source differs from the handoff";
      findings.errors.unshift({ rule: 1, path: "partSource", message: "partSource: " + reason + "; restore the same source or start a fresh handoff" });
    } else added = snapshot.added;
    const tests = replayPaths(ledger);
    if (tests.size || ledger.partReplays !== undefined) {
      const current = replaySnapshot(root, [...tests]);
      if ("error" in current || current.digest !== ledger.partReplays) {
        const reason = "error" in current ? current.error : "replay files differ from the recorded tests";
        findings.errors.push({ rule: 1, path: "partReplays", message: "partReplays: " + reason + "; restore the tested files or repeat the replay in a fresh handoff" });
      }
    }
  }
  return { file: abs, root, ledgerDir, text, ledger, findings, added };
}

function findingsOf(ledger: J, root: string, ledgerDir: string, tools: Tools): Findings {
  const list = tools.listFiles;
  const count = list && typeof ledger.commit === "string" ? (area: string) => {
    const files = list(root, ledger.commit, area);
    return files.length === 0 ? null : files.filter((f) => !isTestFile(f)).length;
  } : undefined;
  return validate(ledger, { ledgerDir, exists: (p) => fs.statSync(path.join(root, p), { throwIfNoEntry: false })?.isFile() === true, count });
}

// a ledger file for init --from and merge: loaded and with no error (rules 1 to 8), else the messages
function loadClean(op: string, file: string, tools: Tools): Loaded | string[] {
  if (!fs.existsSync(file)) return [op + ": no file " + file];
  let l: Loaded;
  try {
    l = load(file, tools);
  } catch (e) {
    return [op + ": " + file + ": " + (e as Error).message];
  }
  if (l.findings.errors.length === 0) return l;
  return [...l.findings.errors.map((e) => op + ": " + file + ": error (rule " + e.rule + ") " + e.message), op + ": " + file + " has " + l.findings.errors.length + " errors; run ledger check " + file];
}

// a part lies in the folder of the main ledger, under another name
function partPlace(op: string, part: string, file: string): string | null {
  const p = path.resolve(part);
  const f = path.resolve(file);
  if (p === f) return op + ": the part " + part + " is the main ledger " + file;
  if (path.dirname(p) !== path.dirname(f)) return op + ": the part " + part + " is not in the folder of " + file + " (" + path.dirname(file) + ")";
  return null;
}

function save(l: Loaded): void {
  const next = JSON.stringify(l.ledger, null, 2) + "\n";
  // G15: no write when no (tool) value changed
  if (JSON.stringify(JSON.parse(l.text)) === JSON.stringify(l.ledger)) return;
  fs.writeFileSync(l.file, next);
  l.text = next;
}

function writeIfChanged(file: string, content: string | Buffer): void {
  const old = fs.existsSync(file) ? fs.readFileSync(file) : null;
  if (old && Buffer.compare(old, Buffer.from(content)) === 0) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function printFindings(f: Findings, io: Io, json: boolean): void {
  if (json) return io.out(JSON.stringify(f, null, 2) + "\n");
  for (const e of f.errors) io.out("error (rule " + e.rule + ") " + e.message + "\n");
  for (const o of f.open) io.out("open (rule " + o.rule + ") " + o.message + "\n");
  io.out(f.errors.length + " errors, " + f.open.length + " open\n");
}

// skip: errors the command removes itself before it uses the ledger (runs deletes each checked it re-runs)
function guard(l: Loaded, io: Io, what: string, skip: (path: string) => boolean = () => false): boolean {
  const errors = l.findings.errors.filter((e) => !skip(e.path));
  if (errors.length === 0) return true;
  printFindings({ errors, open: [] }, io, false);
  io.err(what + ": the ledger has " + errors.length + " errors; run check\n");
  return false;
}

const abs = (l: Loaded, p: string) => path.join(l.root, ...p.split("/"));

// Draws one machine (pictures, and page for a machine with cells and no picture yet). False when Pele
// fails or loses a state or an arrow; the error names the command and the machine.
async function drawMachine(l: Loaded, m: J, tools: Tools, io: Io, op: string): Promise<boolean> {
  const base = generatedBase(l.ledgerDir);
  const dir = abs(l, base + "/" + m.id);
  for (const f of [".mmd", ".svg", ".tall.svg", ".map.json"]) fs.rmSync(path.join(dir, m.id + f), { force: true });
  if (!m.cells || m.cells.length === 0) {
    // a machine with no cells has no picture: its old files and field go
    delete m.picture;
    return true;
  }
  // two drawings: wide (left to right, the report's) and tall (top to bottom); the page picks
  const d = machineMermaid(m, "LR");
  const t = machineMermaid(m, "TB");
  let wide, tall;
  try {
    const rw = await tools.renderMermaid(d.text);
    wide = machineMap(m.id, d, rw.graph, rw.svg);
    const rt = await tools.renderMermaid(t.text);
    tall = machineMap(m.id, t, rt.graph, rt.svg);
  } catch (e) {
    io.err(op + ": machine " + JSON.stringify(m.id) + ": " + (e as Error).message + "\n" + d.text);
    return false;
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, m.id + ".mmd"), d.text);
  fs.writeFileSync(path.join(dir, m.id + ".svg"), wide.svg);
  fs.writeFileSync(path.join(dir, m.id + ".tall.svg"), tall.svg);
  const both = { wide: { nodes: wide.nodes, edges: wide.edges }, tall: { nodes: tall.nodes, edges: tall.edges } };
  fs.writeFileSync(path.join(dir, m.id + ".map.json"), JSON.stringify(both, null, 2) + "\n");
  m.picture = base + "/" + m.id + "/" + m.id + ".svg";
  return true;
}

async function pictures(l: Loaded, tools: Tools, io: Io): Promise<number> {
  if (!guard(l, io, "pictures")) return 1;
  for (const m of l.ledger.machines) if (!(await drawMachine(l, m, tools, io, "pictures"))) return 1;
  save(l);
  return 0;
}

async function runs(l: Loaded, tools: Tools, io: Io, only: string | null): Promise<number> {
  // an error under the checked of a run that this command re-runs does not stop it: that record is deleted first
  const rerun = (p: string) =>
    Array.isArray(l.ledger.machines) && l.ledger.machines.some((m: J, i: number) => m?.model && Array.isArray(m.model.runs) && (only === null || m.id === only) && m.model.runs.some((_: J, j: number) => new RegExp("^machines\\[" + i + "\\]\\.model\\.runs\\[" + j + "\\]\\.checked($|[.[])").test(p)));
  if (!guard(l, io, "runs", rerun)) return 1;
  if (only !== null && !l.ledger.machines.some((m: J) => m.id === only)) {
    io.err("runs: no machine " + JSON.stringify(only) + "\n");
    return 1;
  }
  const base = generatedBase(l.ledgerDir);
  let status = 0;
  for (const m of l.ledger.machines) {
    if (!m.model || (only !== null && m.id !== only)) continue;
    const md = m.model;
    const charts = abs(l, base + "/" + m.id + "/charts");
    fs.rmSync(charts, { recursive: true, force: true });
    const labels = new Map<string, string>(md.chartStates.map((c: J) => [c.label, c.state]));
    for (const run of md.runs) {
      const where = "runs: machine " + JSON.stringify(m.id) + ", config " + JSON.stringify(run.config);
      const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-run-"));
      // a re-run that fails must not keep the earlier result: check then reports the run as not checked
      delete run.checked;
      try {
        const spec = abs(l, md.spec);
        let r: { status: number; output: string };
        try {
          r = await tools.statechart(spec, path.join(path.dirname(spec), run.config), abs(l, md.view), scratch);
        } catch (e) {
          io.err("runs: " + (e as Error).message + "\n");
          status = 1;
          continue;
        }
        const reportFile = path.join(scratch, "report.md");
        const tlcFile = path.join(scratch, "tlc.out");
        if (!fs.existsSync(reportFile) || !fs.existsSync(tlcFile)) {
          io.err(where + ": /statechart wrote no report.md or tlc.out (exit " + r.status + "):\n" + r.output + "\n");
          status = 1;
          continue;
        }
        const parsed = parseStatechart(fs.readFileSync(reportFile, "utf8"), fs.readFileSync(tlcFile, "utf8"));
        // /statechart always checks for a deadlock; its verdict counts only when the run lists a deadlock rule
        const kinds = new Map<string, string>(md.rules.map((x: J) => [x.id, x.kind]));
        if (!run.rules.some((x: J) => kinds.get(x.rule) === "deadlock")) {
          parsed.verdicts.delete(DEADLOCK);
          parsed.paths.delete(DEADLOCK);
        }
        if (parsed.stopped) {
          io.err(where + ": the checker stopped before it finished\n");
          status = 1;
        }
        const verdicts = run.rules.map((x: J) => ({ rule: x.rule, verdict: parsed.verdicts.get(x.rule) ?? "not checked" }));
        // a verdict for a rule the run does not list is kept, so that check reports it (rule 7)
        for (const [name, v] of parsed.verdicts) if (!run.rules.some((x: J) => x.rule === name)) verdicts.push({ rule: name, verdict: v });
        for (const x of run.rules) {
          const v = parsed.verdicts.get(x.rule);
          if (v === undefined) {
            io.err(where + ", rule " + JSON.stringify(x.rule) + ": the checker gave no verdict\n");
            status = 1;
          } else if (v !== x.expect) {
            io.err(where + ", rule " + JSON.stringify(x.rule) + ": verdict " + JSON.stringify(v) + ", expected " + JSON.stringify(x.expect) + "\n");
            status = 1;
          }
        }
        for (const name of parsed.verdicts.keys())
          if (!run.rules.some((x: J) => x.rule === name)) {
            io.err(where + ", rule " + JSON.stringify(name) + ": the checker checked a rule the run does not list\n");
            status = 1;
          }
        const expected = run.rules.find((x: J) => x.expect === "breaks");
        const breaking = expected && parsed.paths.has(expected.rule) ? expected.rule : run.rules.map((x: J) => x.rule).find((r: string) => parsed.paths.has(r));
        const pathSteps: J[] = [];
        const lbls = new Set(labels.keys());
        (breaking ? (parsed.paths.get(breaking) as { text: string }[]) : []).forEach((s, i) => {
          const split = splitStep(s.text, i === 0, lbls);
          if (!split || !labels.has(split.label)) {
            // the step is kept with no state, so that check reports its label (rule 7)
            const cut = i === 0 ? -1 : s.text.lastIndexOf(": ");
            const step = cut < 0 ? null : s.text.slice(0, cut);
            const label = cut < 0 ? s.text : s.text.slice(cut + 2);
            io.err(where + ": the path label " + JSON.stringify(label) + " is not in chartStates\n");
            status = 1;
            pathSteps.push({ step, label, state: null });
            return;
          }
          pathSteps.push({ step: split.step, label: split.label, state: labels.get(split.label) });
        });
        const checked: J = { engine: parsed.engine, states: parsed.states, verdicts };
        io.out(where + ": " + verdicts.map((v: J) => v.rule + " " + v.verdict).join(", ") + ", " + parsed.states + " states\n");
        if (parsed.stopped) checked.stopped = true;
        if (verdicts.some((v: J) => v.verdict === "breaks")) {
          checked.path = pathSteps;
          if (pathSteps.length === 0) {
            io.err(where + ": a rule breaks and the checker gave no path for it\n");
            status = 1;
          }
        }
        const mmd = path.join(scratch, "chart.mmd");
        const stem = run.config.replace(/\.cfg$/, "");
        if (fs.existsSync(mmd)) {
          const text = fs.readFileSync(mmd, "utf8");
          writeIfChanged(path.join(charts, stem + ".mmd"), text);
          try {
            // the .mmd beside it stays the checker's own text; the drawing a reader sees names rules by their sentences
            const svg = (await tools.renderMermaid(plainLegend(text, m.model.rules))).svg;
            writeIfChanged(path.join(charts, stem + ".svg"), svg);
            checked.chart = base + "/" + m.id + "/charts/" + stem + ".svg";
          } catch (e) {
            // keep what the checker found; the ledger is written and the command exits 1
            io.err(where + ": Pele could not draw the chart: " + (e as Error).message + "\n" + text + "\n");
            status = 1;
            checked.chart = null;
            checked.chartNote = "Pele could not draw the chart that the checker wrote; its Mermaid text is kept beside the other charts.";
          }
        } else {
          checked.chart = null;
          checked.chartNote =
            parsed.states > 500
              ? "The checker draws no chart above 500 states when no rule breaks."
              : "The checker wrote no chart for this run.";
        }
        run.checked = checked;
      } finally {
        fs.rmSync(scratch, { recursive: true, force: true });
      }
    }
  }
  save(l);
  return status;
}

function report(l: Loaded, io: Io): number {
  if (!guard(l, io, "report")) return 1;
  writeIfChanged(path.join(path.dirname(l.file), "state-machines.md"), renderReport(l.ledger, l.ledgerDir));
  return 0;
}

async function page(l: Loaded, tools: Tools, io: Io): Promise<number> {
  if (!guard(l, io, "page")) return 1;
  // a machine with cells and no picture yet (pictures runs only in all) is drawn first, so the page is complete
  let drew = false;
  for (const m of l.ledger.machines)
    if (m.cells?.length > 0 && m.picture === undefined) {
      if (!(await drawMachine(l, m, tools, io, "page"))) return 1;
      io.out("page: drew machine " + JSON.stringify(m.id) + ", which had cells and no picture\n");
      drew = true;
    }
  if (drew) save(l);
  const maps: J = {};
  const charts: J = {};
  const read = (p: string): string | null => {
    const f = abs(l, p);
    if (!fs.existsSync(f)) {
      io.err("page: the file " + JSON.stringify(p) + " that the ledger names is missing\n");
      return null;
    }
    return fs.readFileSync(f, "utf8");
  };
  for (const m of l.ledger.machines) {
    if (m.picture !== undefined) {
      const svg = read(m.picture);
      const tallSvg = read(m.picture.replace(/\.svg$/, ".tall.svg"));
      const map = read(m.picture.replace(/\.svg$/, ".map.json"));
      if (svg === null || tallSvg === null || map === null) return 1;
      const both = JSON.parse(map);
      maps[m.id] = { wide: { svg, ...both.wide }, tall: { svg: tallSvg, ...both.tall } };
    }
    for (const run of m.model?.runs ?? [])
      if (run.checked && run.checked.chart !== null) {
        const s = read(run.checked.chart);
        if (s === null) return 1;
        charts[m.id + "/" + run.config.replace(/\.cfg$/, "")] = s;
      }
  }
  const html = buildPage(fs.readFileSync(TEMPLATE, "utf8"), { ledger: l.ledger, maps, charts });
  writeIfChanged(abs(l, generatedBase(l.ledgerDir) + "/index.html"), html);
  return 0;
}

// For each machine that cites a changed file: whether a cited line itself changed, or only its file.
// Line numbers of a citation are lines of the ledger's commit, so they are compared with the old side
// of 'git diff -U0 -M <commit>' (the working tree against that commit).
function changed(l: Loaded, io: Io, linesOnly: boolean): number {
  if (!guard(l, io, "changed")) return 1;
  const git = (args: string[]) => {
    const r = spawnSync("git", ["-c", "core.quotePath=false", ...args], { cwd: l.root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
    if (r.status !== 0) throw new Error("changed: git " + args.join(" ") + " failed: " + r.stderr.trim());
    return r.stdout;
  };
  // paths from 'git diff -z --name-status' (NUL-separated, never quoted), hunks per file from -U0
  const diff = changesSince(l.ledger.commit, (args) => git(args));
  const added = git(["ls-files", "-z", "--others", "--exclude-standard"]).split("\0").filter((x) => x !== "");
  const result = classify(l.ledger, diff, added);
  for (const m of result) {
    if (m.lines.length) io.out(m.id + ": cited lines changed: " + m.lines.join(", ") + "\n");
    if (m.files.length) io.out(m.id + ": file changed, cited lines not: " + m.files.join(", ") + "\n");
  }
  const hit = linesOnly ? result.some((m) => m.lines.length) : result.length > 0;
  return hit ? 3 : 0;
}

// Writes the model of one machine from its table, and adds to the ledger what is absent.
function scaffoldCmd(l: Loaded, io: Io, id: string | undefined): number {
  const mi = l.ledger.machines?.findIndex((m: J) => m.id === id) ?? -1;
  if (mi < 0) return io.err("scaffold: no machine " + JSON.stringify(id) + "\n"), 1;
  const m = l.ledger.machines[mi];
  const base = generatedBase(l.ledgerDir) + "/" + m.id;
  const spec: string = m.model?.spec ?? base + "/" + moduleName(m.id) + ".tla";
  const dir = spec.slice(0, spec.lastIndexOf("/"));
  let sc;
  try {
    sc = scaffold(m, spec.slice(spec.lastIndexOf("/") + 1));
  } catch (e) {
    return io.err((e as Error).message + "\n"), 1;
  }
  const next = JSON.parse(JSON.stringify(l.ledger));
  const nm = next.machines[mi];
  nm.model ??= { spec, view: dir + "/view.mjs", bounds: "One instance of the machine, with the table's events only.", leavesOut: "What a table cannot hold: stored values, a second actor, a failure between two writes.", chartStates: [], rules: [], runs: [] };
  nm.model.spec ??= spec;
  nm.model.view ??= dir + "/view.mjs";
  for (const c of sc.chartStates) if (!nm.model.chartStates.some((x: J) => x.label === c.label)) nm.model.chartStates.push(c);
  for (const r of sc.rules) if (!nm.model.rules.some((x: J) => x.id === r.id)) nm.model.rules.push(r);
  for (const r of sc.runs) if (!nm.model.runs.some((x: J) => x.config === r.config)) nm.model.runs.push(r);
  // check the ledger as it will be, with the files about to be written counted as present
  const planned = new Set(sc.files.map((f) => dir + "/" + f.name));
  const exists = (p: string) => planned.has(p) || fs.statSync(path.join(l.root, p), { throwIfNoEntry: false })?.isFile() === true;
  // refuse only on errors that scaffold itself would add inside the model it writes; a ledger in the
  // middle of a run has errors of its own (a lead naming a rule the hand part will add)
  const key = (e: { rule: number; path: string; message: string }) => e.rule + " " + e.message;
  const before = new Set(validate(l.ledger, { ledgerDir: l.ledgerDir, exists }).errors.map(key));
  const added = validate(next, { ledgerDir: l.ledgerDir, exists }).errors.filter((e) => !before.has(key(e)));
  const mine = added.filter((e) => e.path.startsWith("machines[" + mi + "].model"));
  if (mine.length) {
    printFindings({ errors: mine, open: [] }, io, false);
    return io.err("scaffold: the generated model would add " + mine.length + " errors; nothing written\n"), 1;
  }
  for (const e of added) if (!mine.includes(e)) io.out("scaffold: left for the hand part: " + e.message + "\n");
  const texts: [string, string][] = [];
  try {
    for (const f of sc.files) {
      const file = path.join(l.root, ...(dir + "/" + f.name).split("/"));
      const old = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
      texts.push([file, merge(dir + "/" + f.name, old, f.comment, f.body, f.head, f.tail)]);
    }
  } catch (e) {
    return io.err((e as Error).message + "\n"), 1;
  }
  for (const [file, text] of texts) writeIfChanged(file, text);
  l.ledger = next;
  save(l);
  io.out("scaffold: wrote " + sc.files.map((f) => dir + "/" + f.name).join(", ") + "\n");
  return 0;
}

// a value as everystate prints it: a string, a number or a boolean, else the text as it is
function tlaValue(s: string): unknown {
  if (/^"([^"\\]|\\.)*"$/.test(s)) return JSON.parse(s);
  if (/^-?[0-9]+$/.test(s)) return Number(s);
  if (s === "TRUE" || s === "FALSE") return s === "TRUE";
  return s;
}

// The model's view (state and step in plain words), or {} with a note that says why the output shows raw values.
export async function loadView(file: string, rel: string, op: string, io: Io): Promise<J> {
  try {
    return await import(pathToFileURL(file).href);
  } catch (e) {
    io.out(op + ": cannot load the view " + rel + " (" + (e as Error).message.split("\n")[0] + "); the paths below show raw values\n");
    return {};
  }
}

// The JSON result line of an everystate run (-json), or null when it printed none.
export function jsonResult(output: string): J | null {
  const line = output.split("\n").find((x) => x.startsWith("{"));
  try {
    return line === undefined ? null : JSON.parse(line);
  } catch {
    return null;
  }
}

// Random runs through the checker's simulation mode. Nothing is written: a simulation is not a verdict.
async function tryCmd(l: Loaded, tools: Tools, io: Io, only: string | null, runs: number, seed: number): Promise<number> {
  if (!guard(l, io, "try")) return 1;
  if (only !== null && !l.ledger.machines.some((m: J) => m.id === only)) return io.err("try: no machine " + JSON.stringify(only) + "\n"), 1;
  let status = 0;
  let via = "";
  for (const m of l.ledger.machines) {
    if (!m.model || (only !== null && m.id !== only)) continue;
    const view = await loadView(abs(l, m.model.view), m.model.view, "try", io);
    const label = (vars: J) => {
      try {
        const v = Object.fromEntries(Object.entries(vars).map(([k, x]) => [k, tlaValue(String(x))]));
        const s = view.state?.(v);
        if (typeof s === "string") return s;
      } catch {
        // the raw values below
      }
      return Object.entries(vars).map(([k, x]) => k + " = " + x).join(", ");
    };
    const kinds = new Map<string, string>(m.model.rules.map((x: J) => [x.id, x.kind]));
    for (const run of m.model.runs) {
      const where = m.id + "/" + run.config;
      const spec = abs(l, m.model.spec);
      const deadlock = run.rules.some((x: J) => kinds.get(x.rule) === "deadlock");
      const r = await tools.simulate(spec, path.join(path.dirname(spec), run.config), { runs, seed, deadlock });
      if (r.via && r.via !== via) {
        via = r.via;
        io.out("try: checker " + via + "\n");
      }
      const res = jsonResult(r.output);
      if (res === null) {
        io.err("try: " + where + ": the checker gave no result (exit " + r.status + "):\n" + r.output + "\n");
        status = 1;
        continue;
      }
      if (res.status === "ok") {
        io.out(where + ": no break in " + runs + " runs\n");
        continue;
      }
      if (!Array.isArray(res.trace)) {
        io.err("try: " + where + ": the checker stopped: " + JSON.stringify(res) + "\n");
        status = 1;
        continue;
      }
      const rule = res.status === "deadlock" ? DEADLOCK : String(res.name);
      const expect = run.rules.find((x: J) => x.rule === rule)?.expect;
      io.out(where + ": " + rule + " breaks after " + (res.trace.length - 1) + " steps" + (expect === "breaks" ? ", as the run expects" : expect === "holds" ? "; the run expects it to hold" : "") + ":\n");
      res.trace.forEach((s: J, i: number) => {
        const step = s.action === null ? "" : (view.step?.(String(s.action)) ?? s.action) + ": ";
        io.out("  " + i + ". " + step + label(s.state) + "\n");
      });
    }
  }
  return status;
}

// The test runner of the project at root, from its package.json: the one outline --fast-check imports test from.
export function testRunner(root: string): Runner {
  let pkg: J;
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  } catch {
    return "node";
  }
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  if (deps.vitest) return "vitest";
  if (deps.jest) return "jest";
  return /\bbun test\b/.test(String(pkg.scripts?.test ?? "")) ? "bun" : "node";
}

function outlineCmd(l: Loaded, io: Io, ref: string | undefined, fastCheck: boolean): number {
  if (!guard(l, io, "outline")) return 1;
  try {
    io.out(fastCheck ? outlineFastCheck(l.ledger, ref ?? "", testRunner(l.root)) : outline(l.ledger, ref ?? ""));
    return 0;
  } catch (e) {
    io.err((e as Error).message + "\n");
    return 1;
  }
}

function answerCmd(l: Loaded, io: Io, args: string[]): number {
  if (!guard(l, io, "answer")) return 1;
  const id = args[0];
  const opt = args.indexOf("--option");
  const txt = args.indexOf("--text");
  const keep = args.includes("--keep");
  const given = [opt >= 0, txt >= 0, keep].filter(Boolean).length;
  if (!id || id.startsWith("--") || given !== 1) return io.err("answer: write ledger answer FILE <question id> (--option <id> | --text <text> | --keep)\n"), 1;
  const value = (i: number) => args[i + 1];
  if ((opt >= 0 && value(opt) === undefined) || (txt >= 0 && value(txt) === undefined)) return io.err("answer: --option and --text need a value\n"), 1;
  const r = applyAnswer(l.ledger, id, opt >= 0 ? { option: value(opt) } : txt >= 0 ? { text: value(txt) } : { keep: true });
  if ("error" in r) return io.err(r.error + "\n"), 1;
  l.ledger = r.ledger;
  save(l);
  io.out(r.report + "\n");
  return 0;
}

// init PART --from FILE --machine ID...: a part ledger that hands pending machines of FILE to a helper.
function initFromCmd(part: string, rest: string[], tools: Tools, io: Io): number {
  const fail = (msgs: string[]) => (io.err(msgs.join("\n") + "\n"), 1);
  const value = (i: number) => (rest[i + 1] === undefined || rest[i + 1].startsWith("--") ? null : rest[i + 1]);
  const from = value(rest.indexOf("--from"));
  if (from === null) return fail(["init: --from needs the path of the main ledger"]);
  const stray = rest.filter((x, i) => !x.startsWith("--") && !(i > 0 && rest[i - 1].startsWith("--")));
  if (stray.length) return fail(["init: " + stray.map((x) => JSON.stringify(x)).join(", ") + " is neither a flag nor a flag's value; give each machine its own flag: --machine A --machine B"]);
  const bad = ["--scope", "--project", "--date", "--published"].filter((f) => rest.includes(f));
  if (bad.length) return fail(["init: " + bad.join(", ") + " cannot go with --from; a part takes them from " + from]);
  if (fs.existsSync(part)) return fail(["init: " + part + " exists; init never overwrites a ledger"]);
  const place = partPlace("init", part, from);
  if (place) return fail([place]);
  const ids: string[] = [];
  rest.forEach((x, i) => {
    if (x === "--machine") ids.push(value(i) as string);
  });
  const l = loadClean("init", from, tools);
  if (Array.isArray(l)) return fail(l);
  if (l.ledger.partSource !== undefined) return fail(["init: cannot create another part from " + from + "; use the main ledger"]);
  const relativePart = path.relative(l.root, part).split(path.sep).join("/");
  if (areaOf(relativePart, l.ledger.coverage) || areaOf(path.relative(l.root, l.file).split(path.sep).join("/"), l.ledger.coverage))
    return fail(["init: put the ledger and parts outside the coverage areas so writing them cannot change the source snapshot"]);
  const areas = l.ledger.coverage.map((c: J) => c.area);
  const snapshot = (tools.sourceSnapshot ?? sourceSnapshot)(l.root, areas);
  if ("error" in snapshot) return fail(["init: " + snapshot.error]);
  const r = partOf(l.ledger, ids, snapshot.digest, snapshot.files);
  if ("errors" in r) return fail(r.errors);
  const error = bindReplays(l.root, r.ledger);
  if (error) return fail(["init: " + error]);
  fs.writeFileSync(path.resolve(part), JSON.stringify(r.ledger, null, 2) + "\n");
  io.out("init: wrote " + part + " with " + r.ledger.machines.map((m: J) => m.id).join(", ") + " from " + from + "; run ledger next " + part + "\n");
  return 0;
}

// merge FILE PART...: puts the parts back into FILE, all or nothing.
function mergeCmd(file: string, partNames: string[], tools: Tools, io: Io): number {
  const fail = (msgs: string[]) => (io.err(msgs.join("\n") + "\nmerge: nothing written\n"), 1);
  const problems: string[] = [];
  if (partNames.length === 0) problems.push("merge: give at least one part: ledger merge FILE PART...");
  const seen = new Set<string>();
  for (const p of partNames) {
    if (seen.has(path.resolve(p))) problems.push("merge: the part " + p + " is given twice");
    seen.add(path.resolve(p));
    const place = partPlace("merge", p, file);
    if (place) problems.push(place);
  }
  const main = loadClean("merge", file, tools);
  if (Array.isArray(main)) problems.push(...main);
  const parts: { name: string; ledger: J }[] = [];
  const added = new Set<string>();
  for (const p of new Set(partNames)) {
    const l = loadClean("merge", p, tools);
    if (Array.isArray(l)) problems.push(...l);
    else {
      parts.push({ name: p, ledger: l.ledger });
      for (const name of l.added ?? []) added.add(name);
    }
  }
  if (problems.length || Array.isArray(main)) return fail(problems);
  const r = mergeLedgers(file, main.ledger, parts);
  if ("clashes" in r) return fail(r.clashes);
  const f = findingsOf(r.ledger, main.root, main.ledgerDir, tools);
  if (f.errors.length) return fail([...f.errors.map((e) => "merge: the merged ledger: error (rule " + e.rule + ") " + e.message), "merge: the merged ledger would have " + f.errors.length + " errors"]);
  // New files must be backed by a checked part replay, not just a path in FILE.
  const tests = new Set(parts.flatMap((p) => [...replayPaths(p.ledger)]));
  const extra = [...added].filter((name) => !tests.has(name));
  if (extra.length) return fail(extra.map((name) => "merge: covered source has an unassigned new file: " + JSON.stringify(name)));
  main.ledger = r.ledger;
  save(main);
  io.out(r.lines.map((x) => x + "\n").join("") + "run ledger next " + file + "\n");
  return 0;
}

// The repository's name: the folder of its main checkout. A linked worktree has its own folder name (a branch,
// a task), so the name comes from the folder that holds the shared .git, or from a bare repository's own name.
function projectName(root: string): string {
  const r = spawnSync("git", ["rev-parse", "--git-common-dir"], { cwd: root, encoding: "utf8" });
  if (r.status !== 0) throw new Error("init: git rev-parse --git-common-dir failed in " + root + ": " + r.stderr.trim());
  const common = path.resolve(root, r.stdout.trim());
  return path.basename(common) === ".git" ? path.basename(path.dirname(common)) : path.basename(common).replace(/\.git$/, "");
}

// A sign that a static site publishes the folder dir (inside the repository at root), as a path relative to root, or
// null: a site's own files in dir or a folder above it, a GitHub Pages file at the root, or mkdocs.yml for docs/.
const SITE_FILES = ["CNAME", ".nojekyll", "_config.yml", "index.html", "docusaurus.config.js", "docusaurus.config.ts", "docusaurus.config.mjs", ".vitepress", "conf.py"];
// An index.html beside a package.json is an app's page, not a site's. At the root, a GitHub Pages file publishes every
// folder (whole: true), and a site generator publishes docs/.
const ROOT_SITE = ["CNAME", ".nojekyll", "_config.yml"];
const DOCS_SITE = ["mkdocs.yml", "mkdocs.yaml", "docusaurus.config.js", "docusaurus.config.ts", "docusaurus.config.mjs", ".vitepress"];
function publishedSign(dir: string, root: string): { sign: string; whole: boolean } | null {
  const rel = path.relative(root, dir).split(path.sep).filter(Boolean);
  for (let i = rel.length; i > 0; i--) {
    const at = path.join(root, ...rel.slice(0, i));
    const sign = SITE_FILES.find((f) => fs.existsSync(path.join(at, f)) && !(f === "index.html" && fs.existsSync(path.join(at, "package.json"))));
    if (sign) return { sign: [...rel.slice(0, i), sign].join("/"), whole: false };
  }
  const atRoot = ROOT_SITE.find((f) => fs.existsSync(path.join(root, f)));
  if (atRoot) return { sign: atRoot, whole: true };
  const gen = rel[0] === "docs" ? DOCS_SITE.find((f) => fs.existsSync(path.join(root, f))) : undefined;
  return gen ? { sign: gen, whole: false } : null;
}

// set FILE PATH (VALUE | @FILE | --delete): one part of the ledger replaced, appended or deleted, so that an agent
// never reads or writes the whole file. PATH is check's path (machines[4].treatment); a list entry may also be named
// by its id, config or area (machines[order].leads[L1]), and [+] appends. The ledger is written as the tool writes
// it, and check's findings follow; a bad path or value writes nothing.
function setCmd(l: Loaded, rest: string[], tools: Tools, io: Io): number {
  const fail = (why: string) => (io.err("set: " + why + "\nUsage: ledger set FILE PATH (VALUE | @FILE | --delete); VALUE is JSON, so a string is quoted\n"), 1);
  const [where, raw] = rest;
  if (!where || where.startsWith("--")) return fail("give the PATH of the part, as check prints it");
  const del = raw === "--delete";
  if (raw === undefined) return fail("give the VALUE, @FILE or --delete");
  const steps: string[] = [];
  const re = /^(?:\.?([A-Za-z_][A-Za-z0-9_]*)|\[([^[\]]+)\])/;
  for (let s = where; s.length; ) {
    const m = re.exec(s);
    if (!m || (steps.length === 0 && m[2] !== undefined)) return fail("cannot read the PATH " + JSON.stringify(where) + " at " + JSON.stringify(s));
    steps.push(m[1] ?? "[" + m[2]);
    s = s.slice(m[0].length);
  }
  let value: unknown;
  if (!del) {
    let text = raw;
    if (raw.startsWith("@")) {
      try {
        text = fs.readFileSync(raw.slice(1), "utf8");
      } catch (e) {
        return fail((e as Error).message);
      }
    }
    try {
      value = JSON.parse(text);
    } catch (e) {
      return fail("the value is not JSON: " + (e as Error).message);
    }
  }
  if (["partSource", "partFiles", "partReplays"].includes(steps[0])) return fail(steps[0] + " is managed by the ledger, not editable");
  if (l.ledger.partSource !== undefined && steps[0] === "commit") return fail("a part keeps the main ledger's commit");
  const doc = JSON.parse(JSON.stringify(l.ledger));
  let at: any = doc;
  for (let i = 0; i < steps.length; i++) {
    const last = i === steps.length - 1;
    const st = steps[i];
    const shown = steps.slice(0, i + 1).map((x, k) => (x.startsWith("[") ? x + "]" : (k ? "." : "") + x)).join("");
    if (typeof at !== "object" || at === null) return fail(shown + ": the part before it is not a list or an object");
    let key: string | number;
    if (st.startsWith("[")) {
      const sel = st.slice(1);
      if (!Array.isArray(at)) return fail(shown + ": the part before it is not a list");
      if (sel === "+") {
        if (!last || del) return fail(shown + ": [+] appends, so it comes last and takes a value");
        at.push(value);
        break;
      }
      const byId = at.findIndex((x: J) => x && typeof x === "object" && (x.id === sel || x.config === sel || x.area === sel));
      if (/^\d+$/.test(sel) && byId >= 0 && byId !== Number(sel)) return fail(shown + ": ambiguous: entry " + sel + " and the entry whose id is " + JSON.stringify(sel) + " differ; name that entry as [id=" + sel + "]");
      // [id=X] names the entry whose id is X, also when X is digits
      if (sel.startsWith("id=")) key = at.findIndex((x: J) => x && typeof x === "object" && x.id === sel.slice(3));
      else key = /^\d+$/.test(sel) ? Number(sel) : byId;
      if (key < 0 || key >= at.length) return fail(shown + ': no "' + sel + '" in this list');
    } else {
      if (Array.isArray(at)) return fail(shown + ": the part before it is a list; name an entry as [N] or [id]");
      key = st;
      if (key === "__proto__") return fail(shown + ": not a field of the ledger");
      if (!last && !Object.hasOwn(at, key)) return fail(shown + ": no such field");
    }
    if (last) {
      if (del) {
        if (Array.isArray(at)) at.splice(key as number, 1);
        else if (!Object.hasOwn(at, key)) return fail(shown + ": no such field");
        else delete at[key];
      } else at[key] = value;
    } else at = at[key];
  }
  if (l.ledger.partSource !== undefined) {
    if (Array.isArray(doc.questions) && doc.questions.some((q: J) => q?.answer != null))
      return fail("a part cannot record owner answers; keep each answer null");
    const areas = (ledger: J) => Array.isArray(ledger.coverage) && ledger.coverage.map((a: J) => a?.area).sort();
    if (steps[0] === "coverage" && JSON.stringify(areas(doc)) !== JSON.stringify(areas(l.ledger)))
      return fail("a part cannot change the coverage paths in its source snapshot; return new areas to the main audit");
    if (steps[0] === "machines") {
      const problem = bindReplays(l.root, doc);
      if (problem) return fail(problem);
    }
  }
  const text = JSON.stringify(doc, null, 2) + "\n";
  fs.writeFileSync(l.file, text);
  const f = findingsOf(doc, l.root, l.ledgerDir, tools);
  io.out("set: " + (del ? "deleted " : "wrote ") + where + "; " + f.errors.length + " errors, " + f.open.length + " open\n");
  for (const e of f.errors.slice(0, 5)) io.out("error (rule " + e.rule + ") " + e.path + ": " + e.message + "\n");
  if (f.errors.length > 5) io.out("... and " + (f.errors.length - 5) + " more errors: run ledger check\n");
  return 0;
}

// The first ledger: schema, project, the scope given, the commit from git, the date given, empty lists. Never overwrites.
function initCmd(file: string, rest: string[], io: Io): number {
  const abs = path.resolve(file);
  if (fs.existsSync(abs)) return io.err("init: " + file + " exists; init never overwrites a ledger\n"), 1;
  if (rest.includes("--machine")) return io.err("init: --machine goes only with --from FILE\n"), 1;
  const opt = (flag: string) => {
    const i = rest.indexOf(flag);
    return i >= 0 ? rest[i + 1] : undefined;
  };
  const scope = opt("--scope");
  if (scope === undefined || scope.startsWith("--") || !scope.trim()) return io.err("init: give --scope TEXT: in plain words, what part of the code this run covers and what it leaves out\n"), 1;
  let root: string;
  try {
    root = findRoot(path.dirname(abs));
  } catch (e) {
    return io.err("init: " + (e as Error).message + "\n"), 1;
  }
  // the page beside the ledger is large and holds every finding: it goes into a published folder only on the owner's yes
  const sign = rest.includes("--published") ? null : publishedSign(path.dirname(abs), root);
  if (sign) return io.err("init: " + file + " would lie in a folder that a site publishes (" + sign.sign + "), and its report and page with it. Ask the owner: " + (sign.whole ? "the whole repository is published, so pass --published when the owner agrees" : "put the ledger elsewhere (for example design/state-machines.json), or pass --published when the owner agrees") + "\n"), 1;
  const head = spawnSync("git", ["rev-parse", "--verify", "HEAD^{commit}"], { cwd: root, encoding: "utf8" });
  if (head.status !== 0) return io.err("init: the repository at " + root + " has no commit yet; commit the code first\n"), 1;
  const date = opt("--date");
  if (date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return io.err("init: --date needs YYYY-MM-DD, got " + JSON.stringify(date) + "\n"), 1;
  const ledger: J = {
    schema: "implicit-to-explicit/ledger@1",
    project: opt("--project") ?? projectName(root),
    scope: scope.trim(),
    commit: head.stdout.trim(),
    ...(date ? { updated: date } : {}),
    coverage: [],
    machines: [],
    questions: [],
  };
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, JSON.stringify(ledger, null, 2) + "\n");
  io.out("init: wrote " + file + "; run ledger next " + file + "\n");
  return 0;
}

export const COMMANDS = ["check", "pictures", "runs", "report", "page", "all", "changed", "outline", "answer", "scaffold", "try", "next", "show", "list", "areas", "note", "init", "merge", "conform", "set"];

export async function main(argv: string[], tools: Tools, io: Io): Promise<number> {
  const [cmd, file, ...rest] = argv;
  const flags = new Set(rest.filter((x) => x.startsWith("--")));
  const mi = rest.indexOf("--machine");
  const only = mi >= 0 ? rest[mi + 1] : null;
  const known = COMMANDS;
  if (!known.includes(cmd) || !file) {
    // conform keeps exit 1 for a transition that is not a step of the model
    io.err("Usage: ledger <" + known.join("|") + "> FILE [--json] [--done] [--machine ID] [--lines]\n       ledger outline FILE MACHINE/LEAD\n       ledger answer FILE QUESTION (--option ID | --text TEXT | --keep)\n       ledger init FILE --scope TEXT [--project NAME] [--date YYYY-MM-DD] [--published]\n       ledger init PART --from FILE --machine ID [--machine ID]...\n       ledger merge FILE PART...\n       ledger set FILE PATH (VALUE | @FILE | --delete)\n       ledger conform FILE --machine ID --xstate MODULE[#EXPORT]\n");
    return cmd === "conform" ? 2 : 1;
  }
  if (mi >= 0 && (only === undefined || only === null || only.startsWith("--"))) {
    io.err("ledger: --machine needs an id\n");
    return cmd === "conform" ? 2 : 1;
  }
  if (cmd === "init") return rest.includes("--from") ? initFromCmd(file, rest, tools, io) : initCmd(file, rest, io);
  if (cmd === "merge") return mergeCmd(file, rest, tools, io);
  if (cmd === "next" && !fs.existsSync(file)) {
    io.out("Next: no ledger at " + file + "\nRun ledger init " + file + " --scope TEXT to write the first ledger (TEXT says in plain words what part of the code this run covers and what it leaves out), then run ledger next " + file + " again.\n");
    return 0;
  }
  let l: Loaded;
  try {
    l = load(file, tools);
  } catch (e) {
    io.err("ledger " + cmd + " " + file + ": " + (e as Error).message + "\n");
    // conform keeps exit 1 for a transition that is not a step of the model
    return cmd === "conform" ? 2 : 1;
  }
  // a ledger that is not JSON: check lists it as its error; every other command names it and stops
  const notJson = l.findings.errors.find((e) => e.path === "$" && e.message.startsWith("$: not JSON"));
  if (notJson && cmd !== "check") {
    io.err("ledger " + cmd + " " + file + ": " + notJson.message.slice(3) + ". Do not write the ledger whole: change one part with ledger set\n");
    return cmd === "conform" ? 2 : 1;
  }
  if (l.ledger?.partSource !== undefined) {
    if (l.added?.length) {
      const tests = replayPaths(l.ledger);
      for (const name of l.added) if (!tests.has(name))
        l.findings.errors.push({ rule: 1, path: "partFiles", message: "partFiles: new file in covered source: " + JSON.stringify(name) + "; return the new area or record its replay" });
    }
    if (["answer", "pictures", "page", "report", "all"].includes(cmd))
      return io.err(cmd + ": " + file + " is a part; run this on the main ledger only\n"), 1;
    const mismatch = l.findings.errors.find((e) => e.path === "partSource" || e.path === "partReplays");
    if (mismatch && ["set", "scaffold", "runs", "try"].includes(cmd))
      return io.err(cmd + ": " + mismatch.message + "\n"), 1;
  }
  if (cmd === "set") return setCmd(l, rest, tools, io);
  if (cmd === "check") {
    printFindings(l.findings, io, flags.has("--json"));
    if (l.findings.errors.length) return 1;
    return flags.has("--done") && l.findings.open.length ? 2 : 0;
  }
  if (cmd === "pictures") return pictures(l, tools, io);
  if (cmd === "runs") return runs(l, tools, io, only ?? null);
  if (cmd === "report") return report(l, io);
  if (cmd === "page") return page(l, tools, io);
  if (cmd === "changed") return changed(l, io, flags.has("--lines"));
  if (cmd === "try") {
    const n = (flag: string, d: number) => {
      const i = rest.indexOf(flag);
      if (i < 0) return d;
      const v = Number(rest[i + 1]);
      if (!Number.isInteger(v) || v < (flag === "--seed" ? 0 : 1)) throw new Error("try: " + flag + " needs a whole number, got " + JSON.stringify(rest[i + 1]));
      return v;
    };
    try {
      return await tryCmd(l, tools, io, only ?? null, n("--runs", 1000), n("--seed", 0));
    } catch (e) {
      return io.err((e as Error).message + "\n"), e instanceof EngineRefused ? 2 : 1;
    }
  }
  if (cmd === "conform") {
    // exit 2 for every reason the check cannot run, so that exit 1 means only: a transition is not a step of the model
    const xi = rest.indexOf("--xstate");
    const module = xi >= 0 ? rest[xi + 1] : undefined;
    if (only === null || module === undefined || module.startsWith("--")) return io.err("conform: write ledger conform FILE --machine ID --xstate MODULE[#EXPORT]\n"), 2;
    if (l.findings.errors.length) {
      printFindings({ errors: l.findings.errors, open: [] }, io, false);
      return io.err("conform: the ledger has " + l.findings.errors.length + " errors; run check\n"), 2;
    }
    return conformCmd({ ledger: l.ledger, root: l.root, machine: only, module, engine: (folder) => everystateCommand(folder, "conform") }, io);
  }
  if (cmd === "scaffold") return scaffoldCmd(l, io, rest[0]);
  if (cmd === "outline") return outlineCmd(l, io, rest.find((x) => !x.startsWith("--")), flags.has("--fast-check"));
  if (cmd === "note") {
    const rel = path.relative(l.root, l.file).split(path.sep).join("/");
    io.out("- State machines: " + rel + " is the ledger of this project's state machines (skill implicit-to-explicit). After you edit code that a machine cites, run that skill's scripts/ledger changed " + rel + " and trace again each machine it names, before you move the ledger's commit.\n");
    return 0;
  }
  if (cmd === "areas") {
    if (!tools.listFiles) return io.err("areas: needs git\n"), 1;
    try {
      for (const c of l.ledger.coverage ?? []) {
        const files = tools.listFiles(l.root, l.ledger.commit, c.area);
        const n = files.filter((f) => !isTestFile(f)).length;
        io.out(c.area + ": " + (files.length === 0 ? "not at the commit" : n + " non-test files") + (c.files !== n ? " (the ledger says " + c.files + ")" : "") + "\n");
      }
    } catch (e) {
      return io.err("areas: " + (e as Error).message + "\n"), 1;
    }
    return 0;
  }
  if (cmd === "show") {
    const id = rest.find((x) => !x.startsWith("--"));
    try {
      const p = part(l.ledger, id ?? "");
      io.out(flags.has("--json") ? JSON.stringify(p.value, null, 2) + "\n" : partText(p.kind, p.value));
      return 0;
    } catch (e) {
      return io.err((e as Error).message + "\n"), 1;
    }
  }
  if (cmd === "list") {
    const rs = rows(l.ledger, l.findings, flags.has("--open"));
    io.out(flags.has("--json") ? JSON.stringify(rs, null, 2) + "\n" : rs.map((r) => rowText(r) + "\n").join(""));
    return 0;
  }
  if (cmd === "next") {
    const n = next(l.ledger, l.findings, file);
    io.out(flags.has("--json") ? JSON.stringify(n, null, 2) + "\n" : nextText(n));
    return 0;
  }
  if (cmd === "answer") return answerCmd(l, io, rest);
  // all: each step reloads the ledger, so that it sees what the step before wrote
  if (l.findings.errors.length) {
    printFindings(l.findings, io, false);
    return 1;
  }
  for (const step of ["pictures", "runs", "report", "page"]) {
    const code = await main([step, file], tools, io);
    if (code !== 0) return code;
  }
  // all exits 0 also with open work: the report and the page show it, and the run is not done
  const open = load(file, tools).findings.open.length;
  io.out("all: wrote the report and the page; " + (open ? open + " items are still open: ledger check " + file + " --done lists them\n" : "nothing is open\n"));
  return 0;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2), realTools, { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) }).then(
    (code) => process.exit(code),
    (e) => {
      process.stderr.write("ledger: " + ((e as Error).stack ?? String(e)) + "\n");
      process.exit(1);
    },
  );
}
