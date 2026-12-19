// One private Lake package for a whole check or audit. Never link its inputs to the working tree.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, normalize } from "node:path";
import { parseLakefile, SetupError } from "./core.ts";

export type Snapshot = { dir: string; changed: () => boolean };

const config = new Set(["lakefile.toml", "lean-toolchain", "leanpkg.toml", "lake-manifest.json"]);

/** Capture bytes once, including the Lake settings that decide where the sources and outputs are. */
function inputs(dir: string): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  const lake = fs.readFileSync(join(dir, "lakefile.toml"));
  files.set("lakefile.toml", lake);
  const pkg = parseLakefile(lake.toString("utf8"));
  const output = pkg.package.buildDir ?? ".lake/build";
  const build = typeof output === "string" ? normalize(output).replace(/\/$/, "") : "";
  if (!build || build === "." || isAbsolute(build) || build.split("/").includes("..")) {
    throw new SetupError(`cannot isolate buildDir ${JSON.stringify(output)}: use a folder within lean-check/lean`);
  }
  for (const target of [...pkg.lean_lib, ...pkg.lean_exe]) {
    for (const key of ["name", "exeName"]) {
      const value = target[key];
      if (typeof value === "string" && value.includes("/"))
        throw new SetupError(`cannot isolate ${key} ${JSON.stringify(value)}: use a file name`);
    }
  }
  const parents = new Set<string>();
  function visit(rel: string) {
    const path = join(dir, rel);
    const real = fs.realpathSync.native(path);
    if (parents.has(real)) throw new SetupError(`cannot copy cyclic Lean source folder ${path}`);
    parents.add(real);
    for (const entry of fs.readdirSync(path, { withFileTypes: true })) {
      const file = join(rel, entry.name);
      if (file === build || file === "lakefile.toml") continue;
      const source = join(dir, file);
      // Quoted module names can start with a dot. Only ignore dangling editor locks.
      if (entry.isSymbolicLink() && entry.name.startsWith(".#") && !fs.existsSync(source)) continue;
      const stat = entry.isSymbolicLink() ? fs.statSync(source) : entry;
      if (stat.isDirectory()) visit(file);
      else if (file.endsWith(".lean") || config.has(entry.name)) {
        if (!stat.isFile()) throw new SetupError(`cannot copy Lean input ${source}: not a regular file`);
        files.set(file, fs.readFileSync(source));
      }
    }
    parents.delete(real);
  }
  visit("");
  return files;
}

/** Lake can generate its empty dependency manifest in the private package on the first build. */
function matches(expected: Map<string, Buffer>, dir: string, privateCopy: boolean): boolean {
  const actual = inputs(dir);
  if (privateCopy && !expected.has("lake-manifest.json")) actual.delete("lake-manifest.json");
  if (expected.size !== actual.size) return false;
  for (const [file, bytes] of expected) if (!actual.get(file)?.equals(bytes)) return false;
  return true;
}

/** Build only in the copy. A save followed by Undo cannot change what Lean reads between inspections. */
export async function withSnapshot<T>(live: string, run: (snapshot: Snapshot) => Promise<T>): Promise<T> {
  const temp = fs.mkdtempSync(join(tmpdir(), "lean-check-package-"));
  try {
    const dir = join(temp, "lean-check", "lean");
    if (fs.realpathSync.native(temp).startsWith(fs.realpathSync.native(live) + "/"))
      throw new SetupError(`temporary folder ${temp} is inside the Lean package`);
    const files = inputs(live);
    for (const [file, bytes] of files) {
      const dest = join(dir, file);
      fs.mkdirSync(dirname(dest), { recursive: true });
      fs.writeFileSync(dest, bytes, { flag: "wx" });
    }
    return await run({ dir, changed: () => !matches(files, dir, true) || !matches(files, live, false) });
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}
