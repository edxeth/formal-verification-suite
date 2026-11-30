// Regression tests for bin/everystate-java and bin/statechart-everystate-check (review of 2026-11-30).
// The invariant under test: a spec in a repository that declares everystate runs exactly that pin or the
// stand-in stops with exit 2; it never falls back silently. Unpinned specs run the fallback.
// Run: node --test test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const repo = path.resolve(import.meta.dirname, "..");
const standIn = path.join(repo, "bin/everystate-java");
const gate = path.join(repo, "bin/statechart-everystate-check");
const tuple = `${process.platform}-${process.arch}`;

// A fake everystate: answers --version with its version and "java ..." with "ENGINE <name>".
function fakeEverystate(file, version, name = version) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `#!/bin/sh\ncase "$1" in --version) echo "everystate ${version}" ;; *) echo "ENGINE ${name}" ;; esac\n`, { mode: 0o755 });
}

function sandbox() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "fv-test-")));
  const home = path.join(root, "home");
  fakeEverystate(path.join(home, ".local/share/everystate/everystate"), "9.9.9", "fallback");
  return { root, home };
}

function repoWith(root, name, files) {
  const dir = path.join(root, name);
  fs.mkdirSync(path.join(dir, ".git"), { recursive: true });
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), content);
  }
  return dir;
}

function installed(dir, version, nativeVersion = version) {
  fs.mkdirSync(path.join(dir, "node_modules/everystate"), { recursive: true });
  fs.writeFileSync(path.join(dir, "node_modules/everystate/package.json"), JSON.stringify({ name: "everystate", version }));
  fakeEverystate(path.join(dir, "node_modules/everystate/native", tuple, "everystate"), nativeVersion, `pin-${nativeVersion}`);
}

function run(home, library, extraEnv = {}) {
  const env = { ...process.env, HOME: home, ...extraEnv };
  delete env.EVERYSTATE_BINARY;
  Object.assign(env, extraEnv);
  return spawnSync(standIn, [`-DTLA-Library=${library}`, "tlc2.TLC"], { env, encoding: "utf8", timeout: 10000 });
}

const pkg = (deps) => JSON.stringify(deps);

test("outside any repository the fallback runs", () => {
  const { root, home } = sandbox();
  fs.mkdirSync(path.join(root, "loose"));
  const r = run(home, path.join(root, "loose"));
  assert.equal(r.status, 0);
  assert.match(r.stdout, /ENGINE fallback/);
});

test("a repository that declares no everystate runs the fallback", () => {
  const { root, home } = sandbox();
  const dir = repoWith(root, "r", { "package.json": pkg({ name: "x" }) });
  assert.match(run(home, dir).stdout, /ENGINE fallback/);
});

for (const field of ["dependencies", "optionalDependencies", "devDependencies"]) {
  test(`an exact pin in ${field} runs the installed pin`, () => {
    const { root, home } = sandbox();
    const dir = repoWith(root, "r", { "package.json": pkg({ [field]: { everystate: "0.4.1" } }) });
    installed(dir, "0.4.1");
    const r = run(home, dir);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /ENGINE pin-0.4.1/);
  });
}

test("a workspace member uses the copy hoisted to the repository root", () => {
  const { root, home } = sandbox();
  const dir = repoWith(root, "r", { "package.json": pkg({ workspaces: ["pkg/*"] }), "pkg/a/package.json": pkg({ devDependencies: { everystate: "0.4.1" } }) });
  installed(dir, "0.4.1");
  const r = run(home, path.join(dir, "pkg/a"));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /ENGINE pin-0.4.1/);
});

test("a symlinked spec folder resolves to the same pin as its real path", () => {
  const { root, home } = sandbox();
  const dir = repoWith(root, "r", { "package.json": pkg({ devDependencies: { everystate: "0.4.1" } }), "spec/S.tla": "" });
  installed(dir, "0.4.1");
  fs.symlinkSync(path.join(dir, "spec"), path.join(root, "alias with space"));
  assert.match(run(home, path.join(root, "alias with space")).stdout, /ENGINE pin-0.4.1/);
});

test("a package.json with a byte-order mark is read", () => {
  const { root, home } = sandbox();
  const dir = repoWith(root, "r", { "package.json": "\uFEFF" + pkg({ devDependencies: { everystate: "0.4.1" } }) });
  installed(dir, "0.4.1");
  assert.match(run(home, dir).stdout, /ENGINE pin-0.4.1/);
});

const refusals = [
  ["a pin that is not installed", (dir) => fs.writeFileSync(path.join(dir, "package.json"), pkg({ devDependencies: { everystate: "0.4.1" } })), /no node_modules\/everystate is installed/],
  ["an installed version that differs from the pin", (dir) => { fs.writeFileSync(path.join(dir, "package.json"), pkg({ devDependencies: { everystate: "0.4.1" } })); installed(dir, "0.4.4"); }, /pins everystate 0.4.1, but .* is 0.4.4/],
  ["a native binary whose own version differs", (dir) => { fs.writeFileSync(path.join(dir, "package.json"), pkg({ devDependencies: { everystate: "0.4.1" } })); installed(dir, "0.4.1", "0.4.4"); }, /reports 0.4.4/],
  ["a range instead of an exact version", (dir) => fs.writeFileSync(path.join(dir, "package.json"), pkg({ devDependencies: { everystate: "^0.4.1" } })), /pin an exact version/],
  ["an unreadable package.json", (dir) => fs.writeFileSync(path.join(dir, "package.json"), "{ nope"), /cannot parse .*package.json/],
];
for (const [name, setup, message] of refusals) {
  test(`${name} stops with exit 2 instead of falling back`, () => {
    const { root, home } = sandbox();
    const dir = repoWith(root, "r", {});
    setup(dir);
    const r = run(home, dir);
    assert.equal(r.status, 2);
    assert.match(r.stderr, message);
    assert.doesNotMatch(r.stdout, /ENGINE/);
  });
}

test("EVERYSTATE_BINARY next to a repository pin stops with exit 2", () => {
  const { root, home } = sandbox();
  const dir = repoWith(root, "r", { "package.json": pkg({ devDependencies: { everystate: "0.4.1" } }) });
  installed(dir, "0.4.1");
  const r = run(home, dir, { EVERYSTATE_BINARY: "/bin/true" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /EVERYSTATE_BINARY/);
});

test("a relative, missing library folder ends promptly", () => {
  const { home } = sandbox();
  const r = run(home, "missing-folder");
  assert.notEqual(r.error?.code, "ETIMEDOUT");
  assert.match(r.stdout, /ENGINE fallback/);
});

test("two library folders stop with exit 2", () => {
  const { home } = sandbox();
  const r = spawnSync(standIn, ["-DTLA-Library=/a", "-DTLA-Library=/b"], { env: { ...process.env, HOME: home }, encoding: "utf8" });
  assert.equal(r.status, 2);
});

// The gate runs statechart's real corpus (about 10 s each) with the real installed skill.
const fallbackBinary = path.join(os.homedir(), ".local/share/everystate/everystate");

test("the gate rejects a candidate that fails every check", () => {
  const { root } = sandbox();
  const broken = path.join(root, "broken");
  const version = /^everystate (\S+)/.exec(spawnSync(fallbackBinary, ["--version"], { encoding: "utf8" }).stdout)[1];
  fs.writeFileSync(broken, `#!/bin/sh\ncase "$1" in --version) echo "everystate ${version}" ;; *) exit 71 ;; esac\n`, { mode: 0o755 });
  const r = spawnSync(gate, [broken], { encoding: "utf8", env: { ...process.env, EVERYSTATE_BIN: fallbackBinary } });
  assert.notEqual(r.status, 0);
  assert.doesNotMatch(r.stdout, /^ok$/m);
});

test("the gate passes a healthy candidate whose path holds a space", () => {
  const { root } = sandbox();
  const candidate = path.join(root, "release candidate", "everystate");
  fs.mkdirSync(path.dirname(candidate));
  fs.copyFileSync(fallbackBinary, candidate);
  fs.chmodSync(candidate, 0o755);
  const r = spawnSync(gate, [candidate], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^ok$/m);
});
