// Tests of this repository's fork (AGENTS.md): try runs the everystate that $JAVA --which (this setup's stand-in,
// bin/everystate-java) picks for the spec's folder, the one statechart runs (a declared pin or exit 2, never a fallback,
// never npx, never Java); and the tool finds statechart beside the installed skill folder when that folder is a symlink.
// Fake everystate binaries and a fake statechart; the real bin/everystate-java of this repository.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const REPO = path.resolve(import.meta.dirname, "..", "..", "..");
const SKILL = path.join(REPO, "skills", "implicit-to-explicit");
const TUPLE = process.platform + "-" + process.arch;
const SYSTEM = "/usr/bin:/bin";

// the shop fixture as its own repository at a commit, so that the ledger checks clean
function shop(root: string): string {
  const dir = path.join(root, "shop");
  fs.cpSync(path.join(REPO, "test", "implicit-to-explicit", "fixture", "shop"), dir, { recursive: true });
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["add", "-A"], { cwd: dir, env });
  execFileSync("git", ["commit", "-qm", "fixture"], { cwd: dir, env });
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
  const lf = path.join(dir, "docs", "state-machines.json");
  fs.writeFileSync(lf, fs.readFileSync(lf, "utf8").replace('"commit": "0000000000"', '"commit": "' + head + '"'));
  return dir;
}

// A fake everystate: --version answers with its version; any other call notes its name in the log and gives the
// JSON line of a simulation that found no break.
function fakeEverystate(file: string, version: string, name: string, log: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '#!/bin/sh\ncase "$1" in --version) echo "everystate ' + version + '" ;; *) echo ' + name + " >> '" + log + "'; echo '{\"status\":\"ok\",\"mode\":\"simulate\",\"traces\":1}' ;; esac\n", { mode: 0o755 });
}

function sandbox() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ledger-fork-")));
  const home = path.join(root, "home");
  const log = path.join(root, "engines.log");
  const fallback = path.join(home, ".local", "share", "everystate", "everystate");
  fakeEverystate(fallback, "9.9.9", "fallback", log);
  return { root, home, log, fallback, shop: shop(root) };
}

// statechart runs $JAVA when TLA2TOOLS is set; the tests set JAVA to this checkout's stand-in, as
// bin/statechart-everystate-check does, and PATH to node and the system folders only
const STAND_IN = path.join(REPO, "bin", "everystate-java");
const NODE_PATH = path.dirname(process.execPath) + ":" + SYSTEM;
function ledger(home: string, pathVar: string, args: string[], cwd: string, setup: Record<string, string> = { JAVA: STAND_IN, TLA2TOOLS: "everystate" }) {
  const env = { HOME: home, PATH: pathVar, TERM: "dumb", ...setup };
  const r = spawnSync(path.join(SKILL, "scripts", "ledger"), args, { cwd, env, encoding: "utf8", timeout: 60_000 });
  return { status: r.status, out: r.stdout, err: r.stderr };
}
const ran = (log: string) => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n") : []);
function pinTo(s: { shop: string; log: string }, version: string): string {
  fs.writeFileSync(path.join(s.shop, "package.json"), JSON.stringify({ devDependencies: { everystate: version } }));
  fs.mkdirSync(path.join(s.shop, "node_modules", "everystate"), { recursive: true });
  fs.writeFileSync(path.join(s.shop, "node_modules", "everystate", "package.json"), JSON.stringify({ name: "everystate", version }));
  const pin = path.join(s.shop, "node_modules", "everystate", "native", TUPLE, "everystate");
  fakeEverystate(pin, version, "pin", s.log);
  return pin;
}

test("fork: try in a repository with no everystate pin runs the fallback that $JAVA picks", () => {
  const s = sandbox();
  const r = ledger(s.home, NODE_PATH, ["try", "docs/state-machines.json", "--runs", "3"], s.shop);
  assert.equal(r.status, 0, r.out + r.err);
  assert.ok(r.out.startsWith("try: checker everystate 9.9.9 at " + s.fallback + " (picked by " + STAND_IN + ")\n"), r.out);
  assert.match(r.out, /order\/MC_code\.cfg: no break in 3 runs/);
  assert.deepEqual(new Set(ran(s.log)), new Set(["fallback"]));
  fs.rmSync(s.root, { recursive: true });
});

test("fork: try in a repository that pins everystate runs exactly the installed pin", () => {
  const s = sandbox();
  const pin = pinTo(s, "0.4.1");
  const r = ledger(s.home, NODE_PATH, ["try", "docs/state-machines.json", "--runs", "3"], s.shop);
  assert.equal(r.status, 0, r.out + r.err);
  assert.ok(r.out.startsWith("try: checker everystate 0.4.1 at " + pin + " (picked by " + STAND_IN + ")\n"), r.out);
  assert.deepEqual(new Set(ran(s.log)), new Set(["pin"]));
  fs.rmSync(s.root, { recursive: true });
});

test("fork: try with a declared pin that is not installed stops with exit 2 naming the package.json, and runs nothing", () => {
  const s = sandbox();
  fs.writeFileSync(path.join(s.shop, "package.json"), JSON.stringify({ devDependencies: { everystate: "0.4.1" } }));
  const r = ledger(s.home, NODE_PATH, ["try", "docs/state-machines.json", "--runs", "3"], s.shop);
  assert.equal(r.status, 2, r.out + r.err);
  assert.ok(r.err.includes(path.join(s.shop, "package.json") + " pins everystate 0.4.1, but no node_modules/everystate is installed"), r.err);
  assert.doesNotMatch(r.out, /no break/);
  assert.deepEqual(ran(s.log), []);
  fs.rmSync(s.root, { recursive: true });
});

// review F1: the engine is picked and checked again before each simulation, so a pin replaced during a run is refused
test("fork: a pinned binary replaced by another version during try is refused before the next simulation", () => {
  const s = sandbox();
  const pin = pinTo(s, "1.0.0");
  // the first simulation replaces the pinned binary with one that reports 2.0.0, as an install would
  const next = path.join(s.root, "next-engine");
  fakeEverystate(next, "2.0.0", "replacement", s.log);
  fs.writeFileSync(pin, '#!/bin/sh\ncase "$1" in --version) echo "everystate 1.0.0" ;; *) echo pin >> \'' + s.log + "'; mv '" + next + "' '" + pin + "'; echo '{\"status\":\"ok\",\"mode\":\"simulate\",\"traces\":1}' ;; esac\n", { mode: 0o755 });
  const r = ledger(s.home, NODE_PATH, ["try", "docs/state-machines.json", "--runs", "3"], s.shop);
  assert.equal(r.status, 2, r.out + r.err);
  assert.match(r.err, /reports 2\.0\.0, but .*package\.json pins 1\.0\.0/);
  assert.deepEqual(ran(s.log), ["pin"]);
  fs.rmSync(s.root, { recursive: true });
});

// review F2: statechart runs $JAVA, so try asks $JAVA, never an everystate-java, everystate or npx found on PATH
test("fork: try asks $JAVA, not an everystate-java on PATH", () => {
  const s = sandbox();
  const bin = path.join(s.root, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "everystate-java"), "#!/bin/sh\necho path-picker >> '" + s.log + "'\necho /bin/false\n", { mode: 0o755 });
  const r = ledger(s.home, bin + ":" + NODE_PATH, ["try", "docs/state-machines.json", "--runs", "3"], s.shop);
  assert.equal(r.status, 0, r.out + r.err);
  assert.ok(r.out.startsWith("try: checker everystate 9.9.9 at " + s.fallback + " (picked by " + STAND_IN + ")\n"), r.out);
  assert.deepEqual(new Set(ran(s.log)), new Set(["fallback"]));
  fs.rmSync(s.root, { recursive: true });
});

for (const [name, setup] of [["JAVA", { TLA2TOOLS: "everystate" }], ["TLA2TOOLS", { JAVA: STAND_IN }], ["JAVA (empty)", { JAVA: "", TLA2TOOLS: "everystate" }], ["TLA2TOOLS (empty)", { JAVA: STAND_IN, TLA2TOOLS: "" }]] as const) {
  test("fork: try without " + name + " stops with exit 2, since statechart may then pick Java and TLC another way, and runs no everystate", () => {
    const s = sandbox();
    // an everystate-java, an everystate and npx on PATH must not stand in for $JAVA
    const bin = path.join(s.root, "bin");
    fakeEverystate(path.join(bin, "everystate"), "0.4.3", "path", s.log);
    fs.writeFileSync(path.join(bin, "npx"), "#!/bin/sh\necho npx >> '" + s.log + "'\nexit 1\n", { mode: 0o755 });
    fs.symlinkSync(STAND_IN, path.join(bin, "everystate-java"));
    const r = ledger(s.home, bin + ":" + NODE_PATH, ["try", "docs/state-machines.json", "--runs", "3"], s.shop, setup);
    assert.equal(r.status, 2, r.out + r.err);
    assert.match(r.err, /try: JAVA and TLA2TOOLS must both be set .*try cannot tell which checker statechart runs, so it refuses/);
    assert.deepEqual(ran(s.log), []);
    fs.rmSync(s.root, { recursive: true });
  });
}

// closure review F2: statechart runs $JAVA from a temporary folder, so a JAVA that resolves by folder or PATH can name
// another program there than here; try accepts only an absolute JAVA
for (const java of ["everystate-java", "bin/everystate-java", "./bin/everystate-java"]) {
  test("fork: try with the relative JAVA " + JSON.stringify(java) + " stops with exit 2 and runs no everystate", () => {
    const s = sandbox();
    const bin = path.join(s.shop, "bin");
    fs.mkdirSync(bin);
    fs.symlinkSync(STAND_IN, path.join(bin, "everystate-java"));
    const r = ledger(s.home, bin + ":" + NODE_PATH, ["try", "docs/state-machines.json", "--runs", "3"], s.shop, { JAVA: java, TLA2TOOLS: "everystate" });
    assert.equal(r.status, 2, r.out + r.err);
    assert.ok(r.err.includes("try: JAVA must be an absolute path"), r.err);
    assert.deepEqual(ran(s.log), []);
    fs.rmSync(s.root, { recursive: true });
  });
}

// The installed layout: ~/.agents/skills/implicit-to-explicit is a symlink to this repository's skills folder, and
// statechart is installed beside the link only (this repository's skills/ has no statechart).
test("fork: runs finds statechart beside a symlinked skill folder", () => {
  const s = sandbox();
  const skills = path.join(s.root, "skills");
  fs.mkdirSync(path.join(skills, "statechart", "scripts"), { recursive: true });
  fs.symlinkSync(SKILL, path.join(skills, "implicit-to-explicit"));
  const called = path.join(s.root, "statechart.called");
  // a fake statechart that notes the call and writes nothing, so runs stops after the first config
  fs.writeFileSync(path.join(skills, "statechart", "scripts", "statechart"), "#!/bin/sh\necho \"$@\" >> '" + called + "'\nexit 2\n", { mode: 0o755 });
  const env = { HOME: s.home, PATH: NODE_PATH, TERM: "dumb", JAVA: STAND_IN, TLA2TOOLS: "everystate" };
  const r = spawnSync(path.join(skills, "implicit-to-explicit", "scripts", "ledger"), ["runs", "docs/state-machines.json", "--machine", "order"], { cwd: s.shop, env, encoding: "utf8", timeout: 60_000 });
  const out = r.stdout + r.stderr;
  assert.doesNotMatch(out, /no statechart skill/);
  assert.ok(fs.existsSync(called), "the statechart beside the link did not run:\n" + out);
  assert.match(fs.readFileSync(called, "utf8"), /Order\.tla --config .*MC_code\.cfg/);
  fs.rmSync(s.root, { recursive: true });
});
