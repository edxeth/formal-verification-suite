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
