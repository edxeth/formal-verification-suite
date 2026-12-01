// Fourth batch, the gate: changed tells a cited line inside a changed hunk from a changed file only.
// One git repository is reused across cases (reset before each), so that the property stays fast.
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { classify, changesSince } from "../../../skills/implicit-to-explicit/scripts/agent.ts";

const N = 40;
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ledger-gate-")));
const git = (...a: string[]) => execFileSync("git", ["-c", "core.quotePath=false", ...a], { cwd: root, encoding: "utf8" });
git("init", "-q");
fs.mkdirSync(path.join(root, "src"));
fs.writeFileSync(path.join(root, "src/f.ts"), Array.from({ length: N }, (_, i) => "line " + (i + 1) + "\n").join(""));
fs.writeFileSync(path.join(root, "src/other.ts"), "other\n");
git("add", "-A");
git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "base");
const base = git("rev-parse", "HEAD").trim();
const reset = () => {
  git("reset", "-q", "--hard", base);
  git("clean", "-qfd");
};
const run = (cite: string) => {
  const diff = changesSince(base, (args) => git(...args));
  const added = git("ls-files", "--others", "--exclude-standard").split("\n").filter((x) => x !== "");
  return classify({ machines: [{ id: "m", carriers: [{ what: "w", at: [cite] }] }] }, diff, added);
};

test("changed: a citation is in a changed hunk exactly when its lines meet the hunk's old lines; an insert touches both neighbours", () =>
  hegel.test((tc) => {
    reset();
    const kind = tc.draw(gs.sampledFrom(["replace", "delete", "insert"]), "kind");
    const a = tc.draw(gs.integers({ minValue: kind === "insert" ? 0 : 1, maxValue: N }), "a");
    const b = kind === "insert" ? a : tc.draw(gs.integers({ minValue: a, maxValue: N }), "b");
    const lines = fs.readFileSync(path.join(root, "src/f.ts"), "utf8").split("\n").slice(0, N);
    let next: string[];
    if (kind === "replace") next = [...lines.slice(0, a - 1), ...lines.slice(a - 1, b).map((x) => x + " changed"), ...lines.slice(b)];
    else if (kind === "delete") next = [...lines.slice(0, a - 1), ...lines.slice(b)];
    else next = [...lines.slice(0, a), "inserted", ...lines.slice(a)];
    fs.writeFileSync(path.join(root, "src/f.ts"), next.map((x) => x + "\n").join(""));
    // the old lines the change touches: the hunk, or for an insert the lines on both sides of it
    const lo = kind === "insert" ? a : a;
    const hi = kind === "insert" ? a + 1 : b;
    // citations at the first and last line of the hunk, and one line outside each end, often
    const pick = tc.draw(gs.sampledFrom(["lo", "hi", "lo-1", "hi+1", "any"]), "where");
    const c0 = pick === "lo" ? lo : pick === "hi" ? hi : pick === "lo-1" ? lo - 1 : pick === "hi+1" ? hi + 1 : tc.draw(gs.integers({ minValue: 1, maxValue: N }), "c");
    tc.assume(c0 >= 1 && c0 <= N);
    const c1 = tc.draw(gs.booleans(), "range") ? Math.min(N, c0 + tc.draw(gs.integers({ minValue: 0, maxValue: 3 }), "len")) : c0;
    const cite = "src/f.ts:" + c0 + (c1 !== c0 ? "-" + c1 : "");
    const inside = c0 <= hi && lo <= c1;
    const got = run(cite);
    const want = inside ? [{ id: "m", lines: [cite], files: [] }] : [{ id: "m", lines: [], files: ["src/f.ts"] }];
    if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(kind + " " + a + "-" + b + " cite " + cite + ": got " + JSON.stringify(got));
  }, { testCases: 60 }));

test("changed: a renamed, deleted or new file counts as cited lines changed, with a note; an untouched file is not reported", () =>
  hegel.test((tc) => {
    reset();
    const what = tc.draw(gs.sampledFrom(["rename", "rename and edit", "delete", "untouched", "new"]), "what");
    const line = tc.draw(gs.integers({ minValue: 1, maxValue: N }), "line");
    let cite = "src/f.ts:" + line;
    if (what === "rename") git("mv", "src/f.ts", "src/g.ts");
    if (what === "rename and edit") {
      git("mv", "src/f.ts", "src/g.ts");
      fs.appendFileSync(path.join(root, "src/g.ts"), "more\n");
    }
    if (what === "delete") fs.rmSync(path.join(root, "src/f.ts"));
    if (what === "new") {
      fs.writeFileSync(path.join(root, "src/new.ts"), "x\n");
      cite = "src/new.ts:1";
    }
    const got = run(cite);
    if (what === "untouched") {
      if (got.length) throw new Error("reported " + JSON.stringify(got));
      return;
    }
    const note = what === "delete" ? "(file deleted)" : what === "new" ? "(file not in the ledger's commit)" : "(file renamed to src/g.ts";
    if (got.length !== 1 || got[0].lines.length !== 1 || !got[0].lines[0].startsWith(cite + " " + note)) throw new Error(what + ": " + JSON.stringify(got));
  }, { testCases: 30 }));

// Review P2: a path with " b/" in it, or one that git quotes (a tab, a double quote, a backslash)
test("changed: paths with ' b/', quotes, tabs or backslashes are read exactly", () =>
  hegel.test((tc) => {
    reset();
    const name = tc.draw(gs.sampledFrom(["dir b/x.ts", 'q"uote.ts', "tab\tname.ts", "back\\slash.ts", "a b/c b/d.ts", "é ü.ts"]), "path");
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), "one\ntwo\nthree\n");
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "with " + name);
    const c = git("rev-parse", "HEAD").trim();
    fs.writeFileSync(path.join(root, name), "one\nTWO\nthree\n");
    const got = classify({ machines: [{ id: "m", carriers: [{ what: "w", at: [name + ":2", name + ":3"] }] }] }, changesSince(c, (args) => git(...args)), []);
    const want = [{ id: "m", lines: [name + ":2"], files: [] }];
    if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(JSON.stringify(name) + ": " + JSON.stringify(got));
  }, { testCases: 20 }));

// Review P2: the commit reaches git as data, not as an option, even past the validator
test("changed: a commit that looks like an option is never read as one", () => {
  reset();
  const out = path.join(os.tmpdir(), "ledger-gate-output-" + process.pid);
  fs.rmSync(out, { force: true });
  let failed = false;
  try {
    changesSince("--output=" + out, (args) => git(...args));
  } catch {
    failed = true;
  }
  if (!failed || fs.existsSync(out)) throw new Error("git took the commit as an option");
});

// Eleventh batch: paths reach git as literal paths, so app/[id] is not a pattern that matches app/i
test("changed: a folder named like a pattern matches only itself", () => {
  reset();
  for (const f of ["app/[id]/page.ts", "app/i/page.ts"]) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), "one\ntwo\nthree\n");
  }
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "routes");
  const c = git("rev-parse", "HEAD").trim();
  fs.writeFileSync(path.join(root, "app/i/page.ts"), "one\nTWO\nthree\n");
  fs.writeFileSync(path.join(root, "app/[id]/page.ts"), "ONE\ntwo\nthree\n");
  const got = classify({ machines: [{ id: "m", carriers: [{ what: "w", at: ["app/[id]/page.ts:2"] }] }] }, changesSince(c, (args) => git(...args)), []);
  if (JSON.stringify(got) !== JSON.stringify([{ id: "m", lines: [], files: ["app/[id]/page.ts"] }])) throw new Error(JSON.stringify(got));
});

test.after(() => fs.rmSync(root, { recursive: true, force: true }));
