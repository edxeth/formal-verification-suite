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

