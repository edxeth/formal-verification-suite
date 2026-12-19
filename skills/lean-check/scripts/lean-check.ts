// lean-check: tie a Lean model and its claims to one pure function of a project. Layout: ../references/layout.md
import { spawn, spawnSync, type SpawnSyncReturns } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  approvalOf, checkManifest, checkSource, checkSources, compareOutputs, type Command, type Difference, duplicateShortNames, exitCode, generateRunner,
  fold, hashLines, isLeanVersion, leanExe, type Manifest, moduleOfPath, type Outcome, outputLines, pathOfModule, SetupError, sha256, shortName,
  type Range, type Source, statementHash, SUPPORTED_LEAN, supportedToolchain, type Target,
} from "./core.ts";
import { type Snapshot, withSnapshot } from "./snapshot.ts";

const SHOWN_DIFFERENCES = 5;
const root = process.cwd();
const liveDir = join(root, "lean-check", "lean");
const leanFile = (dir: string, file: string) => join(dir, relative(liveDir, join(root, file)));
const manifestPath = join(root, "lean-check", "manifest.json");
const here = dirname(fileURLToPath(import.meta.url));
// Fork (reviews of 2026-12-18): started by launch.mjs, which tells these codes from a runtime's own exit 1 and
// turns them back into 0, 1 and 2. Children (statechart) do not inherit the mark.
const launched = process.env.LEAN_CHECK_LAUNCHER === "1";
delete process.env.LEAN_CHECK_LAUNCHER;
// Review F16 of 2026-12-18, round 3: the folder statechart must run Lake in, set for the statechart this file starts
// (statechartRun) and never read here, so that lean-check's own questions to statechart's setup are not bound by it.
delete process.env.STATECHART_LEAN_RUN_DIR;
const commandEnv = { ...process.env };
const exitAs = (code: number) => (launched && code >= 0 && code <= 2 ? 100 + code : code);
const statechart = resolve(here, "../../statechart/scripts/statechart");
const inspector = join(here, "Inspect.lean");

type Item = { outcome: Outcome; text: string };
const ok = (text: string): Item => ({ outcome: "ok", text });
const finding = (text: string): Item => ({ outcome: "finding", text });

/** Every file-system error becomes a setup error naming the operation and the path. */
function fsDo<T>(op: string, path: string, f: () => T): T {
  try {
    return f();
  } catch (e) {
    throw new SetupError(`${op} ${path}: ${(e as NodeJS.ErrnoException).code ?? ""} ${(e as Error).message}`.trim());
  }
}
const readText = (op: string, path: string) => fsDo(op, path, () => fs.readFileSync(path, "utf8"));
const writeText = (op: string, path: string, text: string) => fsDo(op, path, () => fs.writeFileSync(path, text));

function loadRaw(): Record<string, unknown> {
  if (!fs.existsSync(manifestPath)) throw new SetupError(`read manifest: no lean-check/manifest.json in ${root}`);
  const text = readText("read manifest", manifestPath);
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new SetupError(`read lean-check/manifest.json: not JSON: ${(e as Error).message}`);
  }
}
const loadManifest = (): Manifest => checkManifest(loadRaw());
const saveManifest = (m: unknown) => writeText("write manifest", manifestPath, `${JSON.stringify(m, null, 2)}\n`);

function targetOf(m: Manifest, name: string | undefined, op: string): Target {
  if (!name) throw new SetupError(`${op}: missing TARGET`);
  const t = m.targets[name];
  if (!t) throw new SetupError(`${op}: unknown target ${JSON.stringify(name)} (known: ${Object.keys(m.targets).join(", ") || "none"})`);
  return t;
}

/**
 * Runs a command; a missing command, a signal or a non-zero exit stops the tool.
 * The input goes to the command as a regular file: with spawnSync's `input` (a pipe), a command that reads
 * stdin with readFileSync(0) hung now and then (macOS, Node 24, about 1 in 80 runs under load).
 */
function run(cmd: Command, who: string, input = "", cwd = root): string {
  const dir = fsDo("make temporary folder", tmpdir(), () => fs.mkdtempSync(join(tmpdir(), "lean-check-input-")));
  const file = join(dir, "input");
  fsDo("write command input", file, () => fs.writeFileSync(file, input));
  const fd = fsDo("open command input", file, () => fs.openSync(file, "r"));
  let res: SpawnSyncReturns<string>;
  try {
    res = spawnSync(cmd[0], cmd.slice(1), { cwd, env: cwd === root ? commandEnv : process.env, stdio: [fd, "pipe", "pipe"], encoding: "utf8", maxBuffer: 1 << 30 });
  } finally {
    fs.closeSync(fd);
    fs.rmSync(dir, { recursive: true, force: true });
  }
  if (res.error) {
    const code = (res.error as NodeJS.ErrnoException).code;
    throw new SetupError(code === "ENOENT" ? `run ${who}: command not found: ${cmd[0]}` : `run ${who}: ${res.error.message}`);
  }
  if (res.status !== 0) {
    const tail = (res.stderr || res.stdout || "").trim().split("\n").slice(-20).join("\n");
    throw new SetupError(`run ${who}: ${JSON.stringify(cmd)} ${res.signal ? `killed by ${res.signal}` : `exited ${res.status}`}${tail ? `:\n${tail}` : ""}`);
  }
  return res.stdout;
}

// ---- Lean

/** What lean-check uses of statechart's Lean mode (statechart/scripts/lean/): its refusals and how it finds Lean. */
type StatechartLean = {
  REDIRECTING_VARIABLES: readonly string[];
  checkLeanSetup: (input: { file: string; env: NodeJS.ProcessEnv }) => Promise<{ ok: true } | { ok: false; reason: string }>;
  prepareLean: (input: { file: string }) => Promise<{
    setup: { runDir: string; hasLakefile: boolean };
    toolchain: { lean: string; version: string; lake: string };
    lakeLean: string | undefined;
  }>;
};
let statechartLean: StatechartLean | undefined;
/** Loads statechart's Lean setup; every command that runs Lean needs it, so a missing statechart stops them with exit 2. */
async function loadStatechartLean(): Promise<StatechartLean> {
  const dir = join(dirname(statechart), "lean");
  try {
    const [setup, run] = await Promise.all([import(pathToFileURL(join(dir, "setup.ts")).href), import(pathToFileURL(join(dir, "run.ts")).href)]);
    if (!Array.isArray(setup.REDIRECTING_VARIABLES) || typeof setup.checkLeanSetup !== "function" || typeof run.prepareLean !== "function")
      throw new Error("REDIRECTING_VARIABLES, checkLeanSetup or prepareLean missing");
    statechartLean = { REDIRECTING_VARIABLES: setup.REDIRECTING_VARIABLES, checkLeanSetup: setup.checkLeanSetup, prepareLean: run.prepareLean };
    return statechartLean;
  } catch (e) {
    throw new SetupError(`load statechart's Lean setup from ${dir}: ${(e as Error).message}`);
  }
}

/**
 * The project's Lean: the supported version lean-check/lean/lean-toolchain names. lake started in lean-check/lean (where
 * elan reads that file, as for every lake lean-check runs) must be exactly it, and so must the Lean that this lake
 * builds, runs and inspects with: LEAN_SYSROOT, LEAN or LAKE_OVERRIDE_LEAN can make Lake use another Lean than its own
 * (review F1 of 2026-12-18), so lean-check asks Lake (`lake env` in an empty folder, which loads no package) and runs
 * that Lean's --version. Returns that Lean's path, which inspect runs, and keeps lake --version for the audit key.
 */
let lakeVersion: string | undefined;
/** The programs that run Inspect, which computes the closure key (requireLean): see leanRun. */
let inspectPrograms: { pathLake: string; lake: string | undefined; lean: string } | undefined;
/** The file that spawn runs for CMD from DIR: the first executable regular file on PATH (relative entries from DIR). */
function onPath(cmd: string, dir: string): string {
  for (const entry of (process.env.PATH ?? "").split(":")) {
    const file = resolve(dir, entry || ".", cmd);
    try {
      if (fs.statSync(file).isFile()) { fs.accessSync(file, fs.constants.X_OK); return file; }
    } catch { /* not this entry */ }
  }
  throw new SetupError(`find Lean: no ${cmd} on PATH from ${dir}`);
}
function requireLean(leanDir: string): string {
  // Review F7 of 2026-12-18: LEAN_GITHASH made Lake keep a runner another Lean built. The variables statechart refuses
  // change which Lean Lake uses or which build artifacts it trusts, for lean-check's builds as for statechart's.
  for (const name of (statechartLean as StatechartLean).REDIRECTING_VARIABLES)
    if (process.env[name] !== undefined)
      throw new SetupError(`find Lean: ${name} is set; it changes which Lean Lake uses or which build artifacts Lake trusts, so nothing was checked. Unset it.`);
  const file = join(leanDir, "lean-toolchain");
  if (!fs.existsSync(file)) throw new SetupError(`find Lean: lean-check/lean/lean-toolchain is missing; write leanprover/lean4:v${SUPPORTED_LEAN[0]} there`);
  const version = supportedToolchain(readText("read lean-toolchain", file), "lean-check/lean/lean-toolchain");
  const probe = (cmd: string, args: string[], what: string) => {
    const res = spawnSync(cmd, args, { cwd: leanDir, encoding: "utf8" });
    if (res.error) throw new SetupError(`find Lean: cannot run ${what} (lean-check/lean/lean-toolchain names Lean v${version}; elan runs it): ${res.error.message}`);
    return res;
  };
  const lake = probe("lake", ["--version"], "lake");
  if (lake.status !== 0 || !isLeanVersion(lake.stdout, version))
    throw new SetupError(`find Lean: lake --version in lean-check/lean says ${JSON.stringify((lake.stdout || lake.stderr).trim())}, but lean-check/lean/lean-toolchain names v${version}`);
  lakeVersion = lake.stdout.trim();
  const empty = fsDo("make temporary folder", tmpdir(), () => fs.mkdtempSync(join(tmpdir(), "lean-check-lake-env-")));
  let env: SpawnSyncReturns<string>;
  try {
    env = probe("lake", ["--dir", empty, "env"], "lake env");
  } finally {
    fs.rmSync(empty, { recursive: true, force: true });
  }
  const lean = /^LEAN=(.*)$/m.exec(env.stdout)?.[1];
  if (env.status !== 0 || !lean)
    throw new SetupError(`find Lean: lake env in lean-check/lean names no Lean: ${JSON.stringify((env.stderr || env.stdout).trim().slice(0, 300))}`);
  const res = probe(lean, ["--version"], `the Lean lake uses (${lean})`);
  if (res.status !== 0 || !isLeanVersion(res.stdout, version))
    throw new SetupError(`find Lean: lake in lean-check/lean uses ${lean}, whose --version says ${JSON.stringify((res.stdout || res.stderr).trim())}, but lean-check/lean/lean-toolchain names v${version}`);
  inspectPrograms = { pathLake: onPath("lake", leanDir), lake: /^LAKE=(.*)$/m.exec(env.stdout)?.[1], lean: resolve(leanDir, lean) };
  return lean;
}

/** lake build in lean-check/lean; a failed build is a finding, a missing lake a setup error. */
function lakeBuild(leanDir: string, targets: string[], label: string): Item {
  return builtItem(spawnSync("lake", ["build", ...targets], { cwd: leanDir, encoding: "utf8", maxBuffer: 1 << 30 }), targets, label);
}
/** lakeBuild that lets other work go on meanwhile: check asks statechart's Lean setup (leanRun) during its first build. */
function lakeBuildAsync(leanDir: string, targets: string[], label: string): Promise<Item> {
  return new Promise((done, fail) => {
    const child = spawn("lake", ["build", ...targets], { cwd: leanDir, stdio: ["ignore", "pipe", "pipe"] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let error: Error | undefined;
    child.stdout.on("data", (c: Buffer) => out.push(c));
    child.stderr.on("data", (c: Buffer) => err.push(c));
    child.on("error", (e) => { error = e; });
    child.on("close", (status, signal) => {
      try {
        done(builtItem({ status, signal, error, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8") }, targets, label));
      } catch (e) { fail(e); }
    });
  });
}
function builtItem(res: { status: number | null; signal: NodeJS.Signals | null; error?: Error; stdout: string; stderr: string }, targets: string[], label: string): Item {
  if (res.error) throw new SetupError(`build: cannot run lake in lean-check/lean: ${res.error.message}`);
  if (res.status !== 0) {
    const tail = `${res.stdout}\n${res.stderr}`.trim().split("\n").filter((l) => /error/i.test(l)).slice(0, 15).join("\n    ");
    return finding(`Lean build failed: lake build ${targets.join(" ")} exited ${res.status}\n    ${tail}`);
  }
  return ok(label);
}

type Runner = { module: string; file: string };
function runnerOf(t: Target, leanDir: string): Runner {
  const lakefile = join(leanDir, "lakefile.toml");
  if (!fs.existsSync(lakefile)) throw new SetupError(`find model runner: lean-check/lean/lakefile.toml not found (lean-check reads lakefile.toml only)`);
  if (fs.existsSync(join(leanDir, "lakefile.lean"))) throw new SetupError(`find model runner: lean-check/lean/lakefile.lean exists; lean-check reads lakefile.toml only, so remove lakefile.lean`);
  const exe = leanExe(readText("read lakefile", lakefile), t.model.runner);
  if (!exe) throw new SetupError(`find model runner: no [[lean_exe]] named ${JSON.stringify(t.model.runner)} with a root in lean-check/lean/lakefile.toml`);
  return { module: exe.root, file: pathOfModule(exe.root) };
}

/** The runner lean-check generates for a target, and whether the file on disk is exactly that. */
function runnerState(name: string, t: Target, leanDir: string): { runner: Runner; text: string; same: boolean } {
  const runner = runnerOf(t, leanDir);
  const text = generateRunner(name, t);
  const p = leanFile(leanDir, runner.file);
  return { runner, text, same: fs.existsSync(p) && readText("read runner", p) === text };
}

/** Runs the model runner through lake, which builds it first and knows where the build folder is. */
const runModel = (leanDir: string, name: string, t: Target, args: string[], stdin: string, who: string) =>
  outputLines(run(["lake", "exe", t.model.runner, ...args], `${name} ${who}`, stdin, leanDir));

/** Builds the model runner itself, so that compare never runs a stale binary. */
function buildRunner(name: string, t: Target, leanDir: string): Item {
  return lakeBuild(leanDir, [t.model.runner], `${name}: model runner ${t.model.runner} built`);
}

type Companion = { name: string; expected: string; present: boolean; matches: boolean };
type LeanTheorem = {
  name: string; line: number; endLine: number; key: string; doc: string | null; statement: string; explicit: string; claim: boolean;
  mentionsModel?: boolean; witness?: ({ needed: false } | ({ needed: true } & Companion)); rejects?: Companion & { wrong: string[] };
};
type Facts = {
  /** The spec's text before the build, set by inspect, not by Inspect.lean. */
  specText: string;
  theorems: LeanTheorem[]; wrongFunctions: string[]; wrongMissing: string[]; unsafe: { name: string; kind: string }[];
  axioms: { name: string; axioms: string[] }[]; json: string[]; csimp: string[];
};

function specModule(t: Target): string {
  const mod = moduleOfPath(t.spec);
  if (!mod) throw new SetupError(`find spec module: ${t.spec} is not a .lean file under lean-check/lean/`);
  return mod;
}

/** What Lean elaborated for a target: built first, then read by Inspect.lean. */
function inspect(name: string, t: Target, lean: string, leanDir: string): Facts | Item {
  const spec = specModule(t);
  const runner = runnerOf(t, leanDir);
  const specText = readText("read spec", leanFile(leanDir, t.spec));
  const b = lakeBuild(leanDir, [spec, t.model.wrongModule, runner.module, t.model.runner], `${name}: spec, wrong versions and runner build`);
  if (b.outcome !== "ok") return b;
  if (!fs.existsSync(inspector)) throw new SetupError(`inspect: ${inspector} not found`);
  const mapped = Object.values(t.wrong).map((w) => w.lean);
  const out = run(["lake", "env", lean, "--run", inspector, spec, runner.module, t.model.wrongModule, t.model.function, ...mapped], `${name} Inspect.lean`, "", leanDir);
  let facts: Facts & { format?: string; initializers?: string[] };
  try {
    facts = JSON.parse(out.trim().split("\n").pop() ?? "");
    if (facts.format !== "lean-check-inspect" || !Array.isArray(facts.initializers)) throw new Error("not lean-check-inspect output");
    if (facts.initializers.length === 0 && (!Array.isArray(facts.theorems) || !Array.isArray(facts.axioms) || !Array.isArray(facts.json) || !Array.isArray(facts.csimp)))
      throw new Error("theorems, axioms, json or csimp missing");
    if (facts.initializers.length === 0 && !facts.theorems.every((th) => typeof th.key === "string" && Number.isInteger(th.endLine)))
      throw new Error("a theorem without key or endLine");
  } catch (e) {
    throw new SetupError(`inspect ${name}: Inspect.lean printed no valid JSON (${(e as Error).message}): ${out.slice(0, 300)}`);
  }
  // An initializer runs in the runner before main, and in Inspect too, so Inspect stopped before running any.
  if (facts.initializers.length > 0)
    return finding(`${name}: ${facts.initializers.join(", ")} ${facts.initializers.length === 1 ? "is an initialize declaration" : "are initialize declarations"} outside the Lean toolchain; the runner would run it before main (remove it)`);
  const dup = duplicateShortNames(claimsOf(facts).map((c) => c.name));
  if (dup.length > 0) throw new SetupError(`inspect ${name}: claims share the short name ${dup.join(", ")}; approvals are keyed by short name, so rename one`);
  const dupAll = duplicateShortNames(facts.theorems.map((th) => th.name));
  if (dupAll.length > 0) throw new SetupError(`inspect ${name}: theorems share the short name ${dupAll.join(", ")}; audit verdicts and folders are keyed by short name, so rename one`);
  return { ...facts, specText };
}
const isFacts = (x: Facts | Item): x is Facts => "theorems" in x;

// ---- drift and pin

/** The pinned ranges of a target: its source, then each range the model copies. */
const ranges = (s: Source): [string, Range][] => [["source", s], ...(s.also ?? []).map((r): [string, Range] => ["copied", r])];

function drift(name: string, t: { source: Source }): Item[] {
  return ranges(t.source).map(([kind, r]) => {
    const where = `${r.file}:${r.from}-${r.to}`;
    if (!r.sha256) return finding(`${name}: ${kind} lines ${where} are not pinned (run pin ${name})`);
    const p = join(root, r.file);
    if (!fs.existsSync(p)) return finding(`${name}: ${kind} file ${r.file} is gone`);
    const now = hashLines(readText(`read ${kind} file`, p), r.from, r.to);
    if (now !== r.sha256) return finding(`${name}: ${kind} lines ${where} changed since pin`);
    return ok(`${name}: ${kind} lines ${where} unchanged`);
  });
}

// ---- compare

function showDiffs(diffs: Difference[], realLabel: string): string {
  return diffs.slice(0, SHOWN_DIFFERENCES)
    .map((d) => `    case ${d.index + 1}: input ${d.input}\n      ${realLabel}: ${d.real}\n      model: ${d.model}`).join("\n");
}

function compare(name: string, t: Target, inspected?: Snapshot): Item[] {
  const leanDir = inspected?.dir ?? liveDir;
  const rs = runnerState(name, t, leanDir);
  if (!rs.same) return [finding(`${name}: ${rs.runner.file} is not the generated runner (run lean-check runner ${name}; edit the model, not the runner)`)];
  // check already built this exact runner in inspect; standalone compare has not.
  if (!inspected) {
    const built = buildRunner(name, t, leanDir);
    if (built.outcome !== "ok") return [built];
  }
  const inputs = outputLines(run(t.generator, `${name} generator`));
  if (inputs.length === 0) throw new SetupError(`run ${name} generator: printed no inputs`);
  for (const [i, line] of inputs.entries()) {
    try { JSON.parse(line); } catch { throw new SetupError(`${name} generator: line ${i + 1} is not JSON: ${JSON.stringify(line.slice(0, 200))}`); }
  }
  const stdin = `${inputs.join("\n")}\n`;
  const modelLines = runModel(leanDir, name, t, [], stdin, `model runner ${t.model.runner}`);
  const realLines = outputLines(run(t.real, `${name} real code`, stdin));
  const items: Item[] = [];
  const diffs = compareOutputs(inputs, realLines, modelLines, `${name} real code`, `${name} model`);
  items.push(diffs.length === 0
    ? ok(`compare: ${inputs.length} cases, no difference`)
    : finding(`${name}: model and real code differ on ${diffs.length} of ${inputs.length} cases\n${showDiffs(diffs, "real")}`));
  for (const [wname, w] of Object.entries(t.wrong)) {
    const wrongLines = outputLines(run(w.real, `${name} wrong version ${wname}`, stdin));
    const leanLines = runModel(leanDir, name, t, [wname], stdin, `wrong version ${wname} in Lean (${w.lean})`);
    const agree = compareOutputs(inputs, wrongLines, leanLines, `${name} wrong version ${wname}`, `${name} wrong version ${wname} in Lean`);
    items.push(agree.length === 0
      ? ok(`wrong version ${wname}: real command and ${shortName(w.lean)} agree on ${inputs.length} cases`)
      : finding(`${name}: wrong version ${wname}: real command and Lean function ${w.lean} differ on ${agree.length} of ${inputs.length} cases\n${showDiffs(agree, "real wrong")}`));
    const wd = compareOutputs(inputs, wrongLines, modelLines, `${name} wrong version ${wname}`, `${name} model`);
    items.push(wd.length > 0
      ? ok(`wrong version ${wname}: ${wd.length} of ${inputs.length} cases differ from the model`)
      : finding(`${name}: wrong version ${wname} survived: no case tells it from the model`));
  }
  return items;
}

// ---- statements and the facts Lean reports

const claimsOf = (f: Facts) => f.theorems.filter((x) => x.claim);

function factItems(name: string, t: Target, f: Facts): Item[] {
  const items: Item[] = [];
  const claims = claimsOf(f);
  if (claims.length === 0) items.push(finding(`${name}: ${t.spec} holds no claim`));
  const model = t.model.function;
  for (const c of claims) {
    const s = shortName(c.name);
    if (!c.doc) items.push(finding(`${name}: claim ${s} has no sentence (doc comment)`));
    const a = approvalOf(c.name, c.doc ?? "", c.explicit, t.approved);
    if (a === "approved") items.push(ok(`claim ${s}: approved by ${t.approved[s].by} on ${t.approved[s].date}`));
    else if (a === "changed") items.push(finding(`${name}: claim ${s} changed after approval`));
    else items.push(finding(`${name}: claim ${s} is awaiting approval`));
    if (!c.mentionsModel) items.push(finding(`${name}: claim ${s} does not mention the model function ${model}`));
    const w = c.witness;
    if (!w || !w.needed) items.push(ok(`claim ${s} has no hypotheses: no witness needed`));
    else if (!w.present) items.push(finding(`${name}: claim ${s} has no companion ${shortName(w.name)} (expected: ${w.expected})`));
    else if (!w.matches) items.push(finding(`${name}: companion ${shortName(w.name)} does not state the derived witness: ${w.expected}`));
    else items.push(ok(`companion ${shortName(w.name)} states the derived witness`));
    const r = c.rejects;
    if (!r || !r.present) items.push(finding(`${name}: claim ${s} has no companion ${s}_rejects (expected: ${r?.expected ?? "¬ claim with a Wrong function"})`));
    else if (!r.matches) items.push(finding(`${name}: companion ${shortName(r.name)} is not "not ${s}" with ${model} replaced by a Lean function of a wrong version in the manifest; expected for example: ${r.expected}`));
    else items.push(ok(`companion ${shortName(r.name)} rejects ${r.wrong.join(", ")}`));
  }
  const present = new Set(claims.map((c) => shortName(c.name)));
  for (const k of Object.keys(t.approved)) if (!present.has(k)) items.push(finding(`${name}: approved claim ${k} is gone`));
  for (const w of f.wrongMissing) items.push(finding(`${name}: wrong function ${w} named in the manifest is not a definition of ${t.model.wrongModule}`));
  for (const u of f.unsafe) items.push(finding(`${name}: ${u.name} is ${u.kind}, and the runner, a claim or the g of an @f = @g lemma reaches it`));
  for (const a of f.axioms) items.push(finding(`${name}: theorem ${shortName(a.name)} depends on ${a.axioms.join(", ")} (only propext, Classical.choice and Quot.sound are allowed)`));
  for (const j of f.json) items.push(finding(`${name}: runner JSON: ${j}`));
  for (const c of f.csimp) items.push(finding(`${name}: ${c}`));
  return items;
}

// ---- audit

type Verdict = { verdict: "clean" | "finding" | "error"; detail: string };
type Kept = { verdict: "clean" | "finding"; detail: string };
const AUDIT_FILES = ["lemmas.mmd", "proof.mmd", "report.md"];
/** The item of a clean verdict or a finding, made by statechart now or reused. */
const auditItem = (name: string, s: string, v: Kept): Item =>
  v.verdict === "clean" ? ok(`audit ${s}: clean`)
    : finding(`${name}: audit of ${s} is not clean: ${v.detail || "see report.md"} (lean-check/audit/${name}/${s}/report.md)`);
const isKept = (v: unknown): v is Kept =>
  !!v && typeof v === "object" && ((v as Kept).verdict === "clean" || (v as Kept).verdict === "finding") && typeof (v as Kept).detail === "string";

/** SHA-256 over every file below dir (relative path and content, in sorted order), skipping the named folders. */
function treeHash(dir: string, skip: string[]): string {
  const parts: string[] = [];
  const walk = (rel: string) => {
    const entries = fsDo("list files for the audit key", join(dir, rel), () => fs.readdirSync(join(dir, rel), { withFileTypes: true }));
    for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!skip.includes(r)) walk(r); }
      else parts.push(`${r}\0${fsDo("hash file for the audit key", join(dir, r), () => createHash("sha256").update(fs.readFileSync(join(dir, r))).digest("hex"))}`);
    }
  };
  walk("");
  return sha256(parts.join("\n"));
}

/** The per-user cache folder of lean-check: verdicts and file hashes. */
const cacheDir = () => join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "lean-check");

/**
 * SHA-256 of files, cached in the per-user cache by real path with device, inode, size, mtime and ctime (nanoseconds),
 * so a toolchain's 250 MB are read once. ctime cannot be set back by the owner of a file, so a file rewritten in place
 * is read again.
 */
let hashCache: Record<string, { stat: string; sha256: string }> | undefined;
let hashCacheDirty = false;
function fileHash(real: string): string {
  const file = join(cacheDir(), "file-hashes.json");
  if (!hashCache) {
    try { hashCache = JSON.parse(fs.readFileSync(file, "utf8")); } catch { hashCache = {}; }
    if (!hashCache || typeof hashCache !== "object") hashCache = {};
  }
  const st = fsDo("stat Lean program", real, () => fs.statSync(real, { bigint: true }));
  const stat = [st.dev, st.ino, st.size, st.mtimeNs, st.ctimeNs].join(":");
  const known = hashCache[real];
  if (known && known.stat === stat && typeof known.sha256 === "string") return known.sha256;
  const h = createHash("sha256");
  const fd = fsDo("open Lean program", real, () => fs.openSync(real, "r"));
  try {
    const buf = Buffer.alloc(1 << 22);
    for (let n; (n = fs.readSync(fd, buf, 0, buf.length, null)) > 0; ) h.update(buf.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
  hashCache[real] = { stat, sha256: h.digest("hex") };
  hashCacheDirty = true;
  return hashCache[real].sha256;
}
/** Writes the file hashes learned in this run (whole, by rename; a concurrent run may win, which costs a read later). */
function saveHashCache() {
  if (!hashCache || !hashCacheDirty) return;
  const dir = cacheDir();
  fsDo("make cache folder", dir, () => fs.mkdirSync(dir, { recursive: true }));
  const tmp = join(dir, `.file-hashes-${process.pid}.json`);
  try {
    writeText("write file hashes", tmp, JSON.stringify(hashCache));
    fsDo("write file hashes", tmp, () => fs.renameSync(tmp, join(dir, "file-hashes.json")));
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  hashCacheDirty = false;
}

/**
 * The identity of a Lean program: its real path (links resolved) and the content of that file and of the shared
 * libraries in its toolchain's lib/lean (bin/lean of v4.37.1 is 9 kB; libleanshared.so holds Lean). Throws a SetupError
 * when it cannot be read.
 */
function programIdentity(program: string): { path: string; sha256: string } {
  const real = fsDo("find Lean program", program, () => fs.realpathSync.native(program));
  const lib = join(dirname(real), "..", "lib", "lean");
  const libs = fs.existsSync(lib)
    ? fsDo("list Lean libraries", lib, () => fs.readdirSync(lib)).filter((n) => /\.(so|dylib|dll)$/.test(n)).sort().map((n) => fsDo("find Lean library", join(lib, n), () => fs.realpathSync.native(join(lib, n))))
    : [];
  return { path: real, sha256: sha256([real, ...libs].map((f) => `${f}\0${fileHash(f)}`).join("\n")) };
}

function inspectIdentity() {
  if (!inspectPrograms) throw new SetupError("audit key: the Lean that runs Inspect is not known yet");
  const { pathLake, lake, lean } = inspectPrograms;
  return { pathLake: programIdentity(pathLake), lake: lake ? programIdentity(lake) : null, lean: programIdentity(lean) };
}

type LeanRun = { identity: string } | { refused: string };
/**
 * Review F4 and F8 of 2026-12-18: what statechart would run Lean with for this spec now, asked of statechart itself
 * (prepareLean: its setup checks and refusals, the Lean program that runs Extract.lean and, for a Lake package, the lake
 * that runs setup-file and the Lean that lake builds with), as one identity: each program's real path and content, and
 * the --version of the first. refused names why
 * statechart would not run, or why the identity cannot be told.
 */
async function leanRun(t: Target, leanDir: string): Promise<LeanRun> {
  try {
    // Copying a linked spec loses its real path and any elan override there. Check those pins too.
    const setup = statechartLean as StatechartLean;
    const [p, original] = await Promise.all([
      setup.prepareLean({ file: leanFile(leanDir, t.spec) }),
      setup.checkLeanSetup({ file: join(root, t.spec), env: process.env }),
    ]);
    if (!original.ok) return { refused: original.reason };
    // Review F13 of 2026-12-18: statechart runs Lake in the nearest folder above the spec with a lakefile, and reads the
    // imports from what that package builds. Only lean-check/lean is the package lean-check builds and inspects.
    if (!p.setup.hasLakefile) return { refused: `statechart finds no lakefile above ${t.spec}, so it would not read its imports from lean-check/lean` };
    if (fs.realpathSync.native(p.setup.runDir) !== fs.realpathSync.native(leanDir))
      return { refused: `statechart would run Lake for ${t.spec} in ${p.setup.runDir}, not in lean-check/lean, the package lean-check builds; remove the lakefile there` };
    return { identity: sha256(JSON.stringify({
      extract: programIdentity(p.toolchain.lean), version: p.toolchain.version, lakeLean: p.lakeLean ? programIdentity(p.lakeLean) : null,
      // Review F9 of 2026-12-18, final round: the lake that runs setup-file, which names the .olean files of the imports.
      lake: p.lakeLean ? programIdentity(p.toolchain.lake) : null,
      // And the programs that run Inspect, which computes the closure key: the lake on PATH, the lake it names in
      // lake env, and the Lean it runs Inspect with.
      inspect: inspectIdentity(),
    })) };
  } catch (e) {
    return { refused: (e as Error).message };
  }
}

/**
 * One audit key per theorem (layout.md, "Audit verdicts"). Why it is sound: statechart's verdict on a built spec comes
 * from the proof term of the theorem and of everything that term reaches (a sorry, an axiom and native code are constants
 * there), and its charts from the theorem's own source text and the file around it. The key covers all of that:
 * Inspect's `key`, a hash of every constant outside the toolchain that the theorem reaches through types, values, the
 * proofs of the lemmas it cites (a lemma turned to sorry changes it), opaque values and constructors, each as the kernel
 * has it; the theorem's own lines and doc comment; the spec file outside every
 * theorem (imports, options, notation, helpers), white space folded; the Lean programs statechart would run (leanRun);
 * lake's version; statechart's
 * scripts (its tests aside) and lean-check's, which hold the audit code. A theorem whose key is unchanged is the same
 * term over the same definitions, checked by the same code, so its verdict is the same; any other change, in another
 * theorem or in a lemma it does not reach, keeps its key. Line numbers outside the theorem and the doc comments of the
 * lemmas it draws are not in the key: a reused report.md or lemmas.mmd can show them as they were.
 */
function auditKeys(t: Target, f: Facts, specText: string, lean: string, leanDir: string): Map<string, string> {
  const lines = outputLines(specText);
  const inside = new Set<number>();
  for (const th of f.theorems) for (let l = th.line; l <= th.endLine; l++) inside.add(l);
  const common = {
    format: "lean-check-audit-key", version: 3, spec: t.spec, context: fold(lines.filter((_, i) => !inside.has(i + 1)).join("\n")),
    lean, lake: lakeVersion ?? run(["lake", "--version"], "audit key: lake --version", "", leanDir).trim(),
    statechart: treeHash(dirname(statechart), ["test"]), leanCheck: treeHash(here, []),
  };
  return new Map(f.theorems.map((th) => [th.name, sha256(JSON.stringify({
    ...common, theorem: th.name, doc: th.doc, text: lines.slice(th.line - 1, th.endLine).join("\n"), closure: th.key,
  }))]));
}

type AuditRun = { dir: string; verdict: Verdict };
/** The verdict line of statechart's report.md: after the "# theorem" heading, the verdict sentence. */
const verdictLine = (dir: string) => (fs.existsSync(join(dir, "report.md")) ? readText("read report", join(dir, "report.md")) : "")
  .split("\n").map((l) => l.trim()).find((l) => l !== "" && !l.startsWith("#")) ?? "";

/**
 * Audits theorems of the spec module with one statechart run, which elaborates the spec once for all of them (measured on
 * 21 theorems: 7 s, against 39 s for 8 statechart runs at a time and 133 s for one after another). With one theorem
 * statechart writes its files into --out; with several, one folder each, named by position, and verdicts.json.
 */
function statechartRun(t: Target, ths: LeanTheorem[], tmp: string, leanDir: string): Map<string, AuditRun> {
  const runs = new Map<string, AuditRun>();
  if (ths.length === 0) return runs;
  const out = join(tmp, "out");
  // statechart chooses its Lake folder once, when it starts; it stops with exit 2 when that is not lean-check/lean.
  const res = spawnSync(statechart, [leanFile(leanDir, t.spec), ...ths.map((th) => th.name), "--out", out], { cwd: root, encoding: "utf8", maxBuffer: 1 << 30, env: { ...process.env, STATECHART_LEAN_RUN_DIR: leanDir } });
  let exits: Record<string, unknown> = {};
  if ((res.status === 0 || res.status === 1) && ths.length > 1) {
    try { exits = JSON.parse(readText("read statechart verdicts", join(out, "verdicts.json"))); } catch (e) { if (e instanceof SetupError) throw e; }
  }
  // The error itself: statechart prints its usage text after an argument error.
  const detail = (res.error?.message ?? (res.stderr || res.stdout)).split(/\n\s*Usage:/)[0].trim().split("\n").slice(-10).join("\n");
  for (const [i, th] of ths.entries()) {
    const dir = ths.length === 1 ? out : join(out, String(i));
    const exit = ths.length === 1 ? res.status : exits[th.name];
    runs.set(th.name, {
      dir,
      verdict: (exit === 0 || exit === 1) && !fs.existsSync(join(dir, "report.md"))
        ? { verdict: "error", detail: `statechart exit ${res.status} wrote no report.md for ${th.name}` }
        : exit === 0 || exit === 1 ? { verdict: exit === 0 ? "clean" : "finding", detail: verdictLine(dir) }
        : { verdict: "error", detail: `statechart exit ${res.status}: ${detail}` },
    });
  }
  return runs;
}

/** The per-user verdict store, shared by every checkout: one folder per audit key with verdict.json and the owner's files. */
const storeDir = () => join(cacheDir(), "audit");

/** A verdict that may be reused: clean or finding (never an error), with its report.md, from dir's verdict.json. */
function readStored(dir: string): Kept | undefined {
  const file = join(dir, "verdict.json");
  if (!fs.existsSync(file) || !fs.existsSync(join(dir, "report.md"))) return undefined;
  try {
    const v = JSON.parse(readText("read stored verdict", file));
    return isKept(v) ? { verdict: v.verdict, detail: v.detail } : undefined;
  } catch (e) {
    if (e instanceof SetupError) throw e;
    return undefined;
  }
}

/** Copies the owner's files from one audit folder to another, replacing what was there. */
function copyAudit(from: string, to: string) {
  fsDo("keep audit files", to, () => {
    fs.rmSync(to, { recursive: true, force: true });
    fs.mkdirSync(to, { recursive: true });
    for (const file of AUDIT_FILES) if (fs.existsSync(join(from, file))) fs.copyFileSync(join(from, file), join(to, file));
  });
}

/** Adds a verdict to the per-user store; a key another check stored first stays as it is (the same key, the same verdict). */
function store(key: string, from: string, v: Kept) {
  const dir = storeDir();
  const dest = join(dir, key);
  if (readStored(dest)) return;
  fsDo("make verdict store", dir, () => fs.mkdirSync(dir, { recursive: true }));
  const tmp = fsDo("make temporary folder", dir, () => fs.mkdtempSync(join(dir, `.${key.slice(0, 12)}-`)));
  try {
    copyAudit(from, tmp);
    writeText("write stored verdict", join(tmp, "verdict.json"), `${JSON.stringify(v)}\n`);
    // An entry only ever appears whole, by rename. A broken one is first renamed aside, so no reader sees it half removed.
    if (fs.existsSync(dest) && !readStored(dest)) {
      const aside = `${tmp}-broken`;
      try { fs.renameSync(dest, aside); fs.rmSync(aside, { recursive: true, force: true }); } catch { /* another check moved it first */ }
    }
    try { fs.renameSync(tmp, dest); } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code !== "ENOTEMPTY" && code !== "EEXIST") throw new SetupError(`store verdict ${dest}: ${(e as Error).message}`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** No result, including a failed build or a cache hit, describes a target whose sources or pins changed. */
async function recheckInputs(name: string, t: Target, snapshot: Snapshot, results?: Map<string, AuditRun>): Promise<string> {
  const after = await leanRun(t, snapshot.dir);
  const problems: string[] = [];
  if ("refused" in after) problems.push(`statechart's setup refused the spec after the ${results ? "audit" : "build"}: ${after.refused}`);
  try {
    runnerOf(t, snapshot.dir);
    runnerOf(t, liveDir);
    if (snapshot.changed()) problems.push("Lean sources changed during verification; rerun after saving your edits");
  } catch (e) {
    if (!(e instanceof SetupError)) throw e;
    problems.push(`lean-check/lean changed during the ${results ? "audit" : "build"}: ${e.message}`);
  }
  if ("identity" in after && problems.length === 0) return after.identity;
  // Keep statechart's own diagnostic when its run and the final setup check both failed.
  if (results) for (const { verdict } of results.values()) if (verdict.verdict === "error") problems.push(verdict.detail);
  throw new SetupError(`${name}: ${[...new Set(problems)].join("\n")}`);
}

/**
 * Audits the theorems of the spec module. A theorem whose key is unchanged reuses its verdict from
 * lean-check/audit/TARGET or, in a fresh checkout, from the per-user store (a finding stays a finding; an error is never
 * kept); the others go to statechart together. Before any of that, statechart's own setup checks must accept the spec
 * (leanRun): a refusal is an error (exit 2), and no verdict is reused or kept. leanStarted is leanRun(t), started early.
 */
async function audit(name: string, t: Target, f: Facts, leanStarted: Promise<LeanRun>, snapshot: Snapshot): Promise<Item[]> {
  if (!fs.existsSync(statechart)) throw new SetupError(`audit: statechart not found at ${statechart}`);
  const outDir = join(root, "lean-check", "audit", name);
  const leanDir = snapshot.dir;
  const lean = await leanStarted;
  if ("refused" in lean) return [{ outcome: "error", text: `${name}: audit not run, and no verdict reused: ${lean.refused}` }];
  const keys = auditKeys(t, f, f.specText, lean.identity, leanDir);
  let stored: Record<string, unknown> = {};
  if (fs.existsSync(join(outDir, "verdicts.json"))) {
    try {
      const v = JSON.parse(readText("read verdicts", join(outDir, "verdicts.json")));
      if (v?.format === "lean-check-audit" && v.version === 2 && v.theorems && typeof v.theorems === "object") stored = v.theorems;
    } catch (e) {
      if (e instanceof SetupError) throw e;
    }
  }
  const restore: string[] = [];
  const verdicts: Record<string, Verdict & { key: string }> = {};
  const fresh: LeanTheorem[] = [];
  for (const th of f.theorems) {
    const s = shortName(th.name);
    const key = keys.get(th.name) as string;
    const mine = stored[s] as { key?: unknown } | undefined;
    const here = mine?.key === key && isKept(mine) && fs.existsSync(join(outDir, s, "report.md")) ? { verdict: mine.verdict, detail: mine.detail } : undefined;
    const kept = here ?? readStored(join(storeDir(), key));
    if (kept && !here) restore.push(s);
    if (kept) verdicts[s] = { ...kept, key };
    else fresh.push(th);
  }
  const reused = f.theorems.length - fresh.length;
  const tmp = fsDo("make temporary folder", tmpdir(), () => fs.mkdtempSync(join(tmpdir(), "lean-check-audit-")));
  try {
    const results = statechartRun(t, fresh, tmp, leanDir);
    const sameToolchain = (await recheckInputs(name, t, snapshot, results)) === lean.identity;
    const names = f.theorems.map((th) => shortName(th.name));
    fsDo("make audit folder", outDir, () => {
      fs.mkdirSync(outDir, { recursive: true });
      // A theorem that is gone takes its files with it.
      for (const e of fs.readdirSync(outDir, { withFileTypes: true })) if (e.isDirectory() && !names.includes(e.name)) fs.rmSync(join(outDir, e.name), { recursive: true, force: true });
    });
    for (const s of restore) copyAudit(join(storeDir(), verdicts[s].key), join(outDir, s));
    for (const th of fresh) {
      const s = shortName(th.name);
      const r = results.get(th.name) as AuditRun;
      copyAudit(r.dir, join(outDir, s));
      verdicts[s] = { ...r.verdict, key: sameToolchain && r.verdict.verdict !== "error" ? (keys.get(th.name) as string) : "" };
      if (sameToolchain && isKept(r.verdict)) store(keys.get(th.name) as string, r.dir, r.verdict);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  writeText("write verdicts", join(outDir, "verdicts.json"), `${JSON.stringify({ format: "lean-check-audit", version: 2, theorems: verdicts }, null, 2)}\n`);
  const items: Item[] = reused > 0 ? [ok(`audit: ${reused} of ${f.theorems.length} verdicts reused`)] : [];
  for (const th of f.theorems) {
    const s = shortName(th.name);
    const v = verdicts[s];
    items.push(isKept(v) ? auditItem(name, s, v) : { outcome: "error", text: `${name}: audit of ${s} failed: ${v.detail}` });
  }
  return items;
}

// ---- output

function printItems(items: Item[]) {
  for (const it of items) console.log(`  ${it.outcome === "ok" ? "ok     " : it.outcome === "finding" ? "FINDING" : "ERROR  "}  ${it.text.split("\n").join("\n  ")}`);
}

function finish(items: Item[], label: string): number {
  const code = exitCode(items.map((i) => i.outcome));
  const badItems = items.filter((i) => i.outcome !== "ok");
  console.log(code === 0 ? `${label}: everything holds` : `${label}: ${badItems.length} ${badItems.length === 1 ? "problem" : "problems"}`);
  for (const b of badItems) console.log(`- ${b.text.split("\n")[0]}`);
  return code;
}

async function check(m: Manifest, snapshot: Snapshot): Promise<number> {
  const lean = requireLean(snapshot.dir);
  // What statechart would run Lean with for each spec, asked while the package builds (statechart's probes take about
  // 0.15 s): every audit waits for its answer before it reuses anything.
  const leanRuns = new Map(Object.entries(m.targets).map(([name, t]) => [name, leanRun(t, snapshot.dir)]));
  const all: Item[] = [];
  console.log("lean-check");
  const b = await lakeBuildAsync(snapshot.dir, [], "Lean package builds");
  if (b.outcome === "ok") printItems([b]);
  all.push(b);
  for (const [name, t] of Object.entries(m.targets)) {
    console.log(`${name}: ${t.rule}`);
    const items: Item[] = drift(name, t);
    const started = leanRuns.get(name) as Promise<LeanRun>;
    const f = inspect(name, t, lean, snapshot.dir);
    if (isFacts(f)) {
      items.push(...compare(name, t, snapshot), ...factItems(name, t, f), ...(await audit(name, t, f, started, snapshot)));
    } else {
      const initial = await started;
      if ("refused" in initial) throw new SetupError(`${name}: ${initial.refused}`);
      await recheckInputs(name, t, snapshot);
      items.push(f, finding(`${name}: Lean did not build or Inspect stopped, so compare, statements and audit did not run`));
    }
    printItems(items);
    all.push(...items);
  }
  if (b.outcome !== "ok") printItems([b]);
  return finish(all, "check");
}

function factsOrStop(name: string, t: Target, op: string, leanDir = liveDir): Facts {
  const f = inspect(name, t, requireLean(leanDir), leanDir);
  if (!isFacts(f)) throw new SetupError(`${op}: ${f.text}`);
  return f;
}

const USAGE = `usage: lean-check pin TARGET | drift | runner TARGET | compare TARGET | statements TARGET [--json] | approve TARGET THEOREM --by NAME | audit TARGET | check
Run from the project root, which holds lean-check/manifest.json.`;

async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  if (cmd === "check" || cmd === "audit") {
    // Relative program paths belong to the original package, not the temporary copy.
    if (process.env.PATH) process.env.PATH = process.env.PATH.split(":").map(p => resolve(liveDir, p)).join(":");
    // Lake otherwise appends inherited paths to its package's own search paths.
    delete process.env.LEAN_PATH;
    delete process.env.LEAN_SRC_PATH;
  }
  if (["compare", "statements", "approve", "audit", "check"].includes(cmd)) await loadStatechartLean();
  const args = (n: number, flags: string[] = [], valued: string[] = []) => {
    const pos: string[] = [];
    const opts: Record<string, string | true> = {};
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i];
      if (valued.includes(a)) {
        const v = rest[++i];
        if (v === undefined || v.trim() === "") throw new SetupError(`${cmd}: ${a} needs a value\n${USAGE}`);
        opts[a] = v;
      } else if (flags.includes(a)) opts[a] = true;
      else if (a.startsWith("-")) throw new SetupError(`${cmd}: unknown option ${a}\n${USAGE}`);
      else pos.push(a);
    }
    if (pos.length !== n) throw new SetupError(`${cmd}: expected ${n} argument(s), got ${JSON.stringify(pos)}\n${USAGE}`);
    return { pos, opts };
  };
  switch (cmd) {
    case "pin": {
      const { pos: [name] } = args(1);
      const raw = loadRaw();
      const pinned = ranges(checkSource(raw, name)).map(([, r]) => {
        const h = hashLines(readText("pin: read source", join(root, r.file)), r.from, r.to);
        if (!h) throw new SetupError(`pin: lines ${r.from}-${r.to} are not inside ${r.file}`);
        r.sha256 = h;
        return `pinned ${name}: ${r.file}:${r.from}-${r.to} sha256 ${h}`;
      });
      saveManifest(raw);
      console.log(pinned.join("\n"));
      return 0;
    }
    case "drift": {
      args(0);
      // Only the sources: drift runs right after step 1, before the rest of the manifest exists.
      const items = Object.entries(checkSources(loadRaw())).flatMap(([n, source]) => drift(n, { source }));
      printItems(items);
      return finish(items, "drift");
    }
    case "runner": {
      const { pos: [name] } = args(1);
      const t = targetOf(loadManifest(), name, "runner");
      const rs = runnerState(name, t, liveDir);
      writeText("write runner", join(root, rs.runner.file), rs.text);
      console.log(`wrote ${rs.runner.file}: runs ${t.model.function} and ${Object.keys(t.wrong).length} wrong version(s)`);
      return 0;
    }
    case "compare": {
      const { pos: [name] } = args(1);
      const t = targetOf(loadManifest(), name, "compare");
      requireLean(liveDir);
      const items = compare(name, t);
      printItems(items);
      return finish(items, "compare");
    }
    case "statements": {
      const { pos: [name], opts } = args(1, ["--json"]);
      const t = targetOf(loadManifest(), name, "statements");
      const f = factsOrStop(name, t, "statements");
      const rows = claimsOf(f).map((c) => {
        const rec = t.approved[shortName(c.name)];
        return {
          theorem: shortName(c.name), sentence: c.doc, statement: c.statement, line: c.line,
          approval: approvalOf(c.name, c.doc ?? "", c.explicit, t.approved), approvedBy: rec?.by ?? null, approvedOn: rec?.date ?? null,
        };
      });
      if (opts["--json"]) console.log(JSON.stringify(rows, null, 2));
      else for (const r of rows) console.log(`${r.theorem} (line ${r.line}) [${r.approval}${r.approvedBy ? ` by ${r.approvedBy} on ${r.approvedOn}` : ""}]\n  ${r.sentence === null ? "(no sentence)" : fold(r.sentence)}\n  ${r.statement}\n`);
      return 0;
    }
    case "approve": {
      const { pos: [name, theorem], opts } = args(2, [], ["--by"]);
      if (!opts["--by"]) throw new SetupError(`approve: --by NAME is missing (the person who said yes)\n${USAGE}`);
      const m = loadManifest();
      const t = targetOf(m, name, "approve");
      const f = factsOrStop(name, t, "approve");
      const th = claimsOf(f).find((x) => shortName(x.name) === theorem || x.name === theorem);
      if (!th) throw new SetupError(`approve: no claim ${JSON.stringify(theorem)} in ${t.spec}`);
      if (!th.doc) throw new SetupError(`approve: claim ${theorem} has no sentence (doc comment) to approve`);
      t.approved[shortName(th.name)] = { hash: statementHash(th.doc, th.explicit), by: String(opts["--by"]), date: new Date().toISOString().slice(0, 10) };
      saveManifest(m);
      console.log(`approved ${name} ${shortName(th.name)} by ${opts["--by"]}: ${th.doc}`);
      return 0;
    }
    case "audit": {
      const { pos: [name] } = args(1);
      const t = targetOf(loadManifest(), name, "audit");
      const items = await withSnapshot(liveDir, snapshot =>
        audit(name, t, factsOrStop(name, t, "audit", snapshot.dir), leanRun(t, snapshot.dir), snapshot));
      printItems(items);
      console.log(`charts and reports: lean-check/audit/${name}/`);
      return finish(items, "audit");
    }
    case "check": {
      args(0);
      const manifest = loadManifest();
      return withSnapshot(liveDir, snapshot => check(manifest, snapshot));
    }
    default:
      throw new SetupError(cmd ? `unknown command ${JSON.stringify(cmd)}\n${USAGE}` : USAGE);
  }
}

let code: number;
try {
  code = await main(process.argv.slice(2));
} catch (e) {
  // Exit 1 means a finding and nothing else: every error is exit 2.
  console.error(`lean-check: ${e instanceof SetupError ? e.message : `unexpected error: ${(e as Error)?.stack ?? e}`}`);
  code = 2;
}
// Review F11 of 2026-12-18: the file hashes are a cache; failing to save them changes no verdict.
try {
  saveHashCache();
} catch (e) {
  console.error(`lean-check: warning: ${(e as Error).message}; the next run reads the Lean programs again`);
}
process.exitCode = exitAs(code);
