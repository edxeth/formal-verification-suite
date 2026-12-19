// Fork (reviews of 2026-12-18, round 3): which file statechart's Lean mode checks, and whether the Lean versions it is
// pinned to and the environment let it be checked on the supported Lean. statechart and lean-check both ask here.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SUPPORTED_LEAN } from "./ir.ts";

/** The one toolchain name a pin may resolve to. */
const SUPPORTED_TOOLCHAIN = `leanprover/lean4:${SUPPORTED_LEAN}`;

/**
 * Variables that change which Lean Lake uses or which build artifacts it trusts (Lake of v4.37.1:
 * Config/InstallPath.lean findInstall?, findLeanInstall?, findLakeInstall?; Config/Env.lean leanGithash).
 * LEAN_SYSROOT is not here: it is statechart's own way to choose Lean, and that Lean is version-checked. lean-check
 * refuses the same list.
 */
export const REDIRECTING_VARIABLES = ["LAKE_OVERRIDE_LEAN", "LEAN", "LEAN_GITHASH", "LAKE_HOME"] as const;

export type LeanSetup = {
  /** The file as named: absolute, without `.` or `..`; the folders before the last `..` are real paths. */
  namedFile: string;
  /** The file the OS opens for that name (realpath(3)). */
  realFile: string;
  /** Where Lake and Lean run: the Lake package root above the named file, or the named file's folder. */
  runDir: string;
  hasLakefile: boolean;
  /** Whether any pin chose the toolchain for one of the folders asked (it is then the supported one). */
  pinned: boolean;
};

export type LeanSetupVerdict = { ok: true; setup: LeanSetup } | { ok: false; reason: string };

/**
 * Is this Lean file's setup acceptable, and if not, why? ok only when all of these hold:
 * - the path names an existing file, through the kernel's own resolution (`..` after a link leaves the link's target);
 * - none of REDIRECTING_VARIABLES is set;
 * - in four folders, the one the file is named in, the real one, and the Lake package root of each, every toolchain
 *   that a pin chose is leanprover/lean4:v4.37.1. With elan (on PATH, in $ELAN_HOME/bin or ~/.elan/bin) elan answers
 *   (`elan dump-state --no-net` in each folder); a folder where only elan's default applies is unpinned and accepted.
 *   Without elan, only a lean-toolchain or a [package] leanpkg.toml in their plain forms are read; ELAN_TOOLCHAIN,
 *   a relative ELAN_HOME, elan's settings.toml and any other form are refused.
 * It does not check the Lean that will run: statechart's resolveToolchain and verifyLake do that.
 * A relative file is taken from process.cwd(), as open(2) does. reason names the file, variable or setting at fault.
 * It never throws, except when signal aborts.
 */
export async function checkLeanSetup(input: {
  file: string;
  env: NodeJS.ProcessEnv;
  signal?: AbortSignal;
}): Promise<LeanSetupVerdict> {
  try {
    return { ok: true, setup: await leanSetup(input) };
  } catch (error) {
    if (input.signal?.aborted) throw error;
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

async function leanSetup(input: { file: string; env: NodeJS.ProcessEnv; signal?: AbortSignal }): Promise<LeanSetup> {
  for (const name of REDIRECTING_VARIABLES) {
    if (input.env[name] !== undefined)
      throw new Error(
        `${name} is set; it changes which Lean Lake uses or which build artifacts Lake trusts. Unset it to check Lean files.`,
      );
  }
  let realFile: string;
  try {
    realFile = fs.realpathSync.native(input.file);
  } catch {
    throw new Error(`Cannot find Lean file ${input.file}.`);
  }
  if (!fs.statSync(realFile).isFile()) throw new Error(`Cannot find Lean file ${input.file}.`);
  const namedFile = namedPath(input.file);
  if (fs.realpathSync.native(namedFile) !== realFile)
    throw new Error(`Cannot tell which file ${input.file} names: ${namedFile} and ${realFile} differ.`);

  const named = findPackageRoot(path.dirname(namedFile));
  const real = findPackageRoot(path.dirname(realFile));
  const folders = [...new Set([path.dirname(namedFile), named.dir, path.dirname(realFile), real.dir].map((d) => fs.realpathSync.native(d)))];
  const elan = findElan(input.env);
  const pins = elan
    ? await Promise.all(folders.map((dir) => elanPin({ elan, dir, env: input.env, signal: input.signal })))
    : plainPins({ folders, env: input.env });
  return { namedFile, realFile, runDir: named.dir, hasLakefile: named.hasLakefile, pinned: pins.some(Boolean) };
}

/**
 * The path as named, absolute and without `.` or `..`: the part up to the last `..` is resolved by the kernel (so `..`
 * after a link leaves the link's target, as open(2) does), the rest is appended as written.
 */
function namedPath(file: string): string {
  const parts = file.split(path.sep);
  const last = parts.lastIndexOf("..");
  const base = last === -1 ? (path.isAbsolute(file) ? path.sep : process.cwd()) : fs.realpathSync.native(parts.slice(0, last + 1).join(path.sep));
  const rest = parts.slice(last + 1).filter((p) => p !== "" && p !== ".");
  return path.join(base, ...rest);
}

/** The Lake package root at or above dir (walking the path as given), or dir when there is none. */
function findPackageRoot(dir: string): { dir: string; hasLakefile: boolean } {
  for (let cur = dir; ; ) {
    if (fs.existsSync(path.join(cur, "lakefile.lean")) || fs.existsSync(path.join(cur, "lakefile.toml")))
      return { dir: cur, hasLakefile: true };
    const parent = path.dirname(cur);
    if (parent === cur) return { dir, hasLakefile: false };
    cur = parent;
  }
}

function findElan(env: NodeJS.ProcessEnv): string | undefined {
  const name = process.platform === "win32" ? "elan.exe" : "elan";
  const dirs = (env.PATH ?? "").split(path.delimiter).filter((d) => path.isAbsolute(d));
  if (env.ELAN_HOME && path.isAbsolute(env.ELAN_HOME)) dirs.push(path.join(env.ELAN_HOME, "bin"));
  dirs.push(path.join(env.HOME || os.homedir(), ".elan", "bin"));
  for (const dir of dirs) {
    const file = path.join(dir, name);
    try {
      fs.accessSync(file, fs.constants.X_OK);
      if (fs.statSync(file).isFile()) return file;
    } catch {}
  }
  return undefined;
}

function shown(toolchain: string): string {
  return toolchain.startsWith("leanprover/lean4:") ? toolchain.slice("leanprover/lean4:".length) : toolchain;
}

function unsupported(toolchain: string, source: string): Error {
  return new Error(`Unsupported Lean toolchain ${shown(toolchain)}. statechart supports only ${SUPPORTED_LEAN}. (${source})`);
}

/** What chose elan's toolchain, from dump-state's active_override.reason. */
function reasonSource(reason: unknown): string | undefined {
  if (reason === "Environment") return "ELAN_TOOLCHAIN";
  if (typeof reason !== "object" || reason === null) return undefined;
  const entries = Object.entries(reason);
  if (entries.length !== 1 || typeof entries[0][1] !== "string") return undefined;
  const [kind, where] = entries[0] as [string, string];
  if (kind === "ToolchainFile" || kind === "LeanpkgFile") return where;
  if (kind === "OverrideDB") return `elan override for ${where}`;
  if (kind === "InToolchainDirectory") return `the elan toolchain folder ${where}`;
  return undefined;
}

/** true when a pin chose leanprover/lean4:v4.37.1 for dir, false when nothing did; throws on anything else. */
function elanPin(input: { elan: string; dir: string; env: NodeJS.ProcessEnv; signal?: AbortSignal }): Promise<boolean> {
  return new Promise((resolve, reject) => {
    execFile(
      input.elan,
      ["dump-state", "--no-net"],
      { cwd: input.dir, env: input.env, encoding: "utf8", maxBuffer: 1 << 24, signal: input.signal },
      (error, stdout, stderr) => {
        const fail = (why: string) =>
          reject(new Error(`Cannot tell which Lean elan picks in ${input.dir}: \`${input.elan} dump-state --no-net\` ${why}`));
        if (input.signal?.aborted) return reject(error ?? new Error("aborted"));
        if (error) return fail(stderr.trim() || error.message);
        let toolchains: { active_override?: unknown; resolved_active?: { live?: unknown } };
        try {
          toolchains = JSON.parse(stdout).toolchains;
        } catch {
          return fail(`printed no JSON: ${stdout.slice(0, 200)}`);
        }
        const override = toolchains?.active_override;
        if (override === null) return resolve(false);
        if (typeof override !== "object" || override === undefined) return fail("gave no active_override.");
        const source = reasonSource((override as { reason?: unknown }).reason);
        if (!source) return fail(`gave a reason statechart cannot read: ${JSON.stringify(override)}`);
        const live = toolchains.resolved_active?.live as { Ok?: unknown; Err?: unknown } | undefined;
        if (typeof live?.Ok !== "string")
          return reject(new Error(`elan cannot resolve the Lean toolchain chosen by ${source}: ${JSON.stringify(live?.Err ?? live)}`));
        if (live.Ok !== SUPPORTED_TOOLCHAIN) return reject(unsupported(live.Ok, source));
        resolve(true);
      },
    );
  });
}

/** Without elan: the pins of each folder as elan would find them (the nearest folder with one), read in plain form only. */
function plainPins(input: { folders: string[]; env: NodeJS.ProcessEnv }): boolean[] {
  const { env } = input;
  if (env.ELAN_TOOLCHAIN !== undefined)
    throw new Error("ELAN_TOOLCHAIN is set, but no elan was found to tell which Lean it chooses. Unset it, or install elan.");
  if (env.ELAN_HOME !== undefined && !path.isAbsolute(env.ELAN_HOME))
    throw new Error(`ELAN_HOME=${env.ELAN_HOME} is not an absolute path, and no elan was found to resolve it.`);
  const settings = path.join(env.ELAN_HOME ?? path.join(env.HOME || os.homedir(), ".elan"), "settings.toml");
  if (fs.existsSync(settings))
    throw new Error(`${settings} can override the Lean version, but no elan was found to read it. Install elan, or remove it.`);
  return input.folders.map((start) => {
    for (let cur = start; ; ) {
      const toolchain = path.join(cur, "lean-toolchain");
      const leanpkg = path.join(cur, "leanpkg.toml");
      // In one folder elan reads lean-toolchain before leanpkg.toml; both must be readable here.
      const hasToolchain = fs.existsSync(toolchain);
      const hasLeanpkg = fs.existsSync(leanpkg);
      if (hasToolchain) readLeanToolchain(toolchain);
      if (hasLeanpkg) readLeanpkg(leanpkg);
      if (hasToolchain || hasLeanpkg) return true;
      const parent = path.dirname(cur);
      if (parent === cur) return false;
      cur = parent;
    }
  });
}

function readUtf8(file: string): string {
  try {
    // A byte order mark stays in the text, as elan reads it (elan refuses such a lean-toolchain).
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(fs.readFileSync(file));
  } catch {
    throw new Error(`Cannot read ${file} as UTF-8 text.`);
  }
}

/** Accepts only `leanprover/lean4:v4.37.1` followed by nothing but line ends and blanks. */
function readLeanToolchain(file: string): void {
  const text = readUtf8(file);
  if (new RegExp(`^${SUPPORTED_TOOLCHAIN.replaceAll(".", "\\.")}[ \\t\\r\\n]*$`).test(text)) return;
  const other = /^leanprover\/lean4:(v\d+\.\d+\.\d+\S*)[ \t\r\n]*$/.exec(text);
  if (other) throw unsupported(`leanprover/lean4:${other[1]}`, file);
  throw new Error(`Cannot read ${file} without elan: write exactly ${SUPPORTED_TOOLCHAIN} there, or install elan.`);
}

/**
 * Accepts only the plain form: one `[package]` table of `bare_key = "string"` lines, blank lines and comment lines,
 * whose lean_version is leanprover/lean4:v4.37.1.
 */
function readLeanpkg(file: string): void {
  const cannot = (why: string) =>
    new Error(`Cannot read ${file} without elan (${why}): use a plain [package] table with lean_version = "${SUPPORTED_TOOLCHAIN}", or install elan.`);
  const keys = new Map<string, string>();
  let inPackage = false;
  for (const [i, line] of readUtf8(file).split(/\r?\n/).entries()) {
    if (/^[ \t]*(#[^\x00-\x08\x0a-\x1f\x7f]*)?$/.test(line)) continue;
    if (/^[ \t]*\[package\][ \t]*$/.test(line)) {
      if (inPackage || keys.size > 0) throw cannot(`line ${i + 1}`);
      inPackage = true;
      continue;
    }
    const m = /^[ \t]*([A-Za-z0-9_-]+)[ \t]*=[ \t]*"([^"\\\x00-\x1f\x7f]*)"[ \t]*$/.exec(line);
    if (!m || !inPackage || keys.has(m[1])) throw cannot(`line ${i + 1}`);
    keys.set(m[1], m[2]);
  }
  const version = keys.get("lean_version");
  if (version === undefined) throw cannot("no lean_version");
  if (version !== SUPPORTED_TOOLCHAIN) throw unsupported(version, file);
}
