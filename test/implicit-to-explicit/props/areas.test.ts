// Eighth batch: file counts of coverage areas from git at the ledger's commit, against real git.
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as hegel from "@hegeldev/hegel";
import * as gs from "@hegeldev/hegel/generators";
import { gitListFiles, isTestFile } from "../../../skills/implicit-to-explicit/scripts/ledger.ts";
import { validate } from "../../../skills/implicit-to-explicit/scripts/validate.ts";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ledger-areas-")));
const git = (...a: string[]) => execFileSync("git", a, { cwd: root, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
git("init", "-q");
const POOL = ["src/a/x.ts", "src/a/y.ts", "src/a/deep/z.ts", "src/a/x.test.ts", "src/a/tests/t.ts", "src/ab/w.ts", "src/b.ts", "lib/one.ts", "src/a/__tests__/u.ts"];
const AREAS = ["src/a", "src/a/deep", "src/ab", "src/b.ts", "lib", "lib/one.ts", "src/c", "src/a/x.ts"];

test("areas: the count of each area equals the non-test files git holds under it at the commit; a missing area is named", () =>
  hegel.test((tc) => {
    // the commit: a drawn set of files; afterwards the working tree adds and removes others, which must not count
    for (const f of POOL) fs.rmSync(path.join(root, f), { force: true });
    const at = POOL.filter(() => tc.draw(gs.booleans(), "file"));
    tc.assume(at.length > 0);
    for (const f of at) {
      fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
      fs.writeFileSync(path.join(root, f), "x\n");
    }
    git("add", "-A");
    git("commit", "-qm", "c", "--allow-empty");
    const commit = git("rev-parse", "HEAD").trim();
    for (const f of POOL.filter(() => tc.draw(gs.booleans(), "later"))) {
      if (fs.existsSync(path.join(root, f))) fs.rmSync(path.join(root, f));
      else {
        fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
        fs.writeFileSync(path.join(root, f), "x\n");
      }
    }
    const area = tc.draw(gs.sampledFrom(AREAS), "area");
    const under = at.filter((f) => f === area || f.startsWith(area + "/"));
    const want = under.length === 0 ? null : under.filter((f) => !isTestFile(f)).length;
    const files = tc.draw(gs.integers({ minValue: 0, maxValue: 5 }), "files");
    const l = { schema: "implicit-to-explicit/ledger@1", project: "p", scope: "s", commit, updated: "u", coverage: [{ area, inScope: true, files, read: "in full", by: "agent", machines: [] }], machines: [], questions: [] };
    const errs = validate(l, { ledgerDir: "", exists: () => true, count: (a) => {
      const fs2 = gitListFiles(root, commit, a);
      return fs2.length === 0 ? null : fs2.filter((f) => !isTestFile(f)).length;
    } }).errors;
    const got = errs.map((e) => e.path + " " + e.message);
    if (want === null) {
      if (got.length !== 1 || !got[0].startsWith("coverage[0].area") || !got[0].includes(JSON.stringify(area))) throw new Error(area + " missing at the commit: " + JSON.stringify(got));
    } else if (want === files ? got.length !== 0 : got.length !== 1 || !got[0].startsWith("coverage[0].files") || !got[0].includes(" " + want + " ")) throw new Error(area + " holds " + want + ", ledger " + files + ": " + JSON.stringify(got));
  }, { testCases: 40 }));

test("areas: a commit that is not in the repository is a rule 1 error at commit", () => {
  const l = { schema: "implicit-to-explicit/ledger@1", project: "p", scope: "s", commit: "abcdef0", updated: "u", coverage: [{ area: "src", inScope: true, files: 1, read: "in full", by: "agent", machines: [] }], machines: [], questions: [] };
  const errs = validate(l, { ledgerDir: "", exists: () => true, count: (a) => gitListFiles(root, "abcdef0", a).length }).errors;
  if (errs.length !== 1 || errs[0].path !== "commit" || !errs[0].message.includes('"abcdef0"')) throw new Error(JSON.stringify(errs));
});

test("eleventh batch: the test-file rule names the test files of JavaScript, Go, Python and Ruby", () => {
  const tests = ["src/x.test.ts", "a/b.spec.js", "tests/u.ts", "a/__tests__/v.ts", "pkg/x_test.go", "lib/test_x.py", "lib/x_test.py", "app/x_spec.rb", "app/x_test.rb", "spec/models/m.rb"];
  const code = ["src/x.ts", "pkg/x.go", "lib/x.py", "app/x.rb", "lib/latest_x.py", "src/contest.ts", "specs.ts", "app/inspect.rb"];
  for (const f of tests) if (!isTestFile(f)) throw new Error("not a test file: " + f);
  for (const f of code) if (isTestFile(f)) throw new Error("a test file: " + f);
});

test.after(() => fs.rmSync(root, { recursive: true, force: true }));
