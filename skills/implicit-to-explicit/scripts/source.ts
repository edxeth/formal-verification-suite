import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { validPath } from "./validate.ts";

type Digest = { digest: string } | { error: string };

// Frame each path, executable bits and content digest separately. Staging and
// branch names need not match across working copies. Do not follow links.
function digestFiles(root: string, names: readonly string[], areas: readonly string[]): Digest {
  const hash = createHash("sha256").update(JSON.stringify([...areas].sort()) + "\n");
  try {
    const base = fs.realpathSync(root);
    for (const name of names) {
      const file = path.join(base, name);
      const stat = fs.lstatSync(file);
      if (!validPath(name) || !stat.isFile() || fs.realpathSync(file) !== file)
        return { error: "cannot snapshot linked or non-regular file " + JSON.stringify(name) };
      const content = createHash("sha256").update(fs.readFileSync(file)).digest("hex");
      hash.update(JSON.stringify([name, stat.mode & 0o111, content]) + "\n");
    }
    return { digest: hash.digest("hex") };
  } catch (e) {
    return { error: "cannot read snapshot input: " + (e instanceof Error ? e.message : String(e)) };
  }
}

/** Inputs present at handoff stay immutable. Additional files must be named
 * replay outputs, which are checked separately, regardless of test naming. */
export function sourceSnapshot(root: string, areas: readonly string[], initialFiles?: readonly string[]):
  { digest: string; files: string[]; added: string[] } | { error: string } {
  if (!areas.length) return { error: "no coverage: finish the sweep before handing off a trace" };
  const git = spawnSync("git", ["--literal-pathspecs", "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...areas],
    { cwd: root, maxBuffer: 256 * 1024 * 1024 });
  if (git.status !== 0) return { error: "cannot list covered source files: " + (git.error?.message ?? git.stderr.toString().trim()) };
  const paths = git.stdout.toString();
  if (!Buffer.from(paths).equals(git.stdout)) return { error: "covered source path is not UTF-8" };
  const inputs = initialFiles && new Set(initialFiles);
  const files: string[] = [];
  const added: string[] = [];
  for (const name of [...new Set(paths.split("\0"))].sort()) {
    if (!name) continue;
    // Git still lists tracked files deleted in the working copy.
    try {
      if (!fs.lstatSync(path.join(root, name), { throwIfNoEntry: false })) continue;
    } catch (e) {
      return { error: "cannot inspect covered source: " + (e instanceof Error ? e.message : String(e)) };
    }
    if (inputs && !inputs.has(name)) added.push(name);
    else files.push(name);
  }
  const result = digestFiles(root, files, areas);
  return "error" in result ? result : { ...result, files, added };
}

/** Only hash named, repository-relative tests. Includes tests outside coverage. */
export function replaySnapshot(root: string, names: string[]): Digest {
  return digestFiles(root, names.sort(), []);
}
