// statechart's Lean mode without elan reads lean-toolchain and leanpkg.toml itself (skills/statechart/scripts/lean/
// setup.ts). Differential test against real elan 4.5 (`elan dump-state --no-net`): whatever that reading accepts, elan
// started in the same folder resolves to leanprover/lean4:v4.37.1 from that same file. Refusing more than elan is allowed
// (statechart then stops with exit 2); accepting what elan reads otherwise would check a file pinned to another Lean.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import fc from "fast-check";
import { checkLeanSetup } from "../skills/statechart/scripts/lean/setup.ts";

const elanBin = path.join(process.env.HOME, ".elan/bin/elan");
const SUPPORTED = "leanprover/lean4:v4.37.1";

function sandbox() {
  assert.ok(fs.existsSync(elanBin), `this test needs elan at ${elanBin}`);
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "statechart-pins-")));
  const elanHome = path.join(root, "elan-home");
  fs.mkdirSync(elanHome);
  fs.symlinkSync(path.join(process.env.HOME, ".elan/toolchains"), path.join(elanHome, "toolchains"));
  fs.writeFileSync(path.join(elanHome, "settings.toml"), 'default_toolchain = "leanprover/lean4:v4.36.0"\ntelemetry = false\nversion = "12"\n\n[overrides]\n');
  const home = path.join(root, "home");
  fs.mkdirSync(home);
  let n = 0;
  return {
    root,
    /** statechart's verdict without elan, and elan's answer, for a folder holding only `name` with `text`. */
    async compare(name, text) {
      const dir = path.join(root, String(n++));
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, name), text);
      fs.writeFileSync(path.join(dir, "Foo.lean"), "");
      const ours = await checkLeanSetup({ file: path.join(dir, "Foo.lean"), env: { HOME: home, PATH: "" } });
      const r = spawnSync(elanBin, ["dump-state", "--no-net"], { cwd: dir, env: { HOME: process.env.HOME, PATH: process.env.PATH, ELAN_HOME: elanHome }, encoding: "utf8" });
      let elan = { error: r.stderr.trim() };
      if (r.status === 0) {
        const t = JSON.parse(r.stdout).toolchains;
        elan = { reason: t.active_override?.reason, live: t.resolved_active?.live };
      }
      fs.rmSync(dir, { recursive: true, force: true });
      return { ours, elan, dir };
    },
  };
}

async function differential(name, arb, accepts) {
  const s = sandbox();
  let accepted = 0;
  try {
    await fc.assert(
      fc.asyncProperty(arb, async (text) => {
        const { ours, elan, dir } = await s.compare(name, text);
        if (!ours.ok) return;
        accepted++;
        const kind = name === "lean-toolchain" ? "ToolchainFile" : "LeanpkgFile";
        assert.deepEqual(elan, { reason: { [kind]: path.join(dir, name) }, live: { Ok: SUPPORTED } }, JSON.stringify(text));
      }),
      { numRuns: 300 },
    );
    // The generators reach acceptance, or the property says nothing.
    assert.ok(accepted > 0, "no generated file was accepted");
    for (const text of accepts) assert.equal((await s.compare(name, text)).ours.ok, true, JSON.stringify(text));
  } finally {
    fs.rmSync(s.root, { recursive: true, force: true });
  }
}

const pieces = (list) => fc.array(fc.constantFrom(...list), { maxLength: 5 }).map((a) => a.join(""));

test("without elan, a lean-toolchain statechart accepts is one elan resolves to v4.37.1", async () => {
  const toolchainPieces = [
    SUPPORTED, SUPPORTED, "leanprover/lean4:v4.37.0", "v4.37.1", "4.37.1", "foo/bar:", "leanprover/lean4:", "lean4:",
    "LEANPROVER/LEAN4:V4.37.1", "\n", "\r\n", "\r", " ", "\t", "#", "\uFEFF", "\u00A0", "\u2028", "\u0000", "x", ":", "-rc1",
  ];
  await differential("lean-toolchain", fc.oneof(pieces(toolchainPieces), fc.string()), [`${SUPPORTED}\n`, SUPPORTED, `${SUPPORTED}\r\n\n`]);
});

test("without elan, a leanpkg.toml statechart accepts is one elan resolves to v4.37.1", async () => {
  const lines = [
    "[package]", "[package]", "[ package ]", '["package"]', "[package] # c", "[dependencies]", "[package.x]",
    'name = "x"', 'version = "0.1"', `lean_version = "${SUPPORTED}"`, `lean_version = "${SUPPORTED}"`,
    `lean_version = '${SUPPORTED}'`, 'lean_version = "leanprover/lean4:v4.37.0"', `lean_version = "${SUPPORTED}" # c`,
    `lean_version="${SUPPORTED}"`, `  lean_version = "${SUPPORTED}"`, '"lean_version" = "leanprover/lean4:v4.37.0"',
    'package.lean_version = "leanprover/lean4:v4.37.0"', `lean_version = """${SUPPORTED}"""`, 'name = "a\\"b"',
    "# comment", "#\u0001", "", "\t", "\uFEFF[package]", 'x = "\u0001"', 'name = "é"', "lean_version = 1",
  ];
  const arb = fc.tuple(fc.array(fc.constantFrom(...lines), { maxLength: 6 }), fc.constantFrom("\n", "\r\n"), fc.boolean())
    .map(([ls, eol, trailing]) => ls.join(eol) + (trailing ? eol : ""));
  // Random lines reach a [package] table with a supported lean_version too rarely (no accepted file in 300 runs in
  // about half of the runs): half of the files are that table, with random lines around the version.
  const around = fc.array(fc.constantFrom(...lines), { maxLength: 3 });
  const table = fc.tuple(around, fc.constantFrom(...lines.filter((l) => l.includes(SUPPORTED))), around, fc.constantFrom("\n", "\r\n"))
    .map(([before, version, after, eol]) => ["[package]", ...before, version, ...after].join(eol));
  const files = fc.oneof(arb, table);
  await differential("leanpkg.toml", files, [
    `[package]\nname = "foo"\nversion = "0.1"\nlean_version = "${SUPPORTED}"\n`,
    `# made by hand\r\n[package]\r\n\r\nlean_version = "${SUPPORTED}"`,
  ]);
});

// The property found it in about one run of ten: a lean-toolchain that starts with a byte order mark was read without
// it, so statechart accepted a file that elan refuses ("invalid toolchain name").
test("without elan, a lean-toolchain that starts with a byte order mark is refused, as elan refuses it", async () => {
  const s = sandbox();
  try {
    const { ours, elan } = await s.compare("lean-toolchain", `\uFEFF${SUPPORTED}\n`);
    assert.equal(ours.ok, false);
    assert.match(elan.error ?? "", /invalid toolchain name/);
  } finally {
    fs.rmSync(s.root, { recursive: true, force: true });
  }
});

