// End to end of the helper merge contract: init --from hands a machine to a helper as a part ledger, the
// helper's work is written into the part, merge puts it back, and all runs on the result. Real launcher,
// real checker, on a copy of the shop fixture.
import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const REPO = path.resolve(import.meta.dirname, "..", "..", "..");
const STATECHART = process.env.STATECHART_SKILL ?? path.join(REPO, "skills", "statechart");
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
  // Register the replay through set so the handoff binds its actual contents.
  const recorded = ledger(dir, ["set", part, "machines", JSON.stringify([full])], shop);
  assert.equal(recorded.status, 0, recorded.out);
  const questions = ledger(dir, ["set", part, "questions", JSON.stringify(F.questions.filter(owned))], shop);
  assert.equal(questions.status, 0, questions.out);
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

function handoff(t: import("node:test").TestContext) {
  const { dir, shop, ledger: file } = setup();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const part = path.join(shop, "docs/state-machines.card.json");
  const run = (...args: string[]) => ledger(dir, args, shop);
  const init = run("init", part, "--from", file, "--machine", "gift-card");
  assert.equal(init.status, 0, init.out);
  const original = fs.readFileSync(file, "utf8");
  function refuseMerge(reason: RegExp) {
    const result = run("merge", file, part);
    assert.equal(result.status, 1, result.out);
    assert.match(result.out, reason);
    assert.equal(fs.readFileSync(file, "utf8"), original);
  }
  return { dir, shop, file, part, run, refuseMerge };
}

test("a part cannot decide for the owner or publish over the main report", (t) => {
  const { run, part, file } = handoff(t);
  const q = { id: "Q100", leads: [], asks: "Allow it?", recommended: "keep", because: "Same rule.", answer: null };
  assert.equal(run("set", part, "questions[+]", JSON.stringify(q)).status, 0);
  const before = fs.readFileSync(part, "utf8");
  for (const [command, ...args] of [["answer", "Q100", "--keep"], ["set", "questions[Q100].answer", '"keep"'], ["set", "partSource", "--delete"], ["page"], ["report"], ["pictures"], ["all"]]) {
    const result = run(command, part, ...args);
    assert.equal(result.status, 1, result.out);
    assert.match(result.out, /part/i);
    assert.equal(fs.readFileSync(part, "utf8"), before);
  }
  assert.doesNotMatch(run("next", part).out, /ledger (page|all|answer) /);
  assert.equal(run("merge", file, part).status, 0);
  assert.equal(run("answer", file, "Q100", "--keep").status, 0);
});

test("hand-edited answers cannot enter the main ledger through merge", (t) => {
  const { part, refuseMerge } = handoff(t);
  const copy = JSON.parse(fs.readFileSync(part, "utf8"));
  copy.questions.push({ id: "Q100", leads: [], asks: "Keep it?", recommended: "keep", because: "Same rule.", answer: "keep" });
  fs.writeFileSync(part, JSON.stringify(copy));
  refuseMerge(/answer/);
});

test("parts return unresolved decisions to the main audit instead of directing owner answers or unrelated reading", (t) => {
  const { run, file, part } = handoff(t);
  const completed = JSON.parse(run("show", file, "fulfilment-job", "--json").out);
  completed.id = "gift-card";
  const question = { id: "Q100", leads: [], asks: "Keep it?", recommended: "keep", because: "Same rule.", answer: null };
  assert.equal(run("set", part, "questions[+]", JSON.stringify(question)).status, 0);
  assert.equal(run("set", part, "machines[gift-card]", JSON.stringify(completed)).status, 0);
  const next = run("next", part, "--json");
  assert.equal(next.status, 0, next.out);
  assert.equal(JSON.parse(next.out).kind, "return part", next.out);
  assert.doesNotMatch(next.out, /ledger (answer|all|page) |Ask the ready ones/);
});

test("handing off inside a covered folder must not create a part that changes its own snapshot", (t) => {
  const { shop, run, file } = handoff(t);
  const clone = path.join(shop, "src/orders/main.json");
  fs.copyFileSync(file, clone);
  const part = path.join(shop, "src/orders/new-part.json");
  const result = run("init", part, "--from", clone, "--machine", "gift-card");
  assert.equal(result.status, 1, result.out);
  assert.match(result.out, /coverage/);
  assert.equal(fs.existsSync(part), false);
});

test("a change to the main coverage requires a new handoff even if the old areas match", (t) => {
  const { shop, run, file, part } = handoff(t);
  const added = { area: "README.md", inScope: true, files: 1, read: "in full", by: "agent", machines: [] };
  assert.equal(run("set", file, "coverage[+]", JSON.stringify(added)).status, 0);
  fs.appendFileSync(path.join(shop, added.area), "\nA new rule.\n");
  const expanded = fs.readFileSync(file, "utf8");
  const result = run("merge", file, part);
  assert.equal(result.status, 1, result.out);
  assert.match(result.out, /coverage/);
  assert.equal(fs.readFileSync(file, "utf8"), expanded);
});

test("a new replay beside source is allowed only when named; existing tests remain inputs", (t) => {
  const { shop, run, part, file, refuseMerge } = handoff(t);
  const replay = "src/gift-cards/card.test.ts";
  const lead = { id: "L1", kind: "a stuck state", text: "A second claim fails.", result: "cleared",
    mark: "replayed", replay, clearedBy: ["src/gift-cards/card.ts:1"] };
  fs.writeFileSync(path.join(shop, replay), "// added replay\n");
  refuseMerge(/source/);
  const assign = run("set", part, "machines[gift-card].leads", JSON.stringify([lead]));
  assert.equal(assign.status, 0, assign.out);
  const check = run("check", part);
  assert.equal(check.status, 0, check.out);
  const original = path.join(shop, "src/orders/order.test.ts");
  const saved = fs.readFileSync(original);
  fs.appendFileSync(original, "// a different test\n");
  refuseMerge(/source/);
  fs.writeFileSync(original, saved);
  const merged = run("merge", file, part);
  assert.equal(merged.status, 0, merged.out);
});

for (const replay of ["src/gift-cards/CardTest.php", "src/gift-cards/card.test.ts", "checks/custom.case"]) {
  test("a returned replay keeps its original bytes and mode: " + replay, (t) => {
    const { shop, run, part, file, refuseMerge } = handoff(t);
    const target = path.join(shop, replay);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const lead = { id: "L1", kind: "a stuck state", text: "A second claim fails.", result: "cleared",
      mark: "replayed", replay, clearedBy: ["src/gift-cards/card.ts:1"] };
    fs.writeFileSync(target, "// original replay\n");
    const record = run("set", part, "machines[gift-card].leads", JSON.stringify([lead]));
    assert.equal(record.status, 0, record.out);
    assert.equal(run("check", part).status, 0);
    fs.writeFileSync(target, "// replaced replay\n");
    assert.equal(run("check", part).status, 1);
    refuseMerge(/replay/);
    fs.writeFileSync(target, "// original replay\n");
    const mode = fs.statSync(target).mode;
    fs.chmodSync(target, mode ^ 0o100);
    refuseMerge(/replay/);
    fs.chmodSync(target, mode);
    const merged = run("merge", file, part);
    assert.equal(merged.status, 0, merged.out);
  });
}

test("a pending machine can return its linked questions without losing a main owner decision", (t) => {
  const { shop, file, run } = handoff(t);
  const order = JSON.parse(run("show", file, "order", "--json").out);
  order.treatment = "pending";
  order.why = "Check again.";
  delete order.model;
  assert.equal(run("set", file, "machines[order]", JSON.stringify(order)).status, 0);
  assert.equal(run("answer", file, "Q1", "--keep").status, 0);
  const part = path.join(shop, "docs/state-machines.order.json");
  const init = run("init", part, "--from", file, "--machine", "order");
  assert.equal(init.status, 0, init.out);
  const check = run("check", part);
  assert.equal(check.status, 0, check.out);
  const question = (from: string) => JSON.parse(run("show", from, "Q1", "--json").out);
  assert.equal(question(part).answer, null);
  const result = run("merge", file, part);
  assert.equal(result.status, 0, result.out);
  assert.equal(question(file).answer, "keep");
  assert.equal(run("set", part, "questions[Q1].asks", '"A different question?"').status, 0);
  assert.equal(run("merge", file, part).status, 1);
  assert.equal(question(file).answer, "keep");
});

test("old parts without a source snapshot need a fresh handoff", (t) => {
  const { part, refuseMerge } = handoff(t);
  const old = JSON.parse(fs.readFileSync(part, "utf8"));
  delete old.partSource;
  delete old.partFiles;
  fs.writeFileSync(part, JSON.stringify(old));
  refuseMerge(/init .*--from/);
});

test("check and merge require the referenced replay and attempt files even in an older audit", (t) => {
  const { run, shop, file, refuseMerge } = handoff(t);
  for (const name of ["late-payment", "ship-unpaid"]) {
    const testFile = path.join(shop, "tests", name + ".test.ts");
    const saved = fs.readFileSync(testFile);
    fs.unlinkSync(testFile);
    const check = run("check", file, "--done");
    assert.equal(check.status, 1, check.out);
    assert.match(check.out, /no such file: "tests\//);
    if (name === "late-payment") assert.match(check.out, /\.replay:/);
    assert.match(check.out, /\.attempt\.test:/);
    refuseMerge(/no such file/);
    fs.writeFileSync(testFile, saved);
  }
  assert.equal(run("check", file).status, 0);
});

test("a handoff detects staged, unstaged, deleted and new covered files without changing the main ledger", (t) => {
  const { shop, run, file, part, refuseMerge } = handoff(t);
  const tracked = path.join(shop, "src/orders/order.ts");
  const original = fs.readFileSync(tracked);
  const extra = path.join(shop, "src/orders/new file.ts");
  const git = (...args: string[]) => execFileSync("git", args, { cwd: shop });
  fs.appendFileSync(tracked, "// pending edit\n");
  refuseMerge(/source/);
  git("add", "src/orders/order.ts");
  refuseMerge(/source/);
  fs.unlinkSync(tracked);
  refuseMerge(/source/);
  fs.writeFileSync(tracked, original);
  git("add", "src/orders/order.ts");
  fs.writeFileSync(extra, "local");
  refuseMerge(/source/);
  fs.unlinkSync(extra);
  assert.equal(run("merge", file, part).status, 0);
});

test("a second working copy needs the same uncommitted inputs, not just the same commit", (t) => {
  const { dir, shop, file, run } = handoff(t);
  const source = "src/gift-cards/card.ts";
  const relative = "docs/state-machines.local.json";
  const clone = path.join(dir, "copy");
  execFileSync("git", ["clone", "-q", shop, clone]);
  fs.appendFileSync(path.join(shop, source), "// only in the working copy\n");
  const init = run("init", relative, "--from", file, "--machine", "gift-card");
  assert.equal(init.status, 0, init.out);
  fs.copyFileSync(path.join(shop, relative), path.join(clone, relative));
  const check = () => ledger(dir, ["check", relative], clone);
  const mismatch = check();
  assert.equal(mismatch.status, 1, mismatch.out);
  assert.match(mismatch.out, /source/);
  fs.copyFileSync(path.join(shop, source), path.join(clone, source));
  assert.equal(check().status, 0);
  const write = ledger(dir, ["set", relative, "machines[gift-card].why", '"Needs a closer look."'], clone);
  assert.equal(write.status, 0, write.out);
  fs.copyFileSync(path.join(clone, relative), path.join(shop, relative));
  const merged = run("merge", file, relative);
  assert.equal(merged.status, 0, merged.out);
  assert.match(run("show", file, "gift-card", "--json").out, /Needs a closer look/);
});
