// Regression tests for bin/everystate-java and bin/statechart-everystate-check (review of 2026-11-30).
// The invariant under test: a spec in a repository that declares everystate runs exactly that pin or the
// stand-in stops with exit 2; it never falls back silently. Unpinned specs run the fallback.
// Run: node --test test/
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import fc from "fast-check";

const repo = path.resolve(import.meta.dirname, "..");
const standIn = path.join(repo, "bin/everystate-java");
const gate = path.join(repo, "bin/statechart-everystate-check");
const tuple = `${process.platform}-${process.arch}`;

// A fake everystate: answers --version with its version and "java ..." with "ENGINE <name>".
function fakeEverystate(file, version, name = version) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `#!/bin/sh\ncase "$1" in --version) echo "everystate ${version}" ;; *) echo "ENGINE ${name}" ;; esac\n`, { mode: 0o755 });
}

// Every sandbox is removed after its test, also when the test fails.
const sandboxes = [];
afterEach(() => {
  for (const root of sandboxes.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function sandbox() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "fv-test-")));
  sandboxes.push(root);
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
  // review F3: a declaring or installed package.json that cannot be read, or is JSON but no object, names its file
  ["a declaring package.json without read permission", (dir) => { fs.writeFileSync(path.join(dir, "package.json"), pkg({ devDependencies: { everystate: "0.4.1" } })); fs.chmodSync(path.join(dir, "package.json"), 0); }, /cannot read .*\/r\/package\.json/],
  ["a package.json that is JSON null", (dir) => fs.writeFileSync(path.join(dir, "package.json"), "null"), /\/r\/package\.json is not a JSON object/],
  ["an installed package.json without read permission", (dir) => { fs.writeFileSync(path.join(dir, "package.json"), pkg({ devDependencies: { everystate: "0.4.1" } })); installed(dir, "0.4.1"); fs.chmodSync(path.join(dir, "node_modules/everystate/package.json"), 0); }, /cannot read .*node_modules\/everystate\/package\.json/],
  // closure review F3: an existing package.json entry whose target cannot be read is refused, not treated as absent
  ["a declaring package.json that is a symlink to a missing file", (dir) => fs.symlinkSync(path.join(dir, "gone.json"), path.join(dir, "package.json")), /cannot read .*\/r\/package\.json/],
  ["an installed package.json that is JSON null", (dir) => { fs.writeFileSync(path.join(dir, "package.json"), pkg({ devDependencies: { everystate: "0.4.1" } })); installed(dir, "0.4.1"); fs.writeFileSync(path.join(dir, "node_modules/everystate/package.json"), "null"); }, /node_modules\/everystate\/package\.json is not a JSON object/],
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

// closure review F3: a nearer installed copy whose package.json cannot be read must not be skipped for a hoisted copy.
test("an unreadable nearer installed copy stops both modes with exit 2 instead of running the hoisted copy", () => {
  const { root, home } = sandbox();
  const dir = repoWith(root, "r", { "package.json": pkg({ devDependencies: { everystate: "0.4.1" } }) });
  installed(dir, "0.4.1");
  const member = path.join(dir, "member");
  fs.mkdirSync(path.join(member, "node_modules/everystate"), { recursive: true });
  fs.writeFileSync(path.join(member, "package.json"), pkg({ devDependencies: { everystate: "0.4.1" } }));
  fs.symlinkSync(path.join(member, "gone.json"), path.join(member, "node_modules/everystate/package.json"));
  for (const r of [run(home, member), which(home, member)]) {
    assert.equal(r.status, 2);
    assert.match(r.stderr, /cannot read .*member\/node_modules\/everystate\/package\.json/);
    assert.doesNotMatch(r.stdout, /ENGINE|pin-0\.4\.1/);
  }
});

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

// --which FOLDER prints the everystate that a java run for a spec in FOLDER would use, for a caller that runs
// everystate's own command line (implicit-to-explicit's ledger try). The same rule: a pin or exit 2, never a fallback.
function which(home, folder, extraEnv = {}) {
  const env = { ...process.env, HOME: home };
  delete env.EVERYSTATE_BINARY;
  Object.assign(env, extraEnv);
  return spawnSync(standIn, ["--which", folder], { env, encoding: "utf8", timeout: 10000 });
}

test("--which names the binary that a java run for the same folder runs", () => {
  const { root, home } = sandbox();
  fs.mkdirSync(path.join(root, "loose"));
  const pinned = repoWith(root, "r", { "package.json": pkg({ devDependencies: { everystate: "0.4.1" } }), "spec/S.tla": "" });
  installed(pinned, "0.4.1");
  const unpinned = repoWith(root, "u", { "package.json": pkg({ name: "x" }) });
  const cases = [
    [path.join(root, "loose"), path.join(home, ".local/share/everystate/everystate"), "ENGINE fallback"],
    [unpinned, path.join(home, ".local/share/everystate/everystate"), "ENGINE fallback"],
    [path.join(pinned, "spec"), path.join(pinned, "node_modules/everystate/native", tuple, "everystate"), "ENGINE pin-0.4.1"],
  ];
  for (const [folder, binary, engine] of cases) {
    const w = which(home, folder);
    assert.equal(w.status, 0, w.stderr);
    assert.equal(w.stdout, binary + "\n");
    assert.match(run(home, folder).stdout, new RegExp(engine));
  }
});

for (const [name, setup, message] of refusals) {
  test(`--which with ${name} stops with exit 2 and prints no binary`, () => {
    const { root, home } = sandbox();
    const dir = repoWith(root, "r", {});
    setup(dir);
    const w = which(home, dir);
    assert.equal(w.status, 2);
    assert.match(w.stderr, message);
    assert.equal(w.stdout, "");
  });
}

test("--which with EVERYSTATE_BINARY next to a repository pin stops with exit 2", () => {
  const { root, home } = sandbox();
  const dir = repoWith(root, "r", { "package.json": pkg({ devDependencies: { everystate: "0.4.1" } }) });
  installed(dir, "0.4.1");
  const w = which(home, dir, { EVERYSTATE_BINARY: "/bin/true" });
  assert.equal(w.status, 2);
  assert.match(w.stderr, /EVERYSTATE_BINARY/);
  assert.equal(w.stdout, "");
});

test("--which on a folder that does not exist, or with no folder, stops with exit 2", () => {
  const { root, home } = sandbox();
  const missing = which(home, path.join(root, "missing"));
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /missing/);
  assert.equal(missing.stdout, "");
  const none = spawnSync(standIn, ["--which"], { env: { ...process.env, HOME: home }, encoding: "utf8" });
  assert.equal(none.status, 2);
});

test("--which with no runnable fallback stops with exit 2 naming it", () => {
  const { root, home } = sandbox();
  fs.rmSync(path.join(home, ".local/share/everystate/everystate"));
  fs.mkdirSync(path.join(root, "loose"));
  const w = which(home, path.join(root, "loose"));
  assert.equal(w.status, 2);
  assert.match(w.stderr, /no runnable everystate at .*\.local\/share\/everystate\/everystate/);
  assert.equal(w.stdout, "");
});

// Review A7: --which refuses an empty or non-folder argument and a fallback that is not a regular file (a directory
// passes the execute-permission check).
test("--which with an empty argument, a file for FOLDER, or a fallback that is a directory stops with exit 2", () => {
  const { root, home } = sandbox();
  const file = path.join(root, "S.tla");
  fs.writeFileSync(file, "");
  for (const [folder, message] of [["", /--which: FOLDER is empty/], [file, /--which: .*S\.tla is not a folder/]]) {
    const w = which(home, folder);
    assert.equal(w.status, 2, w.stdout + w.stderr);
    assert.match(w.stderr, message);
    assert.equal(w.stdout, "");
  }
  const fallback = path.join(home, ".local/share/everystate/everystate");
  fs.rmSync(fallback);
  fs.mkdirSync(fallback);
  fs.mkdirSync(path.join(root, "loose"));
  const w = which(home, path.join(root, "loose"));
  assert.equal(w.status, 2, w.stdout + w.stderr);
  assert.match(w.stderr, /no runnable everystate at .*\.local\/share\/everystate\/everystate/);
  assert.equal(w.stdout, "");
});

// Review F5: the pick rule over generated layouts. Folders root/r/a/b, the spec in b; r is a repository or not. Each
// of r, a, b may hold a package.json that declares everystate (in one of the three fields) or not, and r or a may
// hold node_modules/everystate with a package version and a native --version of their own. The folder is given as
// its real path, through a symlink alias, or relative to the working folder. The oracle, written from the rule in
// AGENTS.md: without a repository, or when no package.json from b up to r declares everystate, the fallback; else
// the nearest declaration decides, and its nearest installed copy (from the declaring folder up to r) runs only when
// the declaration is exact and the package version and the native --version both equal it; else exit 2. java mode
// and --which must agree with the oracle and so with each other.
const levels = ["r", "r/a", "r/a/b"];
const versions = ["0.4.1", "0.4.2"];
const layoutArb = fc.record({
  repository: fc.boolean(),
  manifests: fc.tuple(...levels.map(() => fc.option(fc.record({
    field: fc.option(fc.constantFrom("dependencies", "optionalDependencies", "devDependencies"), { nil: null }),
    version: fc.constantFrom(...versions, "^0.4.1"),
  }), { nil: null }))),
  copies: fc.tuple(...levels.slice(0, 2).map(() => fc.option(fc.record({ version: fc.constantFrom(...versions), native: fc.constantFrom(...versions) }), { nil: null }))),
  access: fc.constantFrom("real", "alias", "relative"),
});

function oracle(layout, root, home) {
  const fallback = { binary: path.join(home, ".local/share/everystate/everystate"), engine: "fallback" };
  if (!layout.repository) return fallback;
  const declaring = [2, 1, 0].find((i) => layout.manifests[i]?.field);
  if (declaring === undefined) return fallback;
  const declared = layout.manifests[declaring].version;
  if (!/^\d+\.\d+\.\d+$/.test(declared)) return null;
  const copy = [declaring, declaring - 1, declaring - 2].filter((i) => i >= 0 && i < 2).find((i) => layout.copies[i]);
  if (copy === undefined) return null;
  const { version, native } = layout.copies[copy];
  if (version !== declared || native !== declared) return null;
  return { binary: path.join(root, levels[copy], "node_modules/everystate/native", tuple, "everystate"), engine: `copy${copy}-${native}` };
}

test("property: java mode and --which pick the binary the rule names, or both stop with exit 2", () => {
  fc.assert(fc.property(layoutArb, (layout) => {
    const { root, home } = sandbox();
    const spec = path.join(root, "r/a/b");
    fs.mkdirSync(spec, { recursive: true });
    if (layout.repository) fs.mkdirSync(path.join(root, "r/.git"));
    layout.manifests.forEach((m, i) => {
      if (m) fs.writeFileSync(path.join(root, levels[i], "package.json"), pkg(m.field ? { [m.field]: { everystate: m.version } } : { name: "x" }));
    });
    layout.copies.forEach((c, i) => {
      if (!c) return;
      const dir = path.join(root, levels[i], "node_modules/everystate");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "everystate", version: c.version }));
      fakeEverystate(path.join(dir, "native", tuple, "everystate"), c.native, `copy${i}-${c.native}`);
    });
    if (layout.access === "alias") fs.symlinkSync(spec, path.join(root, "alias"));
    const folder = { real: spec, alias: path.join(root, "alias"), relative: "r/a/b" }[layout.access];
    const env = { ...process.env, HOME: home };
    delete env.EVERYSTATE_BINARY;
    const java = spawnSync(standIn, [`-DTLA-Library=${folder}`, "tlc2.TLC"], { cwd: root, env, encoding: "utf8", timeout: 10000 });
    const which = spawnSync(standIn, ["--which", folder], { cwd: root, env, encoding: "utf8", timeout: 10000 });
    const want = oracle(layout, root, home);
    if (want === null) {
      assert.equal(java.status, 2, java.stdout + java.stderr);
      assert.doesNotMatch(java.stdout, /ENGINE/);
      assert.equal(which.status, 2, which.stdout + which.stderr);
      assert.equal(which.stdout, "");
    } else {
      assert.equal(java.status, 0, java.stderr);
      assert.equal(java.stdout, `ENGINE ${want.engine}\n`);
      assert.equal(which.status, 0, which.stderr);
      assert.equal(which.stdout, want.binary + "\n");
    }
  }), { numRuns: 80 });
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
