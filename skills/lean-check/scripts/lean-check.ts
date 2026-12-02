// lean-check: tie a Lean model and its claims to one pure function of a project. Layout: ../references/layout.md
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  approvalOf, checkManifest, checkSource, checkSources, compareOutputs, type Command, type Difference, duplicateShortNames, exitCode, generateRunner,
  hashLines, isLeanVersion, leanExe, type Manifest, moduleOfPath, type Outcome, outputLines, pathOfModule, SetupError, sha256, shortName,
  statementHash, SUPPORTED_LEAN, supportedToolchain, type Target,
} from "./core.ts";

const SHOWN_DIFFERENCES = 5;
const root = process.cwd();
const leanDir = join(root, "lean-check", "lean");
const manifestPath = join(root, "lean-check", "manifest.json");
const here = dirname(fileURLToPath(import.meta.url));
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
    res = spawnSync(cmd[0], cmd.slice(1), { cwd, stdio: [fd, "pipe", "pipe"], encoding: "utf8", maxBuffer: 1 << 30 });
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

/**
 * The project's Lean: the supported version lean-check/lean/lean-toolchain names, and lean and lake started in
 * lean-check/lean (where elan reads that file, as for every other lean and lake lean-check runs) must both be exactly it.
 */
function requireLean() {
  const file = join(leanDir, "lean-toolchain");
  if (!fs.existsSync(file)) throw new SetupError(`find Lean: lean-check/lean/lean-toolchain is missing; write leanprover/lean4:v${SUPPORTED_LEAN[0]} there`);
  const version = supportedToolchain(readText("read lean-toolchain", file), "lean-check/lean/lean-toolchain");
  for (const tool of ["lean", "lake"]) {
    const res = spawnSync(tool, ["--version"], { cwd: leanDir, encoding: "utf8" });
    if (res.error) throw new SetupError(`find Lean: ${tool} is not on PATH (lean-check/lean/lean-toolchain names Lean v${version}; elan runs it)`);
    if (res.status !== 0 || !isLeanVersion(res.stdout, version))
      throw new SetupError(`find Lean: ${tool} --version in lean-check/lean says ${JSON.stringify((res.stdout || res.stderr).trim())}, but lean-check/lean/lean-toolchain names v${version}`);
  }
}

/** lake build in lean-check/lean; a failed build is a finding, a missing lake a setup error. */
function lakeBuild(targets: string[], label: string): Item {
  const res = spawnSync("lake", ["build", ...targets], { cwd: leanDir, encoding: "utf8", maxBuffer: 1 << 30 });
  if (res.error) throw new SetupError(`build: cannot run lake in lean-check/lean: ${res.error.message}`);
  if (res.status !== 0) {
    const tail = `${res.stdout}\n${res.stderr}`.trim().split("\n").filter((l) => /error/i.test(l)).slice(0, 15).join("\n    ");
    return finding(`Lean build failed: lake build ${targets.join(" ")} exited ${res.status}\n    ${tail}`);
  }
  return ok(label);
}

type Runner = { module: string; file: string };
function runnerOf(t: Target): Runner {
  const lakefile = join(leanDir, "lakefile.toml");
  if (!fs.existsSync(lakefile)) throw new SetupError(`find model runner: lean-check/lean/lakefile.toml not found (lean-check reads lakefile.toml only)`);
  if (fs.existsSync(join(leanDir, "lakefile.lean"))) throw new SetupError(`find model runner: lean-check/lean/lakefile.lean exists; lean-check reads lakefile.toml only, so remove lakefile.lean`);
  const exe = leanExe(readText("read lakefile", lakefile), t.model.runner);
  if (!exe) throw new SetupError(`find model runner: no [[lean_exe]] named ${JSON.stringify(t.model.runner)} with a root in lean-check/lean/lakefile.toml`);
  return { module: exe.root, file: pathOfModule(exe.root) };
}

/** The runner lean-check generates for a target, and whether the file on disk is exactly that. */
function runnerState(name: string, t: Target): { runner: Runner; text: string; same: boolean } {
  const runner = runnerOf(t);
  const text = generateRunner(name, t);
  const p = join(root, runner.file);
  return { runner, text, same: fs.existsSync(p) && readText("read runner", p) === text };
}

/** Runs the model runner through lake, which builds it first and knows where the build folder is. */
const runModel = (name: string, t: Target, args: string[], stdin: string, who: string) =>
  outputLines(run(["lake", "exe", t.model.runner, ...args], `${name} ${who}`, stdin, leanDir));

/** Builds the model runner itself, so that compare never runs a stale binary. */
function buildRunner(name: string, t: Target): Item {
  return lakeBuild([t.model.runner], `${name}: model runner ${t.model.runner} built`);
}

type Companion = { name: string; expected: string; present: boolean; matches: boolean };
type LeanTheorem = {
  name: string; line: number; doc: string | null; statement: string; explicit: string; claim: boolean;
  mentionsModel?: boolean; witness?: ({ needed: false } | ({ needed: true } & Companion)); rejects?: Companion & { wrong: string[] };
};
type Facts = {
  theorems: LeanTheorem[]; wrongFunctions: string[]; wrongMissing: string[]; unsafe: { name: string; kind: string }[];
  axioms: { name: string; axioms: string[] }[]; json: string[];
};

function specModule(t: Target): string {
  const mod = moduleOfPath(t.spec);
  if (!mod) throw new SetupError(`find spec module: ${t.spec} is not a .lean file under lean-check/lean/`);
  return mod;
}

/** What Lean elaborated for a target: built first, then read by Inspect.lean. */
function inspect(name: string, t: Target): Facts | Item {
  const spec = specModule(t);
  const runner = runnerOf(t);
  const b = lakeBuild([spec, t.model.wrongModule, runner.module, t.model.runner], `${name}: spec, wrong versions and runner build`);
  if (b.outcome !== "ok") return b;
  if (!fs.existsSync(inspector)) throw new SetupError(`inspect: ${inspector} not found`);
  const mapped = Object.values(t.wrong).map((w) => w.lean);
  const out = run(["lake", "env", "lean", "--run", inspector, spec, runner.module, t.model.wrongModule, t.model.function, ...mapped], `${name} Inspect.lean`, "", leanDir);
  let facts: Facts & { format?: string; initializers?: string[] };
  try {
    facts = JSON.parse(out.trim().split("\n").pop() ?? "");
    if (facts.format !== "lean-check-inspect" || !Array.isArray(facts.initializers)) throw new Error("not lean-check-inspect output");
    if (facts.initializers.length === 0 && (!Array.isArray(facts.theorems) || !Array.isArray(facts.axioms) || !Array.isArray(facts.json)))
      throw new Error("theorems, axioms or json missing");
  } catch (e) {
    throw new SetupError(`inspect ${name}: Inspect.lean printed no valid JSON (${(e as Error).message}): ${out.slice(0, 300)}`);
  }
  // An initializer runs in the runner before main, and in Inspect too, so Inspect stopped before running any.
  if (facts.initializers.length > 0)
    return finding(`${name}: ${facts.initializers.join(", ")} ${facts.initializers.length === 1 ? "is an initialize declaration" : "are initialize declarations"} outside the Lean toolchain; the runner would run it before main (remove it)`);
  const dup = duplicateShortNames(claimsOf(facts).map((c) => c.name));
  if (dup.length > 0) throw new SetupError(`inspect ${name}: claims share the short name ${dup.join(", ")}; approvals are keyed by short name, so rename one`);
  return facts;
}
const isFacts = (x: Facts | Item): x is Facts => "theorems" in x;

// ---- drift and pin

function drift(name: string, t: { source: Target["source"] }): Item {
  const where = `${t.source.file}:${t.source.from}-${t.source.to}`;
  if (!t.source.sha256) return finding(`${name}: source lines ${where} are not pinned (run pin ${name})`);
  const p = join(root, t.source.file);
  if (!fs.existsSync(p)) return finding(`${name}: source file ${t.source.file} is gone`);
  const now = hashLines(readText("read source", p), t.source.from, t.source.to);
  if (now !== t.source.sha256) return finding(`${name}: source lines ${where} changed since pin`);
  return ok(`source lines ${where} unchanged`);
}

// ---- compare

function showDiffs(diffs: Difference[], realLabel: string): string {
  return diffs.slice(0, SHOWN_DIFFERENCES)
    .map((d) => `    case ${d.index + 1}: input ${d.input}\n      ${realLabel}: ${d.real}\n      model: ${d.model}`).join("\n");
}

function compare(name: string, t: Target): Item[] {
  const rs = runnerState(name, t);
  if (!rs.same) return [finding(`${name}: ${rs.runner.file} is not the generated runner (run lean-check runner ${name}; edit the model, not the runner)`)];
  const built = buildRunner(name, t);
  if (built.outcome !== "ok") return [built];
  const inputs = outputLines(run(t.generator, `${name} generator`));
  if (inputs.length === 0) throw new SetupError(`run ${name} generator: printed no inputs`);
  for (const [i, line] of inputs.entries()) {
    try { JSON.parse(line); } catch { throw new SetupError(`${name} generator: line ${i + 1} is not JSON: ${JSON.stringify(line.slice(0, 200))}`); }
  }
  const stdin = `${inputs.join("\n")}\n`;
  const modelLines = runModel(name, t, [], stdin, `model runner ${t.model.runner}`);
  const realLines = outputLines(run(t.real, `${name} real code`, stdin));
  const items: Item[] = [];
  const diffs = compareOutputs(inputs, realLines, modelLines, `${name} real code`, `${name} model`);
  items.push(diffs.length === 0
    ? ok(`compare: ${inputs.length} cases, no difference`)
    : finding(`${name}: model and real code differ on ${diffs.length} of ${inputs.length} cases\n${showDiffs(diffs, "real")}`));
  for (const [wname, w] of Object.entries(t.wrong)) {
    const wrongLines = outputLines(run(w.real, `${name} wrong version ${wname}`, stdin));
    const leanLines = runModel(name, t, [wname], stdin, `wrong version ${wname} in Lean (${w.lean})`);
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
  for (const u of f.unsafe) items.push(finding(`${name}: ${u.name} is ${u.kind}, and the runner or a claim reaches it`));
  for (const a of f.axioms) items.push(finding(`${name}: theorem ${shortName(a.name)} depends on ${a.axioms.join(", ")} (only propext, Classical.choice and Quot.sound are allowed)`));
  for (const j of f.json) items.push(finding(`${name}: runner JSON: ${j}`));
  return items;
}

// ---- audit

type Verdict = { verdict: "clean" | "finding" | "error"; detail: string };
/** The item of a clean verdict or a finding, made by statechart now or reused. */
const auditItem = (name: string, s: string, v: { verdict: "clean" | "finding"; detail: string }): Item =>
  v.verdict === "clean" ? ok(`audit ${s}: clean`)
    : finding(`${name}: audit of ${s} is not clean: ${v.detail || "see report.md"} (lean-check/audit/${name}/${s}/report.md)`);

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

/**
 * The key of everything an audit verdict depends on. The spec module and all it imports enter through the depHash of
 * the module's Lake trace: Lake writes it on every build and mixes in the source, every import's artifacts, the options
 * and the Lean commit, so lean-check need not hash sources (and their imports) itself. The rest: the toolchain
 * statechart would pick, statechart's scripts (its tests aside) and lean-check's own scripts, which hold the audit code.
 */
function auditKey(t: Target): string {
  const spec = specModule(t);
  const olean = run(["lake", "query", `${spec}:olean`], `audit key: lake query ${spec}:olean`, "", leanDir).trim();
  if (!olean.endsWith(".olean")) throw new SetupError(`audit key: lake query ${spec}:olean printed ${JSON.stringify(olean.slice(0, 200))}, not an .olean path`);
  const tracePath = `${olean.slice(0, -".olean".length)}.trace`;
  let depHash: unknown;
  try {
    depHash = JSON.parse(readText("read Lake trace", tracePath)).depHash;
  } catch (e) {
    if (e instanceof SetupError) throw e;
    throw new SetupError(`audit key: ${tracePath} is not JSON: ${(e as Error).message}`);
  }
  if (typeof depHash !== "string" || depHash === "") throw new SetupError(`audit key: ${tracePath} has no depHash`);
  const version = (tool: string) => run([tool, "--version"], `audit key: ${tool} --version`, "", leanDir).trim();
  return sha256(JSON.stringify({
    format: "lean-check-audit-key", version: 1, spec: t.spec, depHash, lean: version("lean"), lake: version("lake"),
    leanSysroot: process.env.LEAN_SYSROOT ?? null, statechart: treeHash(dirname(statechart), ["test"]), leanCheck: treeHash(here, []),
  }));
}

/** The stored verdicts when they were made under this key for exactly these theorems, all clean or finding, reports kept. */
function reusable(outDir: string, key: string, theorems: string[]): Record<string, { verdict: "clean" | "finding"; detail: string }> | undefined {
  const file = join(outDir, "verdicts.json");
  if (!fs.existsSync(file)) return undefined;
  let stored: { format?: unknown; key?: unknown; theorems?: Record<string, Verdict> };
  try { stored = JSON.parse(readText("read verdicts", file)); } catch (e) { if (e instanceof SetupError) throw e; return undefined; }
  if (stored.format !== "lean-check-audit" || stored.key !== key || !stored.theorems || typeof stored.theorems !== "object") return undefined;
  const names = Object.keys(stored.theorems);
  if (new Set(theorems).size !== theorems.length || names.length !== theorems.length || !theorems.every((s) => Object.hasOwn(stored.theorems ?? {}, s))) return undefined;
  for (const s of theorems) {
    const v = stored.theorems[s];
    if (!v || (v.verdict !== "clean" && v.verdict !== "finding") || typeof v.detail !== "string") return undefined;
    if (!fs.existsSync(join(outDir, s, "report.md"))) return undefined;
  }
  // SAFETY: the loop above checked that every theorem's verdict is clean or finding with a string detail.
  return stored.theorems as Record<string, { verdict: "clean" | "finding"; detail: string }>;
}

/**
 * Runs statechart once per theorem of the spec module, unless the verdicts stored under the same audit key cover
 * exactly the current theorems: then they are reused (a finding stays a finding) and the owner's files are kept.
 */
function audit(name: string, t: Target, f: Facts): Item[] {
  if (!fs.existsSync(statechart)) throw new SetupError(`audit: statechart not found at ${statechart}`);
  const outDir = join(root, "lean-check", "audit", name);
  const key = auditKey(t);
  const names = f.theorems.map((th) => shortName(th.name));
  const kept = reusable(outDir, key, names);
  if (kept) return [ok(`audit: unchanged since ${key.slice(0, 12)}, ${names.length} verdicts reused`), ...names.map((s) => auditItem(name, s, kept[s]))];
  fsDo("clear audit folder", outDir, () => { fs.rmSync(outDir, { recursive: true, force: true }); fs.mkdirSync(outDir, { recursive: true }); });
  const verdicts: Record<string, Verdict> = {};
  const items: Item[] = [];
  for (const th of f.theorems) {
    const s = shortName(th.name);
    const tmp = fsDo("make temporary folder", tmpdir(), () => fs.mkdtempSync(join(tmpdir(), "lean-check-audit-")));
    try {
      const res = spawnSync(statechart, [join(root, t.spec), th.name, "--out", tmp], { cwd: root, encoding: "utf8", maxBuffer: 1 << 30 });
      const keep = join(outDir, s);
      fsDo("keep audit files", keep, () => {
        fs.mkdirSync(keep, { recursive: true });
        for (const file of ["lemmas.mmd", "proof.mmd", "report.md"]) if (fs.existsSync(join(tmp, file))) fs.copyFileSync(join(tmp, file), join(keep, file));
      });
      const report = fs.existsSync(join(tmp, "report.md")) ? readText("read report", join(tmp, "report.md")) : "";
      // statechart's report.md: a "# theorem" heading, then the verdict sentence.
      const verdictLine = report.split("\n").map((l) => l.trim()).find((l) => l !== "" && !l.startsWith("#")) ?? "";
      if (res.status === 0 || res.status === 1) {
        const v = { verdict: res.status === 0 ? "clean" as const : "finding" as const, detail: verdictLine };
        verdicts[s] = v;
        items.push(auditItem(name, s, v));
      } else {
        const detail = (res.error?.message ?? (res.stderr || res.stdout)).trim().split("\n").slice(-10).join("\n");
        verdicts[s] = { verdict: "error", detail };
        items.push({ outcome: "error", text: `${name}: audit of ${s} failed (statechart exit ${res.status}): ${detail}` });
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
  writeText("write verdicts", join(outDir, "verdicts.json"), `${JSON.stringify({ format: "lean-check-audit", version: 1, key, theorems: verdicts }, null, 2)}\n`);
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

function check(m: Manifest): number {
  requireLean();
  const all: Item[] = [];
  console.log("lean-check");
  const b = lakeBuild([], "Lean package builds");
  printItems([b]);
  all.push(b);
  for (const [name, t] of Object.entries(m.targets)) {
    console.log(`${name}: ${t.rule}`);
    const items: Item[] = [drift(name, t)];
    const f = inspect(name, t);
    if (isFacts(f)) {
      items.push(...compare(name, t), ...factItems(name, t, f), ...audit(name, t, f));
    } else {
      items.push(f, finding(`${name}: Lean did not build or Inspect stopped, so compare, statements and audit did not run`));
    }
    printItems(items);
    all.push(...items);
  }
  return finish(all, "check");
}

function factsOrStop(name: string, t: Target, op: string): Facts {
  requireLean();
  const f = inspect(name, t);
  if (!isFacts(f)) throw new SetupError(`${op}: ${f.text}`);
  return f;
}

const USAGE = `usage: lean-check pin TARGET | drift | runner TARGET | compare TARGET | statements TARGET [--json] | approve TARGET THEOREM --by NAME | audit TARGET | check
Run from the project root, which holds lean-check/manifest.json.`;

function main(argv: string[]): number {
  const [cmd, ...rest] = argv;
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
      const source = checkSource(raw, name);
      const h = hashLines(readText("pin: read source", join(root, source.file)), source.from, source.to);
      if (!h) throw new SetupError(`pin: lines ${source.from}-${source.to} are not inside ${source.file}`);
      source.sha256 = h;
      saveManifest(raw);
      console.log(`pinned ${name}: ${source.file}:${source.from}-${source.to} sha256 ${h}`);
      return 0;
    }
    case "drift": {
      args(0);
      // Only the sources: drift runs right after step 1, before the rest of the manifest exists.
      const items = Object.entries(checkSources(loadRaw())).map(([n, source]) => drift(n, { source }));
      printItems(items);
      return finish(items, "drift");
    }
    case "runner": {
      const { pos: [name] } = args(1);
      const t = targetOf(loadManifest(), name, "runner");
      const rs = runnerState(name, t);
      writeText("write runner", join(root, rs.runner.file), rs.text);
      console.log(`wrote ${rs.runner.file}: runs ${t.model.function} and ${Object.keys(t.wrong).length} wrong version(s)`);
      return 0;
    }
    case "compare": {
      const { pos: [name] } = args(1);
      const t = targetOf(loadManifest(), name, "compare");
      requireLean();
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
      else for (const r of rows) console.log(`${r.theorem} (line ${r.line}) [${r.approval}${r.approvedBy ? ` by ${r.approvedBy} on ${r.approvedOn}` : ""}]\n  ${r.sentence ?? "(no sentence)"}\n  ${r.statement}\n`);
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
      const items = audit(name, t, factsOrStop(name, t, "audit"));
      printItems(items);
      console.log(`charts and reports: lean-check/audit/${name}/`);
      return finish(items, "audit");
    }
    case "check":
      args(0);
      return check(loadManifest());
    default:
      throw new SetupError(cmd ? `unknown command ${JSON.stringify(cmd)}\n${USAGE}` : USAGE);
  }
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  // Exit 1 means a finding and nothing else: every error is exit 2.
  console.error(`lean-check: ${e instanceof SetupError ? e.message : `unexpected error: ${(e as Error)?.stack ?? e}`}`);
  process.exitCode = 2;
}
