// End to end of the helper merge contract: init --from hands a machine to a helper as a part ledger, the
// helper's work is written into the part, merge puts it back, and all runs on the result. Real launcher,
// real checker, on a copy of the shop fixture.
import { test } from "node:test";
import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const REPO = path.resolve(import.meta.dirname, "..", "..", "..");
const STATECHART = process.env.STATECHART_SKILL ?? path.join(os.homedir(), ".agents", "skills", "statechart");
type J = Record<string, any>;

// the ledger's commit: the fixture as committed (a fixed date gives one hash), so that check can count the files
function commitFixture(shop: string): void {
  const env = { ...process.env, GIT_AUTHOR_DATE: "2026-11-30T12:00:00Z", GIT_COMMITTER_DATE: "2026-11-30T12:00:00Z", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  execFileSync("git", ["add", "-A"], { cwd: shop, env });
  execFileSync("git", ["commit", "-qm", "fixture"], { cwd: shop, env });
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: shop, encoding: "utf8" }).trim();
  const lf = path.join(shop, "docs", "state-machines.json");
  fs.writeFileSync(lf, fs.readFileSync(lf, "utf8").replace('"commit": "0000000000"', '"commit": "' + head + '"'));
}

// A user's layout: skills/implicit-to-explicit beside skills/statechart, and the shop as its own repository.
function setup(): { dir: string; shop: string; ledger: string } {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ledger-merge-e2e-")));
  fs.mkdirSync(path.join(dir, "skills"));
  fs.cpSync(path.join(REPO, "skills", "implicit-to-explicit"), path.join(dir, "skills", "implicit-to-explicit"), { recursive: true });
  fs.symlinkSync(STATECHART, path.join(dir, "skills", "statechart"));
  const shop = path.join(dir, "shop");
  fs.cpSync(path.join(REPO, "test", "implicit-to-explicit", "fixture", "shop"), shop, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: shop, stdio: "pipe" });
  commitFixture(shop);
  return { dir, shop, ledger: path.join(shop, "docs", "state-machines.json") };
}

function ledger(dir: string, args: string[], cwd: string): { status: number; out: string } {
  const cmd = [path.join(dir, "skills", "implicit-to-explicit", "scripts", "ledger"), ...args].map((a) => "'" + a.replace(/'/g, "'\\''") + "'").join(" ");
  const env = { HOME: os.homedir(), USER: process.env.USER ?? "", LOGNAME: process.env.USER ?? "", TERM: "dumb", SHELL: "/bin/zsh" };
  const r = spawnSync("/bin/zsh", ["-l", "-c", "cd '" + cwd + "' && " + cmd + " 2>&1"], { env, encoding: "utf8", timeout: 600_000 });
  return { status: r.status ?? 1, out: r.stdout + r.stderr };
}

test("e2e merge: a machine handed out with init --from and merged back gives the fixture ledger, and all passes", () => {
  const { dir, shop, ledger: file } = setup();
  const F: J = JSON.parse(fs.readFileSync(file, "utf8"));
  const X = "order";
  const full = F.machines.find((m: J) => m.id === X);
  const owned = (q: J) => q.leads.every((l: string) => l.startsWith(X + "/"));
  // the main ledger: X pending, its questions removed
  const main: J = JSON.parse(JSON.stringify(F));
  main.machines = F.machines.map((m: J) => (m.id === X ? { id: X, name: m.name, loss: m.loss, treatment: "pending", why: "found, not traced yet" } : m));
  main.questions = F.questions.filter((q: J) => !owned(q));
  fs.writeFileSync(file, JSON.stringify(main, null, 2) + "\n");
  const part = path.join(shop, "docs", "state-machines.order.json");
  const init = ledger(dir, ["init", part, "--from", file, "--machine", X], shop);
  if (init.status !== 0) throw new Error("init --from: " + init.out);
  // the helper's work: X's full machine and its questions
  const p: J = JSON.parse(fs.readFileSync(part, "utf8"));
  if (p.machines.length !== 1 || p.machines[0].treatment !== "pending" || p.questions.length !== 0) throw new Error("part " + JSON.stringify(p));
  p.machines = [full];
  p.questions = F.questions.filter(owned);
  fs.writeFileSync(part, JSON.stringify(p, null, 2) + "\n");
  const check = ledger(dir, ["check", part], shop);
  if (check.status !== 0 || !check.out.includes("0 errors")) throw new Error("check on the part: " + check.out);
  const merge = ledger(dir, ["merge", file, part], shop);
  if (merge.status !== 0 || !merge.out.includes("run ledger next " + file)) throw new Error("merge: " + merge.out);
  const out = JSON.parse(fs.readFileSync(file, "utf8"));
  if (JSON.stringify(out) !== JSON.stringify(F)) throw new Error("merged ledger differs from the fixture:\n" + JSON.stringify(out) + "\n" + JSON.stringify(F));
  const all = ledger(dir, ["all", file], shop);
  if (all.status !== 0) throw new Error("all: " + all.out);
  fs.rmSync(dir, { recursive: true });
});

// A1: init --from refuses an argument that is neither a flag nor a flag's value, so that a second bare id
// is not dropped in silence
test("e2e init --from: a bare second machine id is refused by name, the repeated flag is shown, and no part is written", () => {
  const { dir, shop, ledger: file } = setup();
  const part = path.join(shop, "docs", "state-machines.part.json");
  const r = ledger(dir, ["init", part, "--from", file, "--machine", "gift-card", "order"], shop);
  if (r.status !== 1 || !r.out.includes('"order"') || !r.out.includes("--machine A --machine B") || fs.existsSync(part)) throw new Error("init: " + r.status + " " + r.out);
  fs.rmSync(dir, { recursive: true });
});
