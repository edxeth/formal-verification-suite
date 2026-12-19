import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseFacts } from "./frontends/facts.ts";
import { type Facts, SUPPORTED_LEAN, SUPPORTED_LEANS } from "./ir.ts";
import { checkLeanSetup, type LeanSetup } from "./setup.ts";
import { assertSupportedLean, miseLeanTool, platformKeyOf } from "./toolchain.ts";

type SpawnResult = {
  status: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  error: Error | undefined;
};

type RunChildInput = {
  file: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  signal: AbortSignal | undefined;
};

function runChild(input: RunChildInput): Promise<SpawnResult> {
  return new Promise<SpawnResult>((resolve) => {
    if (input.signal?.aborted) {
      resolve({
        status: null,
        signal: "SIGTERM",
        stdout: "",
        stderr: "",
        error: new Error("aborted"),
      });
      return;
    }
    let child: ChildProcess;
    try {
      child = spawn(input.file, input.args, {
        cwd: input.cwd,
        env: input.env,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (error) {
      resolve({
        status: null,
        signal: null,
        stdout: "",
        stderr: "",
        error: error instanceof Error ? error : new Error(String(error)),
      });
      return;
    }

    const stdoutChunks: string[] = [];
    const stderrChunks: string[] = [];
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => stdoutChunks.push(chunk));
    child.stderr?.on("data", (chunk: string) => stderrChunks.push(chunk));

    let error: Error | undefined;
    let settled = false;

    const onAbort = () => {
      try {
        child.kill("SIGKILL");
      } catch {}
    };
    input.signal?.addEventListener("abort", onAbort, { once: true });

    const finish = (status: number | null, signal: NodeJS.Signals | null) => {
      if (settled) return;
      settled = true;
      input.signal?.removeEventListener("abort", onAbort);
      resolve({
        status,
        signal,
        stdout: stdoutChunks.join(""),
        stderr: stderrChunks.join(""),
        error,
      });
    };

    child.on("error", (err) => {
      error = err;
      if (child.pid === undefined) finish(null, null);
    });
    child.on("close", (code, sig) => finish(code, sig));
  });
}

type Toolchain = {
  /** The Lean program that runs Extract.lean: an absolute path. */
  lean: string;
  /** Its `--version` output. */
  version: string;
  lake: string;
  env: NodeJS.ProcessEnv;
  /** Where statechart found it, for messages. */
  source: string;
};

function binName(name: string): string {
  return process.platform === "win32" ? `${name}.exe` : name;
}

function withBinDir(binDir: string, baseEnv: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const sep = process.platform === "win32" ? ";" : ":";
  const prev = baseEnv.PATH ?? "";
  return { ...baseEnv, PATH: prev ? `${binDir}${sep}${prev}` : binDir };
}

function parseLeanVersionOutput(text: string): string | undefined {
  const m = text.match(/version\s+(\d+\.\d+\.\d+(?:-[A-Za-z0-9._-]+)?)/);
  return m ? `v${m[1]}` : undefined;
}

async function verifyLeanVersion(input: {
  lean: string;
  env: NodeJS.ProcessEnv;
  cwd: string;
  wanted: readonly string[];
  source: string;
  signal: AbortSignal | undefined;
}): Promise<string> {
  const probe = await runChild({
    file: input.lean,
    args: ["--version"],
    cwd: input.cwd,
    env: input.env,
    signal: input.signal,
  });
  if (probe.status !== 0 || probe.error) {
    throw new Error(
      `${input.source} failed \`lean --version\`: ${probe.stderr.trim() || probe.error?.message || `exit ${probe.status}`}`,
    );
  }
  const found = parseLeanVersionOutput(probe.stdout);
  if (!found || !input.wanted.includes(found)) {
    throw new Error(
      `${input.source} is Lean ${found ?? "unknown"}, but statechart requires ${input.wanted.join(" or ")}.`,
    );
  }
  return probe.stdout.trim();
}

async function resolveToolchain(input: {
  pkgDir: string;
  pinnedVersion: string | undefined;
  signal: AbortSignal | undefined;
}): Promise<Toolchain> {
  // A pinned package runs exactly its pin; a file with no lean-toolchain runs on any supported version, and a mise
  // install fetches the newest.
  const wanted: readonly string[] = input.pinnedVersion ? [assertSupportedLean(input.pinnedVersion)] : SUPPORTED_LEANS;
  const fetched = input.pinnedVersion ?? SUPPORTED_LEAN;
  const named = process.env.LEAN_SYSROOT;
  if (named) {
    // Fork (review F3 of 2026-12-18, final round): a relative LEAN_SYSROOT is resolved once, in statechart's working
    // folder, for lean, lake, PATH and the LEAN_SYSROOT that Lake reads, all of which run in the package root.
    const sysroot = path.resolve(named);
    const binDir = path.join(sysroot, "bin");
    const lean = path.join(binDir, binName("lean"));
    const lake = path.join(binDir, binName("lake"));
    if (!fs.existsSync(lean) || !fs.existsSync(lake)) {
      throw new Error(`LEAN_SYSROOT=${named} is missing bin/lean or bin/lake.`);
    }
    const env = withBinDir(binDir, { ...process.env, LEAN_SYSROOT: sysroot });
    const version = await verifyLeanVersion({
      lean,
      env,
      cwd: input.pkgDir,
      wanted,
      source: `LEAN_SYSROOT=${named}`,
      signal: input.signal,
    });
    return { lean, version, lake, env, source: `LEAN_SYSROOT=${named}` };
  }

  // Fork (review F4 of 2026-12-18): the lean on PATH is often elan's proxy, which runs whichever toolchain it picks.
  // statechart runs the Lean program in the folder that lean names with --print-prefix, so that the program it runs
  // is one file, which lean-check identifies for its audit key. The same holds for the lake in that folder (review F9 of
  // 2026-12-18, final round): lake setup-file decides which .olean files the imports come from.
  const probeOnPath = (file: string, args: string[]) =>
    runChild({ file, args, cwd: input.pkgDir, env: process.env, signal: input.signal });
  const [probe, prefixProbe, lakeProbe] = await Promise.all([
    probeOnPath("lean", ["--version"]),
    probeOnPath("lean", ["--print-prefix"]),
    probeOnPath("lake", ["--version"]),
  ]);
  if (probe.status === 0 && !probe.error) {
    const found = parseLeanVersionOutput(probe.stdout);
    if (!found || !wanted.includes(found)) {
      throw new Error(
        `Lean on PATH is ${found ?? "unknown"}, but statechart requires ${wanted.join(" or ")}. Set LEAN_SYSROOT to a ${fetched} toolchain.`,
      );
    }
    if (lakeProbe.status === 0 && !lakeProbe.error) {
      const prefix = prefixProbe.stdout.trim();
      const lean = path.join(prefix, "bin", binName("lean"));
      const lake = path.join(prefix, "bin", binName("lake"));
      if (prefixProbe.status !== 0 || prefixProbe.error || !path.isAbsolute(prefix) || !fs.existsSync(lean) || !fs.existsSync(lake)) {
        throw new Error(
          `Cannot tell which Lean program runs: \`lean --print-prefix\` on PATH names no folder with bin/lean and bin/lake: ${JSON.stringify((prefixProbe.stdout || prefixProbe.stderr || prefixProbe.error?.message || "").trim().slice(0, 300))}`,
        );
      }
      const version = await verifyLeanVersion({
        lean,
        env: process.env,
        cwd: input.pkgDir,
        wanted,
        source: `Lean on PATH (${lean})`,
        signal: input.signal,
      });
      return { lean, version, lake, env: process.env, source: "PATH" };
    }
  }

  const platform = platformKeyOf({ platform: process.platform, arch: process.arch });
  const toolSpec = platform ? miseLeanTool({ version: fetched, platform }) : undefined;
  if (toolSpec) {
    const miseEnv = { ...process.env, MISE_CEILING_PATHS: input.pkgDir };
    let where = await runChild({
      file: "mise",
      args: ["where", toolSpec],
      cwd: input.pkgDir,
      env: miseEnv,
      signal: input.signal,
    });
    if (where.status !== 0 && !where.error) {
      const installed = await runChild({
        file: "mise",
        args: ["install", toolSpec],
        cwd: input.pkgDir,
        env: miseEnv,
        signal: input.signal,
      });
      if (installed.status === 0) {
        where = await runChild({
          file: "mise",
          args: ["where", toolSpec],
          cwd: input.pkgDir,
          env: miseEnv,
          signal: input.signal,
        });
      }
    }
    if (where.status === 0 && !where.error) {
      const root = where.stdout.trim();
      const candidates = [
        path.join(root, "bin"),
        ...fs
          .readdirSync(root, { withFileTypes: true })
          .filter((e) => e.isDirectory())
          .map((e) => path.join(root, e.name, "bin")),
      ];
      for (const binDir of candidates) {
        const lean = path.join(binDir, binName("lean"));
        const lake = path.join(binDir, binName("lake"));
        if (fs.existsSync(lean) && fs.existsSync(lake)) {
          const env = withBinDir(binDir, process.env);
          const version = await verifyLeanVersion({
            lean: path.resolve(lean),
            env,
            cwd: input.pkgDir,
            wanted,
            source: `mise toolchain ${toolSpec}`,
            signal: input.signal,
          });
          return { lean: path.resolve(lean), version, lake, env, source: `mise toolchain ${toolSpec}` };
        }
      }
    }
  }

  throw new Error(
    [
      `Cannot find Lean ${wanted.join(" or ")}.`,
      "Install elan (https://github.com/leanprover/elan) or set LEAN_SYSROOT.",
    ].join("\n"),
  );
}

/**
 * Fork (review F2 of 2026-12-18): Lake elaborates a lakefile.lean with its own Lean and builds the imports with the
 * Lean it finds, which for a lake not beside its Lean comes from LEAN_SYSROOT or PATH (setup.ts refuses LEAN and
 * LAKE_OVERRIDE_LEAN). Both must be a wanted
 * version, checked before lake setup-file runs any package code; lake env in an empty folder names that Lean without
 * loading a package.
 */
async function verifyLake(input: {
  toolchain: Toolchain;
  cwd: string;
  wanted: readonly string[];
  signal: AbortSignal | undefined;
}): Promise<string> {
  const { lake, env, source } = input.toolchain;
  const run = (args: string[]) =>
    runChild({ file: lake, args, cwd: input.cwd, env, signal: input.signal });
  // Neither runs package code, so both run at once: lake env in an empty folder loads no package.
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "statechart-lake-env-"));
  let probe: SpawnResult;
  let lakeEnv: SpawnResult;
  try {
    [probe, lakeEnv] = await Promise.all([run(["--version"]), run(["--dir", empty, "env"])]);
  } finally {
    fs.rmSync(empty, { recursive: true, force: true });
  }
  if (probe.status !== 0 || probe.error) {
    throw new Error(
      `${source}: \`lake --version\` failed: ${probe.stderr.trim() || probe.error?.message || `exit ${probe.status}`}`,
    );
  }
  const m = probe.stdout.match(/\(Lean version (\d+\.\d+\.\d+(?:-[A-Za-z0-9._-]+)?)\)/);
  const found = m ? `v${m[1]}` : undefined;
  if (!found || !input.wanted.includes(found)) {
    throw new Error(
      `${source}: \`${lake} --version\` names Lake of Lean ${found ?? "unknown"}, but statechart requires ${input.wanted.join(" or ")}.`,
    );
  }
  const lean = /^LEAN=(.*)$/m.exec(lakeEnv.stdout)?.[1];
  if (lakeEnv.status !== 0 || lakeEnv.error || !lean) {
    throw new Error(
      `${source}: lake env names no Lean: ${lakeEnv.stderr.trim() || lakeEnv.error?.message || lakeEnv.stdout.trim()}`,
    );
  }
  await verifyLeanVersion({
    lean,
    env,
    cwd: input.cwd,
    wanted: input.wanted,
    source: `${source}: \`${lake}\` builds with ${lean}, which`,
    signal: input.signal,
  });
  return path.resolve(input.cwd, lean);
}

function bareSetup(filePath: string): string {
  const stem = path.basename(filePath, path.extname(filePath));
  return JSON.stringify({
    name: stem,
    isModule: false,
    importArts: {},
    dynlibs: [],
    plugins: [],
    options: {},
  });
}

export type PreparedLean = {
  setup: LeanSetup;
  toolchain: Toolchain;
  /** For a Lake package: the Lean that its lake builds the imports with (absolute). */
  lakeLean: string | undefined;
};

/** Whether two paths name one folder (real paths); false when either cannot be resolved. */
function sameFolder(a: string, b: string): boolean {
  try {
    return fs.realpathSync.native(a) === fs.realpathSync.native(b);
  } catch {
    return false;
  }
}

/**
 * Fork (reviews of 2026-12-18): everything statechart decides before it runs Lean on a file, with no package code run:
 * checkLeanSetup, the Lean program that will run Extract.lean (version-checked) and, for a Lake package, its lake and
 * the Lean that lake builds with (version-checked). Throws an Error naming what is refused. lean-check asks this before
 * it reuses an audit verdict, and keys the verdict on the programs it names.
 */
export async function prepareLean(input: { file: string; signal?: AbortSignal }): Promise<PreparedLean> {
  // Fork (review F3 of 2026-12-18, round 3): the file the OS opens for the path as named, run where it is named.
  const verdict = await checkLeanSetup({ file: input.file, env: process.env, signal: input.signal });
  if (!verdict.ok) throw new Error(verdict.reason);
  const { setup } = verdict;
  // Fork (review F16 of 2026-12-18, round 3): lean-check names the Lake package it built in STATECHART_LEAN_RUN_DIR. The
  // folder Lake runs in is chosen here, once per run, so this run must use that package or stop.
  const wanted = process.env.STATECHART_LEAN_RUN_DIR;
  if (wanted !== undefined && !(setup.hasLakefile && sameFolder(setup.runDir, wanted)))
    throw new Error(
      `statechart would run ${setup.hasLakefile ? `Lake in ${setup.runDir}` : "Lean without Lake"} for ${input.file}, not in ${wanted}, the Lake package that STATECHART_LEAN_RUN_DIR names (lean-check sets it).`,
    );
  const pinnedVersion = setup.pinned ? SUPPORTED_LEAN : undefined;
  const toolchain = await resolveToolchain({ pkgDir: setup.runDir, pinnedVersion, signal: input.signal });
  const lakeLean = setup.hasLakefile
    ? await verifyLake({
        toolchain,
        cwd: setup.runDir,
        wanted: pinnedVersion ? [pinnedVersion] : SUPPORTED_LEANS,
        signal: input.signal,
      })
    : undefined;
  return { setup, toolchain, lakeLean };
}

export async function extractFactsBatch(input: {
  file: string;
  theorems: readonly string[];
  signal?: AbortSignal;
}): Promise<Facts[]> {
  if (input.theorems.length === 0) return [];
  const { setup, toolchain } = await prepareLean({ file: input.file, signal: input.signal });
  const pkg = { dir: setup.runDir, hasLakefile: setup.hasLakefile };
  const absFile = setup.namedFile;

  let setupJson: string;
  if (pkg.hasLakefile) {
    const rel = path.relative(pkg.dir, absFile);
    const setupRes = await runChild({
      file: toolchain.lake,
      args: ["setup-file", rel],
      cwd: pkg.dir,
      env: toolchain.env,
      signal: input.signal,
    });
    if (setupRes.status !== 0) {
      const detail = setupRes.stderr.trim() || setupRes.stdout.trim() || setupRes.error?.message;
      throw new Error(`lake setup-file failed for ${rel} (exit ${setupRes.status}):\n${detail}`);
    }
    setupJson = setupRes.stdout.trim();
  } else {
    setupJson = bareSetup(absFile);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "statechart-lean-"));
  try {
    const setupPath = path.join(tmpDir, "setup.json");
    const outPath = path.join(tmpDir, "facts.ndjson");
    fs.writeFileSync(setupPath, setupJson, "utf8");
    const extractor = path.join(import.meta.dirname, "Extract.lean");
    const relFile = path.relative(pkg.dir, absFile) || path.basename(absFile);
    const res = await runChild({
      file: toolchain.lean,
      args: ["--run", extractor, setupPath, outPath, relFile, ...input.theorems],
      cwd: pkg.dir,
      env: toolchain.env,
      signal: input.signal,
    });
    if (res.status !== 0) {
      const detail = res.stderr.trim() || res.stdout.trim() || res.error?.message;
      throw new Error(detail || `Extract.lean failed with exit ${res.status}.`);
    }
    const rawOut = fs.existsSync(outPath) ? fs.readFileSync(outPath, "utf8") : "";
    const lines = rawOut
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    if (lines.length !== input.theorems.length) {
      throw new Error(
        `Extract.lean returned ${lines.length} results for ${input.theorems.length} theorems in ${relFile}.`,
      );
    }
    return lines.map(parseFacts);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function extractFacts(input: {
  file: string;
  theorem: string;
  signal?: AbortSignal;
}): Promise<Facts> {
  // Fork (review F4 of 2026-12-18): no stand-in for Lean's facts (upstream's STATECHART_LEAN_REPLAY and
  // STATECHART_LEAN_EXTRACT_CMD); the tests put a stand-in Lean in a temporary LEAN_SYSROOT instead.
  const [facts] = await extractFactsBatch({
    file: input.file,
    theorems: [input.theorem],
    signal: input.signal,
  });
  return facts;
}
