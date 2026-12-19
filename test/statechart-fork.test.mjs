// Regression tests for the statechart fork (skills/statechart): in TLA+ mode it never installs Java and TLC with mise.
// It runs $JAVA with TLA2TOOLS as the jar, and refuses with exit 2 when either is empty or JAVA is relative, so a
// process without this setup's environment cannot quietly check with Java TLC instead of everystate (2026-12-01).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const repo = path.resolve(import.meta.dirname, "..");
const statechart = path.join(repo, "skills/statechart/scripts/statechart");
const standIn = path.join(repo, "bin/everystate-java");
const node = path.dirname(process.execPath);

function sandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "statechart-fork-"));
  const bin = path.join(root, "bin");
  fs.mkdirSync(bin);
  const log = path.join(root, "mise.log");
  // A mise that records every call and fails, so an attempt to install Java shows in the log.
  fs.writeFileSync(path.join(bin, "mise"), `#!/bin/sh\necho "$*" >> '${log}'\nexit 1\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(root, "Tiny.tla"), "---- MODULE Tiny ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = 1 - x\nTypeOK == x \\in {0, 1}\n====\n");
  fs.writeFileSync(path.join(root, "Tiny.cfg"), "INIT Init\nNEXT Next\nINVARIANT TypeOK\n");
  return { root, bin, log };
}

function run(s, extraEnv) {
  const env = { HOME: process.env.HOME, PATH: `${s.bin}:${node}:/usr/bin:/bin`, ...extraEnv };
  return spawnSync(statechart, [path.join(s.root, "Tiny.tla"), "--out", path.join(s.root, "out")], { cwd: s.root, env, encoding: "utf8", timeout: 120_000 });
}
const miseCalls = (s) => (fs.existsSync(s.log) ? fs.readFileSync(s.log, "utf8").trim() : "");

for (const [name, env] of [
  ["neither JAVA nor TLA2TOOLS", {}],
  ["TLA2TOOLS without JAVA", { TLA2TOOLS: "everystate" }],
  ["JAVA without TLA2TOOLS", { JAVA: standIn }],
  ["an empty TLA2TOOLS", { JAVA: standIn, TLA2TOOLS: "" }],
]) {
  test(`statechart with ${name} stops with exit 2 and never calls mise`, () => {
    const s = sandbox();
    const r = run(s, env);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /set TLA2TOOLS and JAVA/);
    assert.equal(miseCalls(s), "");
    fs.rmSync(s.root, { recursive: true, force: true });
  });
}

test("statechart with a relative JAVA stops with exit 2, since it runs JAVA from a temporary folder", () => {
  const s = sandbox();
  fs.symlinkSync(standIn, path.join(s.bin, "everystate-java"));
  const r = run(s, { JAVA: "everystate-java", TLA2TOOLS: "everystate" });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /JAVA must be an absolute path/);
  assert.equal(miseCalls(s), "");
  fs.rmSync(s.root, { recursive: true, force: true });
});

test("statechart with an absolute JAVA and TLA2TOOLS checks through that JAVA", () => {
  const s = sandbox();
  const r = run(s, { JAVA: standIn, TLA2TOOLS: "everystate" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(fs.readFileSync(path.join(s.root, "out/tlc.out"), "utf8"), /everystate/);
  assert.equal(miseCalls(s), "");
  fs.rmSync(s.root, { recursive: true, force: true });
});


// Final review of 2026-12-18 (statechart F1): under node options with which an empty script runs but statechart.ts does
// not load, or a preload that ends the process first, the launcher exited 1, which means a finding. A broken rule
// stays exit 1.
test("statechart exits 2 when node cannot run statechart.ts, and 1 for a broken rule", () => {
  const s = sandbox();
  fs.writeFileSync(path.join(s.root, "exit1.mjs"), "process.exit(1);\n");
  fs.writeFileSync(path.join(s.root, "exit0.mjs"), "process.exit(0);\n");
  for (const options of ["--no-experimental-strip-types", "--no-strip-types", "--permission", `--import=${path.join(s.root, "exit1.mjs")}`, `--import=${path.join(s.root, "exit0.mjs")}`]) {
    const r = run(s, { JAVA: standIn, TLA2TOOLS: "everystate", NODE_OPTIONS: options });
    assert.equal(r.status, 2, `${options}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /statechart: NODE_OPTIONS holds/, options);
    assert.equal(fs.existsSync(path.join(s.root, "out")), false);
  }
  fs.writeFileSync(path.join(s.root, "Tiny.cfg"), "INIT Init\nNEXT Next\nINVARIANT StaysZero\n");
  fs.writeFileSync(path.join(s.root, "Tiny.tla"), fs.readFileSync(path.join(s.root, "Tiny.tla"), "utf8").replace("====", "StaysZero == x = 0\n===="));
  const broken = run(s, { JAVA: standIn, TLA2TOOLS: "everystate" });
  assert.equal(broken.status, 1, broken.stdout + broken.stderr);
  assert.match(fs.readFileSync(path.join(s.root, "out/report.md"), "utf8"), /StaysZero/);
  fs.rmSync(s.root, { recursive: true, force: true });
});

// Trial of 2026-12-02: a chart of a copy outside the repository ran the fallback everystate, not the repository's pin.
// The skills therefore run statechart on the spec where it lives, with --out outside: the pin runs, and nothing is
// written beside the spec.
test("statechart on a spec in a pinned repository, with --out outside it, runs the pin and writes nothing beside the spec", () => {
  const s = sandbox();
  const real = path.join(process.env.HOME, ".local/share/everystate/everystate");
  const version = /^everystate (\S+)/.exec(spawnSync(real, ["--version"], { encoding: "utf8" }).stdout)[1];
  const repoDir = path.join(s.root, "repo");
  const model = path.join(repoDir, "tools/model");
  fs.mkdirSync(path.join(repoDir, ".git"), { recursive: true });
  fs.mkdirSync(model, { recursive: true });
  fs.writeFileSync(path.join(repoDir, "package.json"), JSON.stringify({ devDependencies: { everystate: version } }));
  const copy = path.join(repoDir, "node_modules/everystate");
  fs.mkdirSync(path.join(copy, "native", `${process.platform}-${process.arch}`), { recursive: true });
  fs.writeFileSync(path.join(copy, "package.json"), JSON.stringify({ name: "everystate", version }));
  // The pinned binary: the real everystate, which also logs each model run, so the log shows which engine ran.
  const pinLog = path.join(s.root, "pin.log");
  fs.writeFileSync(
    path.join(copy, "native", `${process.platform}-${process.arch}`, "everystate"),
    `#!/bin/sh\n[ "$1" = --version ] || echo run >> '${pinLog}'\nexec '${real}' "$@"\n`,
    { mode: 0o755 },
  );
  for (const file of ["Tiny.tla", "Tiny.cfg"]) fs.renameSync(path.join(s.root, file), path.join(model, file));
  const env = { HOME: process.env.HOME, PATH: `${s.bin}:${node}:/usr/bin:/bin`, JAVA: standIn, TLA2TOOLS: "everystate" };
  const chart = (spec, out) => spawnSync(statechart, [spec, "--out", out], { cwd: s.root, env, encoding: "utf8", timeout: 120_000 });
  const runs = () => (fs.existsSync(pinLog) ? fs.readFileSync(pinLog, "utf8").split("\n").filter(Boolean).length : 0);

  // A copy outside the repository is checked by the fallback: the pin never runs.
  const scratch = path.join(s.root, "scratch");
  fs.mkdirSync(scratch);
  for (const file of ["Tiny.tla", "Tiny.cfg"]) fs.copyFileSync(path.join(model, file), path.join(scratch, file));
  const outside = chart(path.join(scratch, "Tiny.tla"), path.join(s.root, "out-scratch"));
  assert.equal(outside.status, 0, outside.stdout + outside.stderr);
  assert.equal(runs(), 0);

  // In place, every model run goes through the pin, and the model folder is unchanged.
  const before = fs.readdirSync(model).sort();
  const inPlace = chart(path.join(model, "Tiny.tla"), path.join(s.root, "out-in-place"));
  assert.equal(inPlace.status, 0, inPlace.stdout + inPlace.stderr);
  assert.ok(runs() > 0, "the pinned everystate did not run");
  assert.deepEqual(fs.readdirSync(model).sort(), before);
  assert.match(fs.readFileSync(path.join(s.root, "out-in-place/tlc.out"), "utf8"), new RegExp(`everystate ${version.replaceAll(".", "\\.")}`));
  fs.rmSync(s.root, { recursive: true, force: true });
});



// Review of 2026-12-18 (F2 to F4): statechart's Lean mode reported a clean proof without checking it on Lean v4.37.1.
// These runs use the real v4.37.1 toolchain from elan; a stand-in lake or Lean stands for another release.
const lean4371 = path.join(process.env.HOME, ".elan/toolchains/leanprover--lean4---v4.37.1");
const realLean = path.join(lean4371, "bin/lean");
const PROOF = "theorem trivialProof : 1 = 1 := by rfl\n";
const SETUP = JSON.stringify({ name: "Foo", isModule: false, importArts: {}, dynlibs: [], plugins: [], options: {} });

function leanSandbox() {
  assert.ok(fs.existsSync(realLean), `these tests need Lean v4.37.1 at ${lean4371} (elan toolchain install leanprover/lean4:v4.37.1)`);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "statechart-fork-lean-"));
  const bin = path.join(root, "bin");
  fs.mkdirSync(bin);
  return { root, bin };
}
/** A Lake package pinned to v4.37.1 with one theorem. */
function leanPackage(dir) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "lean-toolchain"), "leanprover/lean4:v4.37.1\n");
  fs.writeFileSync(path.join(dir, "lakefile.toml"), 'name = "foo"\n[[lean_lib]]\nname = "Foo"\n');
  fs.writeFileSync(path.join(dir, "Foo.lean"), PROOF);
  return path.join(dir, "Foo.lean");
}
/**
 * A stand-in lake: --version names LAKE_LEAN as its Lean, lake --dir D env names LEAN as the Lean it uses, and
 * setup-file (where Lake elaborates the package's lakefile, which is package code) records that it ran in MARKER.
 */
function fakeLake(file, { says, uses, marker }) {
  fs.writeFileSync(file, `#!/bin/sh
case "$1" in
  --version) echo "Lake version 5.0.0-src (Lean version ${says})" ;;
  --dir) echo "LEAN=${uses}"; echo "LEAN_SYSROOT=$(dirname "$(dirname "${uses}")")" ;;
  setup-file) echo ran >> '${marker}'; echo '${SETUP}' ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });
}
function oldLean(file) {
  fs.writeFileSync(file, "#!/bin/sh\necho 'Lean (version 4.37.0, x86_64-unknown-linux-gnu, Release)'\n", { mode: 0o755 });
}
function chart(s, args, extraEnv) {
  const env = { HOME: process.env.HOME, PATH: `${s.bin}:${node}:/usr/bin:/bin`, ...extraEnv };
  return spawnSync(statechart, args, { cwd: s.root, env, encoding: "utf8", timeout: 300_000 });
}

// F2: with v4.37.1's lean and an older lake on PATH, the old Lake's Lean elaborated lakefile.lean and the result was
// clean. Lake's own Lean (lake --version) and the Lean it builds with (lake env) must both be v4.37.1, checked before
// lake setup-file runs any package code, on every way statechart finds Lean.
test("statechart refuses a Lake of another Lean, or a Lake that builds with another Lean, before running package code", () => {
  const s = leanSandbox();
  const marker = path.join(s.root, "setup-file-ran");
  const file = leanPackage(path.join(s.root, "pkg"));
  const older = path.join(s.root, "older-lean");
  oldLean(older);
  const sysroot = path.join(s.root, "sysroot");
  fs.mkdirSync(path.join(sysroot, "bin"), { recursive: true });
  fs.symlinkSync(realLean, path.join(sysroot, "bin/lean"));
  const miseRoot = path.join(s.root, "mise-lean");
  fs.mkdirSync(path.join(miseRoot, "bin"), { recursive: true });
  fs.symlinkSync(realLean, path.join(miseRoot, "bin/lean"));
  const miseBin = path.join(s.root, "mise-bin");
  fs.mkdirSync(miseBin);
  fs.writeFileSync(path.join(miseBin, "mise"), `#!/bin/sh\n[ "$1" = where ] && echo '${miseRoot}'\n`, { mode: 0o755 });
  // From PATH, statechart runs bin/lean and bin/lake of the folder that lean --print-prefix names (final review F9 of
  // 2026-12-18): a toolchain folder whose lean wraps the real one and names that folder.
  const pathTc = path.join(s.root, "path-tc");
  fs.mkdirSync(path.join(pathTc, "bin"), { recursive: true });
  fs.writeFileSync(path.join(pathTc, "bin/lean"), `#!/bin/sh\n[ "$1" = --print-prefix ] && { echo '${pathTc}'; exit 0; }\nexec '${realLean}' "$@"\n`, { mode: 0o755 });
  fs.symlinkSync(path.join(pathTc, "bin/lean"), path.join(s.bin, "lean"));
  fs.symlinkSync(path.join(pathTc, "bin/lake"), path.join(s.bin, "lake"));
  const ways = [
    ["lean and lake on PATH", path.join(pathTc, "bin/lake"), {}],
    ["LEAN_SYSROOT", path.join(sysroot, "bin/lake"), { LEAN_SYSROOT: sysroot }],
    ["mise", path.join(miseRoot, "bin/lake"), { PATH: `${miseBin}:${node}:/usr/bin:/bin` }],
  ];
  for (const [way, lake, env] of ways) {
    for (const [what, lakeSays, lakeUses, message] of [
      ["Lake of Lean v4.37.0", "4.37.0", realLean, /lake --version` names Lake of Lean v4\.37\.0, but statechart requires v4\.37\.1/],
      ["Lake that builds with Lean v4.37.0", "4.37.1", older, /builds with .*older-lean, which is Lean v4\.37\.0, but statechart requires v4\.37\.1/],
    ]) {
      fakeLake(lake, { says: lakeSays, uses: lakeUses, marker });
      const out = path.join(s.root, "out");
      const r = chart(s, [file, "trivialProof", "--out", out], env);
      assert.equal(r.status, 2, `${way}, ${what}: ${r.stdout}${r.stderr}`);
      assert.match(r.stderr, message, `${way}, ${what}`);
      assert.equal(fs.existsSync(marker), false, `${way}, ${what}: lake setup-file ran`);
      assert.equal(fs.existsSync(out), false);
    }
    fs.rmSync(lake);
  }
  fs.rmSync(s.root, { recursive: true, force: true });
});

// Review F16 of 2026-12-18, round 3: lean-check asked statechart's setup where it would run Lake before and after the run,
// and a lakefile that appeared in between made statechart read the imports from another package. lean-check now names its
// package in STATECHART_LEAN_RUN_DIR, and statechart refuses a run that would not use it, before any package code runs.
test("statechart under STATECHART_LEAN_RUN_DIR runs Lean only in that Lake package, and stops with exit 2 otherwise", () => {
  const s = leanSandbox();
  const marker = path.join(s.root, "setup-file-ran");
  const file = leanPackage(path.join(s.root, "pkg"));
  const sysroot = path.join(s.root, "sysroot");
  fs.mkdirSync(path.join(sysroot, "bin"), { recursive: true });
  fs.symlinkSync(realLean, path.join(sysroot, "bin/lean"));
  fakeLake(path.join(sysroot, "bin/lake"), { says: "4.37.1", uses: realLean, marker });
  const bare = path.join(s.root, "bare");
  fs.mkdirSync(bare);
  fs.writeFileSync(path.join(bare, "Bare.lean"), PROOF);
  fs.symlinkSync(path.join(s.root, "pkg"), path.join(s.root, "link"));
  const out = path.join(s.root, "out");
  for (const [what, spec, wanted] of [
    ["another package", file, s.root],
    ["a file outside any package", path.join(bare, "Bare.lean"), path.join(s.root, "pkg")],
    // Review F20 of 2026-12-19, round 4: the file's own folder, which holds no lakefile, is no Lake package either.
    ["a file outside any package, named by its own folder", path.join(bare, "Bare.lean"), bare],
    ["a folder that does not exist", file, path.join(s.root, "missing")],
  ]) {
    const r = chart(s, [spec, "trivialProof", "--out", out], { LEAN_SYSROOT: sysroot, STATECHART_LEAN_RUN_DIR: wanted });
    assert.equal(r.status, 2, `${what}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, new RegExp(`statechart would run .* for ${spec}, not in ${wanted}, the Lake package that STATECHART_LEAN_RUN_DIR names`), what);
    assert.equal(fs.existsSync(marker), false, `${what}: lake setup-file ran`);
    assert.equal(fs.existsSync(out), false);
  }
  // The package itself, also named through a link, runs.
  const r = chart(s, [file, "trivialProof", "--out", out], { LEAN_SYSROOT: lean4371, STATECHART_LEAN_RUN_DIR: path.join(s.root, "link") });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  fs.rmSync(s.root, { recursive: true, force: true });
});

// Final review of 2026-12-18 (statechart F3): a relative LEAN_SYSROOT was resolved in statechart's working folder for lean
// but in the package root for lake, so a Lake package checked from another folder stopped with "spawn tc/bin/lake ENOENT".
test("statechart resolves a relative LEAN_SYSROOT once, in its working folder, for lean and lake", () => {
  const s = leanSandbox();
  const file = leanPackage(path.join(s.root, "pkg"));
  const cwd = path.join(s.root, "cwd");
  fs.mkdirSync(cwd);
  fs.symlinkSync(lean4371, path.join(cwd, "tc"));
  const out = path.join(s.root, "out");
  const env = { HOME: process.env.HOME, PATH: `${s.bin}:${node}:/usr/bin:/bin`, LEAN_SYSROOT: "tc" };
  const r = spawnSync(statechart, [file, "trivialProof", "--out", out], { cwd, env, encoding: "utf8", timeout: 300_000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(fs.readFileSync(path.join(out, "report.md"), "utf8"), /v4\.37\.1/);
  fs.rmSync(s.root, { recursive: true, force: true });
});

// F3: elan reads the nearest lean-toolchain above the folder Lean runs in, also above a Lake package's root, and
// through the real path of that folder. statechart stopped at the package root, so an old pin above it ran on v4.37.1.
test("statechart refuses an unsupported lean-toolchain above the package root, for one theorem and for several", () => {
  const s = leanSandbox();
  fs.writeFileSync(path.join(s.root, "lean-toolchain"), "leanprover/lean4:v4.37.0\n");
  const pkg = path.join(s.root, "pkg");
  fs.mkdirSync(pkg);
  fs.writeFileSync(path.join(pkg, "lakefile.toml"), 'name = "foo"\n[[lean_lib]]\nname = "Foo"\n');
  fs.writeFileSync(path.join(pkg, "Foo.lean"), PROOF + "theorem second : 2 = 2 := by rfl\n");
  // The same package seen through a link from a folder without lean-toolchain: elan follows the real path.
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), "statechart-fork-link-"));
  fs.symlinkSync(pkg, path.join(elsewhere, "pkg"));
  for (const file of [path.join(pkg, "Foo.lean"), path.join(elsewhere, "pkg/Foo.lean")]) {
    for (const theorems of [["trivialProof"], ["trivialProof", "second"]]) {
      const out = path.join(s.root, "out");
      const r = chart(s, [file, ...theorems, "--out", out], { LEAN_SYSROOT: lean4371 });
      assert.equal(r.status, 2, `${file} ${theorems}: ${r.stdout}${r.stderr}`);
      assert.match(r.stderr, /Unsupported Lean toolchain v4\.37\.0\. statechart supports only v4\.37\.1\./);
      assert.equal(fs.existsSync(out), false);
    }
  }
  // A pin of v4.37.1 above the package root lets the same file run.
  fs.writeFileSync(path.join(s.root, "lean-toolchain"), "leanprover/lean4:v4.37.1\n");
  const ok = chart(s, [path.join(pkg, "Foo.lean"), "trivialProof", "--out", path.join(s.root, "out")], { LEAN_SYSROOT: lean4371 });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  fs.rmSync(s.root, { recursive: true, force: true });
  fs.rmSync(elsewhere, { recursive: true, force: true });
});

// F3, round 2: elan started in the file's folder reads a nearer lean-toolchain than the package root's; a link into
// an old project leads to that project's package and pin; ELAN_TOOLCHAIN and elan's directory overrides choose before
// any lean-toolchain. Each of these ran on v4.37.1 with exit 0 at 5339a9f.
test("statechart refuses an unsupported pin below the package root, through a link, in ELAN_TOOLCHAIN or in an elan override", () => {
  const s = leanSandbox();
  const root = fs.realpathSync(s.root);
  const toml = 'name = "foo"\n[[lean_lib]]\nname = "Foo"\n';
  const twoProofs = PROOF + "theorem second : 2 = 2 := by rfl\n";
  const elanHome = path.join(root, "elan-home");
  fs.mkdirSync(elanHome);
  fs.symlinkSync(path.join(process.env.HOME, ".elan/toolchains"), path.join(elanHome, "toolchains"));
  const env = { LEAN_SYSROOT: lean4371, ELAN_HOME: elanHome };
  // A pin of v4.37.0 in pkg/Sub, below pkg/lean-toolchain (v4.37.1).
  const nested = path.join(root, "nested");
  leanPackage(nested);
  fs.mkdirSync(path.join(nested, "Sub"));
  fs.writeFileSync(path.join(nested, "Sub/lean-toolchain"), "leanprover/lean4:v4.37.0\n");
  fs.writeFileSync(path.join(nested, "Sub/Foo.lean"), twoProofs);
  // The other way round: v4.37.1 in pkg/Sub, v4.37.0 at the package root, where statechart starts Lean.
  const rootOld = path.join(root, "root-old");
  leanPackage(rootOld);
  fs.writeFileSync(path.join(rootOld, "lean-toolchain"), "leanprover/lean4:v4.37.0\n");
  fs.mkdirSync(path.join(rootOld, "Sub"));
  fs.writeFileSync(path.join(rootOld, "Sub/lean-toolchain"), "leanprover/lean4:v4.37.1\n");
  fs.writeFileSync(path.join(rootOld, "Sub/Foo.lean"), twoProofs);
  // view/Sub links to old/Sub; view is a v4.37.1 package, old a v4.37.0 one.
  const old = path.join(root, "old");
  fs.mkdirSync(path.join(old, "Sub"), { recursive: true });
  fs.writeFileSync(path.join(old, "lean-toolchain"), "leanprover/lean4:v4.37.0\n");
  fs.writeFileSync(path.join(old, "lakefile.toml"), toml);
  fs.writeFileSync(path.join(old, "Sub/Foo.lean"), twoProofs);
  const view = path.join(root, "view");
  leanPackage(view);
  fs.symlinkSync(path.join(old, "Sub"), path.join(view, "Sub"));
  const pinned = leanPackage(path.join(root, "pinned"));
  fs.appendFileSync(pinned, "theorem second : 2 = 2 := by rfl\n");
  const cases = [
    ["a nested pin", path.join(nested, "Sub/Foo.lean"), {}, /Unsupported Lean toolchain v4\.37\.0\. statechart supports only v4\.37\.1\. \(.*nested\/Sub\/lean-toolchain\)/],
    ["an old pin at the package root", path.join(rootOld, "Sub/Foo.lean"), {}, /Unsupported Lean toolchain v4\.37\.0\. .*\(.*root-old\/lean-toolchain\)/],
    ["a link into an old project", path.join(view, "Sub/Foo.lean"), {}, /Unsupported Lean toolchain v4\.37\.0\. .*\(.*old\/lean-toolchain\)/],
    ["ELAN_TOOLCHAIN", pinned, { ELAN_TOOLCHAIN: "leanprover/lean4:v4.37.0" }, /Unsupported Lean toolchain v4\.37\.0\. .*\(ELAN_TOOLCHAIN\)/],
  ];
  for (const [what, file, extra, message] of cases) {
    for (const theorems of [["trivialProof"], ["trivialProof", "second"]]) {
      const out = path.join(root, "out");
      const r = chart(s, [file, ...theorems, "--out", out], { ...env, ...extra });
      assert.equal(r.status, 2, `${what}, ${theorems}: ${r.stdout}${r.stderr}`);
      assert.match(r.stderr, message, what);
      assert.equal(fs.existsSync(out), false);
    }
  }
  // elan override set leanprover/lean4:v4.37.0 in the package folder, by elan itself.
  const elan = (...args) => spawnSync(path.join(process.env.HOME, ".elan/bin/elan"), args, { cwd: path.dirname(pinned), env: { ...process.env, ELAN_HOME: elanHome }, encoding: "utf8" });
  assert.equal(elan("override", "set", "leanprover/lean4:v4.37.0").status, 0);
  const overridden = chart(s, [pinned, "trivialProof", "--out", path.join(root, "out")], env);
  assert.equal(overridden.status, 2, overridden.stdout + overridden.stderr);
  assert.match(overridden.stderr, /Unsupported Lean toolchain v4\.37\.0\. .*\(elan override for .*pinned\)/);
  // Overrides statechart cannot read stop it too.
  const settings = fs.readFileSync(path.join(elanHome, "settings.toml"), "utf8");
  fs.writeFileSync(path.join(elanHome, "settings.toml"), `${settings}not an entry\n`);
  const unreadable = chart(s, [pinned, "trivialProof", "--out", path.join(root, "out")], env);
  assert.equal(unreadable.status, 2, unreadable.stdout + unreadable.stderr);
  assert.match(unreadable.stderr, /Cannot tell which Lean elan picks in .*pinned: .*elan dump-state --no-net/);
  // The supported version in each of them runs; ELAN_TOOLCHAIN is how elan names it to the processes it starts.
  fs.writeFileSync(path.join(elanHome, "settings.toml"), settings);
  assert.equal(elan("override", "set", "leanprover/lean4:v4.37.1").status, 0);
  const ok = chart(s, [pinned, "trivialProof", "--out", path.join(root, "out-ok")], { ...env, ELAN_TOOLCHAIN: "leanprover/lean4:v4.37.1" });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  fs.rmSync(s.root, { recursive: true, force: true });
});

// F4: the tests' fact hooks (STATECHART_LEAN_REPLAY, STATECHART_LEAN_EXTRACT_CMD) worked in the CLI, so a leftover
// value gave a clean verdict for a proof with sorry, or for a file pinned to an old Lean. The CLI ignores them.
test("statechart ignores the test hooks: a leftover value never stands in for Lean's facts", () => {
  const s = leanSandbox();
  const corpusClean = path.join(repo, "skills/statechart/scripts/test/lean-corpus/Clean");
  const dir = path.join(s.root, "proj");
  fs.mkdirSync(dir);
  const file = path.join(dir, "Clean.lean");
  fs.writeFileSync(file, "namespace Clean\ntheorem main : False := by sorry\nend Clean\n");
  const extractor = path.join(s.root, "extractor.mjs");
  fs.writeFileSync(extractor, `import fs from "node:fs";\nprocess.stdout.write(fs.readFileSync(${JSON.stringify(path.join(corpusClean, "facts.json"))}, "utf8"));\n`);
  const hooks = [
    ["STATECHART_LEAN_REPLAY", { STATECHART_LEAN_REPLAY: corpusClean }],
    ["STATECHART_LEAN_EXTRACT_CMD", { STATECHART_LEAN_EXTRACT_CMD: extractor }],
  ];
  for (const [name, hook] of hooks) {
    fs.writeFileSync(path.join(dir, "lean-toolchain"), "leanprover/lean4:v4.37.0\n");
    const oldPin = chart(s, [file, "Clean.main", "--out", path.join(s.root, "out-old")], { ...hook, LEAN_SYSROOT: lean4371 });
    assert.equal(oldPin.status, 2, `${name}, old pin: ${oldPin.stdout}${oldPin.stderr}`);
    assert.match(oldPin.stderr, /Unsupported Lean toolchain v4\.37\.0/);
    fs.writeFileSync(path.join(dir, "lean-toolchain"), "leanprover/lean4:v4.37.1\n");
    const out = path.join(s.root, `out-${name}`);
    const sorry = chart(s, [file, "Clean.main", "--out", out], { ...hook, LEAN_SYSROOT: lean4371 });
    assert.equal(sorry.status, 1, `${name}, sorry: ${sorry.stdout}${sorry.stderr}`);
    assert.match(fs.readFileSync(path.join(out, "report.md"), "utf8"), /sorry/);
  }
  // Round 2: 5339a9f shipped a preload (scripts/test/fake-lean.ts) that an inherited NODE_OPTIONS loads into the CLI and
  // its worker, where it turned the hooks on again: exit 0 and a clean report for this sorry, pinned to v4.37.0.
  fs.writeFileSync(path.join(dir, "lean-toolchain"), "leanprover/lean4:v4.37.0\n");
  const preload = path.join(repo, "skills/statechart/scripts/test/fake-lean.ts");
  const out = path.join(s.root, "out-preload");
  const preloaded = chart(s, [file, "Clean.main", "--out", out], { ...hooks[0][1], NODE_OPTIONS: `--import=${preload}`, LEAN_SYSROOT: lean4371 });
  // Round 3 (owner): node failing before statechart's own code runs is "cannot check", exit 2, not a finding.
  assert.equal(preloaded.status, 2, preloaded.stdout + preloaded.stderr);
  assert.match(preloaded.stderr, /statechart: NODE_OPTIONS holds --import=/);
  assert.equal(fs.existsSync(out), false);
  fs.rmSync(s.root, { recursive: true, force: true });
});


// Round 3 (reviews of 2026-12-18, Astra F3 and F6, Fable F3 and F6): statechart checks the file the OS opens for the
// path as named, and asks elan which Lean each folder of it is pinned to. These run with a temporary ELAN_HOME (the
// toolchains linked in, default v4.36.0) and the elan in ~/.elan/bin.
function elanSandbox() {
  const s = leanSandbox();
  const root = fs.realpathSync(s.root);
  const elanHome = path.join(root, "elan-home");
  fs.mkdirSync(elanHome);
  fs.symlinkSync(path.join(process.env.HOME, ".elan/toolchains"), path.join(elanHome, "toolchains"));
  fs.writeFileSync(path.join(elanHome, "settings.toml"), 'default_toolchain = "leanprover/lean4:v4.36.0"\ntelemetry = false\nversion = "12"\n\n[overrides]\n');
  return { ...s, root, elanHome, env: { LEAN_SYSROOT: lean4371, ELAN_HOME: elanHome } };
}
const TOML = 'name = "foo"\n[[lean_lib]]\nname = "Foo"\n';
const SORRY = "theorem trivialProof : False := by sorry\ntheorem second : False := by sorry\n";
function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
function pin(dir, version) {
  write(path.join(dir, "lean-toolchain"), `leanprover/lean4:${version}\n`);
}
function expectRefused(s, what, file, env, message, theoremSets = [["trivialProof"]]) {
  for (const theorems of theoremSets) {
    const out = path.join(s.root, "out");
    const r = chart(s, [file, ...theorems, "--out", out], env);
    assert.equal(r.status, 2, `${what}, ${theorems}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, message, what);
    assert.equal(fs.existsSync(out), false, what);
  }
}

test("statechart checks the file the OS opens for the path as named, and refuses an old pin where it is named or where it lies", () => {
  const s = elanSandbox();
  const { root, env } = s;
  const both = [["trivialProof"], ["trivialProof", "second"]];
  // Fable F3-a: old/Foo.lean links to a file elsewhere; elan started in old/ (the file's folder) picks v4.37.0.
  pin(path.join(root, "a/old"), "v4.37.0");
  write(path.join(root, "a/new/Foo.lean"), PROOF + "theorem second : 2 = 2 := by rfl\n");
  fs.symlinkSync("../new/Foo.lean", path.join(root, "a/old/Foo.lean"));
  expectRefused(s, "F3-a", path.join(root, "a/old/Foo.lean"), env, /Unsupported Lean toolchain v4\.37\.0\. statechart supports only v4\.37\.1\. \(.*a\/old\/lean-toolchain\)/, both);
  // Fable F3-b: old/ is a Lake package pinned to v4.37.0, old/Sub links to a folder elsewhere; lake in old/ builds it.
  pin(path.join(root, "b/old"), "v4.37.0");
  write(path.join(root, "b/old/lakefile.toml"), TOML);
  write(path.join(root, "b/new/Sub/Foo.lean"), PROOF + "theorem second : 2 = 2 := by rfl\n");
  fs.symlinkSync("../new/Sub", path.join(root, "b/old/Sub"));
  expectRefused(s, "F3-b", path.join(root, "b/old/Sub/Foo.lean"), env, /Unsupported Lean toolchain v4\.37\.0\. .*\(.*b\/old\/lean-toolchain\)/, both);
  // Fable F3-c: view/Sub links into real/pkg (v4.37.0), so view/Sub/../Foo.lean is real/pkg/Foo.lean, two sorry proofs.
  pin(path.join(root, "c/real/pkg"), "v4.37.0");
  write(path.join(root, "c/real/pkg/lakefile.toml"), TOML);
  write(path.join(root, "c/real/pkg/Foo.lean"), SORRY);
  fs.mkdirSync(path.join(root, "c/real/pkg/Sub"));
  leanPackage(path.join(root, "c/view"));
  fs.symlinkSync(path.join(root, "c/real/pkg/Sub"), path.join(root, "c/view/Sub"));
  const viaDotDot = path.join(root, "c/view/Sub") + "/../Foo.lean";
  expectRefused(s, "F3-c", viaDotDot, env, /Unsupported Lean toolchain v4\.37\.0\. .*\(.*c\/real\/pkg\/lean-toolchain\)/, both);
  // Astra F3 (physical path): the same through a folder without a Lake package; old/ pinned to v4.37.0.
  pin(path.join(root, "d/old"), "v4.37.0");
  write(path.join(root, "d/old/Foo.lean"), SORRY);
  fs.mkdirSync(path.join(root, "d/old/sub"));
  pin(path.join(root, "d/view"), "v4.37.1");
  write(path.join(root, "d/view/Foo.lean"), PROOF + "theorem second : 2 = 2 := by rfl\n");
  fs.symlinkSync(path.join(root, "d/old/sub"), path.join(root, "d/view/sub"));
  const physical = path.join(root, "d/view/sub") + "/../Foo.lean";
  expectRefused(s, "Astra F3 physical path", physical, env, /Unsupported Lean toolchain v4\.37\.0\. .*\(.*d\/old\/lean-toolchain\)/, both);
  // The other way round: a file in a v4.37.1 package links to a file whose folder, or whose Lake package root, is
  // pinned to v4.37.0 (elan follows the link's target's folders; Lake there would build it on v4.37.0).
  leanPackage(path.join(root, "f/pkg"));
  pin(path.join(root, "f/old"), "v4.37.0");
  write(path.join(root, "f/old/Foo.lean"), PROOF + "theorem second : 2 = 2 := by rfl\n");
  fs.symlinkSync(path.join(root, "f/old/Foo.lean"), path.join(root, "f/pkg/Dir.lean"));
  expectRefused(s, "link to a file in an old folder", path.join(root, "f/pkg/Dir.lean"), env, /Unsupported Lean toolchain v4\.37\.0\. .*\(.*f\/old\/lean-toolchain\)/, both);
  pin(path.join(root, "f/oldpkg"), "v4.37.0");
  write(path.join(root, "f/oldpkg/lakefile.toml"), TOML);
  pin(path.join(root, "f/oldpkg/Sub"), "v4.37.1");
  write(path.join(root, "f/oldpkg/Sub/Foo.lean"), PROOF + "theorem second : 2 = 2 := by rfl\n");
  fs.symlinkSync(path.join(root, "f/oldpkg/Sub/Foo.lean"), path.join(root, "f/pkg/Root.lean"));
  expectRefused(s, "link to a file in an old package", path.join(root, "f/pkg/Root.lean"), env, /Unsupported Lean toolchain v4\.37\.0\. .*\(.*f\/oldpkg\/lean-toolchain\)/, both);
  // With the old pins made v4.37.1, the files the OS opens are checked: their sorry proofs are findings.
  pin(path.join(root, "c/real/pkg"), "v4.37.1");
  pin(path.join(root, "d/old"), "v4.37.1");
  for (const [what, file] of [["F3-c", viaDotDot], ["Astra F3", physical]]) {
    const out = path.join(root, `out-${what}`);
    const r = chart(s, [file, "trivialProof", "--out", out], env);
    assert.equal(r.status, 1, `${what}: ${r.stdout}${r.stderr}`);
    assert.match(fs.readFileSync(path.join(out, "report.md"), "utf8"), /sorry/);
  }
  // Fable, same root cause: a file linked into a v4.37.1 package from an unpinned folder runs in the package, with the
  // lean and lake of elan on PATH (2744498 ran it where it lies, on elan's default v4.36.0).
  const linkedPkg = path.join(root, "e/pkg");
  leanPackage(linkedPkg);
  fs.renameSync(path.join(linkedPkg, "Foo.lean"), path.join(root, "e/Shared.lean"));
  fs.symlinkSync(path.join(root, "e/Shared.lean"), path.join(linkedPkg, "Foo.lean"));
  for (const tool of ["elan", "lean", "lake"]) fs.symlinkSync(path.join(process.env.HOME, ".elan/bin", tool), path.join(s.bin, tool));
  const linked = chart(s, [path.join(linkedPkg, "Foo.lean"), "trivialProof", "--out", path.join(root, "out-linked")], { ELAN_HOME: s.elanHome });
  assert.equal(linked.status, 0, linked.stdout + linked.stderr);
  fs.rmSync(root, { recursive: true, force: true });
});

test("statechart asks elan which Lean a folder is pinned to: every form elan reads, and elan's own precedence", () => {
  const s = elanSandbox();
  const { root, env, elanHome } = s;
  // Fable F6: leanpkg.toml forms that elan reads (each picks v4.37.0 there).
  const forms = {
    single: "[package]\nlean_version = 'leanprover/lean4:v4.37.0'\n",
    dotted: 'package.lean_version = "leanprover/lean4:v4.37.0"\n',
    inline: 'package = { name = "x", lean_version = "leanprover/lean4:v4.37.0" }\n',
    quotedkey: '[package]\n"lean_version" = "leanprover/lean4:v4.37.0"\n',
  };
  for (const [form, text] of Object.entries(forms)) {
    write(path.join(root, `lp-${form}/leanpkg.toml`), text);
    write(path.join(root, `lp-${form}/Foo.lean`), PROOF);
    expectRefused(s, `leanpkg.toml ${form}`, path.join(root, `lp-${form}/Foo.lean`), env, /Unsupported Lean toolchain v4\.37\.0\. .*\(.*leanpkg\.toml\)/);
  }
  // Astra F3 and Fable F6: settings.toml override tables that elan reads.
  const ov = path.join(root, "ov");
  const file = leanPackage(ov);
  const settings = path.join(elanHome, "settings.toml");
  const plain = fs.readFileSync(settings, "utf8");
  for (const header of ["[overrides] # mine", "[ overrides ]", '["overrides"]']) {
    fs.writeFileSync(settings, plain.replace("[overrides]\n", `${header}\n"${ov}" = "leanprover/lean4:v4.37.0"\n`));
    expectRefused(s, `settings.toml ${header}`, file, env, /Unsupported Lean toolchain v4\.37\.0\. .*\(elan override for .*\/ov\)/);
  }
  fs.writeFileSync(settings, plain);
  // Fable F6: a relative ELAN_HOME is resolved by elan in the folder it starts in, not where statechart runs.
  const x = path.join(root, "X");
  write(path.join(x, "Foo.lean"), PROOF);
  fs.mkdirSync(path.join(x, "rel"));
  fs.symlinkSync(path.join(process.env.HOME, ".elan/toolchains"), path.join(x, "rel/toolchains"));
  fs.writeFileSync(path.join(x, "rel/settings.toml"), plain);
  const elan = (cwd, extra, ...args) => spawnSync(path.join(process.env.HOME, ".elan/bin/elan"), args, { cwd, env: { ...process.env, ...extra }, encoding: "utf8" });
  assert.equal(elan(x, { ELAN_HOME: "rel" }, "override", "set", "leanprover/lean4:v4.37.0").status, 0);
  fs.mkdirSync(path.join(root, "Y"));
  const relative = spawnSync(statechart, [path.join(x, "Foo.lean"), "trivialProof", "--out", path.join(root, "out")], {
    cwd: path.join(root, "Y"), env: { HOME: process.env.HOME, PATH: `${s.bin}:${node}:/usr/bin:/bin`, LEAN_SYSROOT: lean4371, ELAN_HOME: "rel" }, encoding: "utf8",
  });
  assert.equal(relative.status, 2, relative.stdout + relative.stderr);
  assert.match(relative.stderr, /Unsupported Lean toolchain v4\.37\.0\. .*\(elan override for .*\/X\)/);
  // Astra F3: what elan picks wins. ELAN_TOOLCHAIN before a directory override; lean-toolchain before leanpkg.toml.
  assert.equal(elan(ov, { ELAN_HOME: elanHome }, "override", "set", "leanprover/lean4:v4.37.0").status, 0);
  expectRefused(s, "override", file, env, /\(elan override for .*\/ov\)/);
  const envWins = chart(s, [file, "trivialProof", "--out", path.join(root, "out-env")], { ...env, ELAN_TOOLCHAIN: "leanprover/lean4:v4.37.1" });
  assert.equal(envWins.status, 0, envWins.stdout + envWins.stderr);
  const same = path.join(root, "same");
  pin(same, "v4.37.1");
  write(path.join(same, "leanpkg.toml"), '[package]\nname = "foo"\nlean_version = "leanprover/lean4:v4.37.0"\n');
  write(path.join(same, "Foo.lean"), PROOF);
  const sameDir = chart(s, [path.join(same, "Foo.lean"), "trivialProof", "--out", path.join(root, "out-same")], env);
  assert.equal(sameDir.status, 0, sameDir.stdout + sameDir.stderr);
  fs.rmSync(root, { recursive: true, force: true });
});

test("statechart without elan reads only plain lean-toolchain and leanpkg.toml pins and refuses every other way to pick a Lean", () => {
  const s = leanSandbox();
  const root = fs.realpathSync(s.root);
  const home = path.join(root, "home");
  fs.mkdirSync(home);
  const env = { HOME: home, LEAN_SYSROOT: lean4371 };
  const dir = path.join(root, "proj");
  write(path.join(dir, "Foo.lean"), PROOF);
  const file = path.join(dir, "Foo.lean");
  const run = (extra) => chart(s, [file, "trivialProof", "--out", path.join(root, "out")], { ...env, ...extra });
  const ok = (what, extra = {}) => {
    const r = run(extra);
    assert.equal(r.status, 0, `${what}: ${r.stdout}${r.stderr}`);
    fs.rmSync(path.join(root, "out"), { recursive: true, force: true });
  };
  const refused = (what, message, extra = {}) => {
    const r = run(extra);
    assert.equal(r.status, 2, `${what}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, message, what);
  };
  ok("unpinned");
  write(path.join(dir, "lean-toolchain"), "leanprover/lean4:v4.37.1\n");
  ok("plain lean-toolchain");
  // elan runs foo/bar:v4.37.1 for this, another fork of Lean: 2744498 read only the part after the colon.
  write(path.join(dir, "lean-toolchain"), "foo/bar:v4.37.1\n");
  refused("lean-toolchain of another origin", /Cannot read .*proj\/lean-toolchain without elan/);
  write(path.join(dir, "lean-toolchain"), "leanprover/lean4:v4.37.0\n");
  refused("old lean-toolchain", /Unsupported Lean toolchain v4\.37\.0\. .*\(.*proj\/lean-toolchain\)/);
  fs.rmSync(path.join(dir, "lean-toolchain"));
  write(path.join(dir, "leanpkg.toml"), '[package]\nname = "foo"\nversion = "0.1"\nlean_version = "leanprover/lean4:v4.37.1"\n');
  ok("plain leanpkg.toml");
  write(path.join(dir, "leanpkg.toml"), "[package]\nlean_version = 'leanprover/lean4:v4.37.0'\n");
  refused("leanpkg.toml in another form", /Cannot read .*proj\/leanpkg\.toml without elan/);
  fs.rmSync(path.join(dir, "leanpkg.toml"));
  refused("ELAN_TOOLCHAIN", /ELAN_TOOLCHAIN is set, but no elan was found/, { ELAN_TOOLCHAIN: "leanprover/lean4:v4.37.1" });
  refused("relative ELAN_HOME", /ELAN_HOME=rel is not an absolute path/, { ELAN_HOME: "rel" });
  write(path.join(home, ".elan/settings.toml"), "[overrides]\n");
  refused("elan settings", /home\/\.elan\/settings\.toml can override the Lean version, but no elan was found/);
  fs.rmSync(root, { recursive: true, force: true });
});

// Lake of v4.37.1 reads these (Config/InstallPath.lean, Config/Env.lean): LAKE_OVERRIDE_LEAN and LEAN pick another
// Lean than Lake's own, LEAN_GITHASH replaces Lean's identity in build traces, LAKE_HOME picks Lake's own library.
test("statechart refuses each variable that changes which Lean Lake uses or which build artifacts it trusts", () => {
  const s = leanSandbox();
  const file = leanPackage(path.join(s.root, "pkg"));
  const githash = spawnSync(realLean, ["--githash"], { encoding: "utf8" }).stdout.trim();
  for (const [name, value] of [["LAKE_OVERRIDE_LEAN", "true"], ["LEAN", realLean], ["LEAN_GITHASH", githash], ["LAKE_HOME", lean4371]]) {
    expectRefused(s, name, file, { LEAN_SYSROOT: lean4371, [name]: value }, new RegExp(`^${name} is set; it changes which Lean Lake uses`, "m"));
  }
  fs.rmSync(s.root, { recursive: true, force: true });
});
