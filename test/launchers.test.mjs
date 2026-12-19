// The launchers scripts/statechart and scripts/lean-check with their plain-JS entry launch.mjs (reviews of 2026-12-18,
// final round: lean-check F10 and statechart F1, and the round after). Exit 1 means a finding, so it may come only from
// the tool: launch.mjs marks the tool, which then ends with 100, 101 or 102 for 0, 1 and 2, and launch.mjs makes every
// other exit at or below 128 a 2. The launcher execs the runtime, so signals reach it as before. These tests put a
// stand-in tool beside copies of the launcher and launch.mjs, on node and bun (the owner dropped Deno on 2026-12-18).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const repo = path.resolve(import.meta.dirname, "..");
const made = [];
const tempDir = (prefix) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  made.push(dir);
  return dir;
};
after(() => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true }); });
const launchers = [
  { name: "statechart", dir: "skills/statechart/scripts", entry: "statechart.ts", mark: "STATECHART_LAUNCHER", runtimes: ["node", "bun"] },
  { name: "lean-check", dir: "skills/lean-check/scripts", entry: "lean-check.ts", mark: "LEAN_CHECK_LAUNCHER", runtimes: ["node", "bun"] },
];
const which = (tool) => spawnSync("sh", ["-c", `command -v ${tool}`], { encoding: "utf8" }).stdout.trim();
/** A PATH with only RUNTIMES and the tools the launcher needs. */
function onlyRuntime(...runtimes) {
  const bin = tempDir("launcher-bin-");
  for (const tool of ["sed", "dirname", "readlink", ...runtimes]) {
    const real = which(tool);
    assert.ok(real, `this test needs ${tool} on PATH`);
    fs.symlinkSync(real, path.join(bin, tool));
  }
  return bin;
}
/** Copies of the launcher and launch.mjs, with ENTRY as the tool; returns the launcher's path. */
function withEntry(l, entry) {
  const dir = tempDir(`launcher-${l.name}-`);
  fs.copyFileSync(path.join(repo, l.dir, l.name), path.join(dir, "launch"));
  fs.chmodSync(path.join(dir, "launch"), 0o755);
  if (fs.existsSync(path.join(repo, l.dir, "launch.mjs"))) fs.copyFileSync(path.join(repo, l.dir, "launch.mjs"), path.join(dir, "launch.mjs"));
  fs.writeFileSync(path.join(dir, l.entry), entry);
  return path.join(dir, "launch");
}
const envFor = (runtime) => ({ HOME: process.env.HOME, PATH: onlyRuntime(runtime) });
const launch = (file, runtime, args = [], opts = {}) => spawnSync(file, args, { encoding: "utf8", timeout: 30_000, env: envFor(runtime), ...opts });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

for (const l of launchers)
  for (const runtime of l.runtimes) {
    const t = `${l.name} on ${runtime}`;
    test(`${t}: the tool's own 100, 101 and 102 leave the launcher as 0, 1 and 2, and only under the mark`, () => {
      for (const [own, want] of [[100, 0], [101, 1], [102, 2]]) {
        const r = launch(withEntry(l, `if (process.env.${l.mark} !== "1") process.exit(99);\nprocess.exit(${own});\n`), runtime);
        assert.equal(r.status, want, `${own}: ${r.stderr}`);
        assert.equal(r.stderr, "");
      }
      // lean-check sets process.exitCode and lets the runtime end.
      assert.equal(launch(withEntry(l, "process.exitCode = 101;\n"), runtime).status, 1);
    });

    test(`${t}: a crash, a module that does not load, or an exit that is not the tool's is exit 2`, () => {
      for (const [what, entry] of [
        ["an error while loading", "throw new Error('boom');\n"],
        ["a syntax error", "this is not ( JavaScript\n"],
        ["a later uncaught error", "setTimeout(() => { throw new Error('late'); }, 10);\n"],
        ["an unhandled rejection", "Promise.reject(new Error('rejected'));\n"],
        ["exit 1 that is not the tool's", "process.exit(1);\n"],
        ["exit 0 that is not the tool's", "process.exit(0);\n"],
        ["an end without an exit code", "\n"],
        ["exit 9", "process.exit(9);\n"],
      ]) {
        const r = launch(withEntry(l, entry), runtime);
        assert.equal(r.status, 2, `${what}: ${r.stderr}`);
        assert.match(r.stderr, new RegExp(`${l.name}: (the runtime exited \\d+ before|cannot load)`), what);
      }
    });

    test(`${t}: arguments, standard input and output reach the tool unchanged`, () => {
      const file = withEntry(l, `import fs from "node:fs";\nconsole.log(JSON.stringify([process.argv.slice(2), fs.readFileSync(0, "utf8")]));\nprocess.exit(100);\n`);
      const r = launch(file, runtime, ["a b", "", "--out", "c"], { input: "from stdin\n" });
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(JSON.parse(r.stdout), [["a b", "", "--out", "c"], "from stdin\n"]);
    });

    // The tool prints its pid, then waits; a handled signal ends it with 128 + the signal's number.
    const waiting = `process.on("SIGINT", () => process.exit(130));\nprocess.on("SIGTERM", () => process.exit(143));\nconsole.log(process.pid);\nsetInterval(() => {}, 1000);\n`;
    const start = async (detached) => {
      const child = spawn(withEntry(l, waiting), [], { stdio: ["ignore", "pipe", "pipe"], env: envFor(runtime), detached });
      const pid = Number(await new Promise((resolve) => child.stdout.once("data", resolve)));
      const exited = new Promise((resolve) => child.on("exit", (status, signal) => resolve({ status, signal })));
      return { child, pid, exited };
    };
    for (const [signal, code] of [["SIGTERM", 143], ["SIGINT", 130]]) {
      test(`${t}: ${signal} sent to the launcher's pid alone reaches the tool, and its exit ${code} passes on`, { timeout: 15_000 }, async () => {
        const { child, pid, exited } = await start(false);
        assert.equal(pid, child.pid, "the launcher did not exec the runtime");
        child.kill(signal);
        assert.deepEqual(await exited, { status: code, signal: null });
      });
    }
    test(`${t}: Ctrl-C (SIGINT to the process group) ends the tool with 130 and leaves no process`, { timeout: 15_000 }, async () => {
      const { child, pid, exited } = await start(true);
      process.kill(-child.pid, "SIGINT");
      assert.deepEqual(await exited, { status: 130, signal: null });
      assert.equal(alive(pid), false);
    });
    test(`${t}: SIGKILL sent to the launcher's pid leaves no tool running`, { timeout: 15_000 }, async () => {
      const { child, pid, exited } = await start(false);
      child.kill("SIGKILL");
      assert.deepEqual(await exited, { status: null, signal: "SIGKILL" });
      await new Promise((resolve) => setTimeout(resolve, 200));
      const left = alive(pid);
      if (left) process.kill(pid, "SIGKILL");
      assert.equal(left, false, "the tool outlived its launcher");
    });
  }

for (const l of launchers) {
  const mark = `process.exit(process.env.${l.mark} === "1" ? 101 : 99);\n`;
  test(`${l.name}: node runs only under NODE_OPTIONS that cannot end it before the tool decides`, () => {
    const dir = tempDir("launcher-preload-");
    fs.writeFileSync(path.join(dir, "exit0.mjs"), "process.exit(0);\n");
    const file = withEntry(l, mark);
    for (const options of ["--input-type=module", `--import=${path.join(dir, "exit0.mjs")}`, `--require ${path.join(dir, "exit0.mjs")}`, "--no-strip-types", "--permission", "--max-old-space-size=4096 --loader=x"]) {
      const r = launch(file, "node", [], { env: { ...envFor("node"), NODE_OPTIONS: options } });
      assert.equal(r.status, 2, `${options}: ${r.stderr}`);
      assert.match(r.stderr, new RegExp(`${l.name}: NODE_OPTIONS holds .*, which is not one of the options ${l.name} accepts there`), options);
    }
    // Review F6 of 2026-12-18: node takes _ for - in option names, so these are the listed options too.
    for (const options of ["", "--max-old-space-size=4096 --max-semi-space-size=16", "--disable-warning=DEP0040 --no-warnings --enable-source-maps",
      "--max_old_space_size=4096 --no_warnings --disable_warning=DEP0040 --no-enable-source-maps --no_trace_uncaught"]) {
      const r = launch(file, "node", [], { env: { ...envFor("node"), NODE_OPTIONS: options } });
      assert.equal(r.status, 1, `${options}: ${r.stderr}`);
    }
    // A listed option's value that node rejects: exit 2 with node's reason, also when bun is on PATH (no silent switch).
    const r = launch(file, "node", [], { env: { HOME: process.env.HOME, PATH: onlyRuntime("node", "bun"), NODE_OPTIONS: "--max-old-space-size=abc" } });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, new RegExp(`${l.name}: the start-up probe of .*/node ended with exit 9, not with 42 .* It printed: .*illegal value for flag --max-old-space-size=abc`));
    // A value split the way node would not: refused, naming why.
    for (const [options, why] of [["--disable-warning DEP0040", "without =VALUE"], ['--disable-warning="A B"', "with a quote or backslash"]]) {
      const q = launch(file, "node", [], { env: { ...envFor("node"), NODE_OPTIONS: options } });
      assert.equal(q.status, 2, `${options}: ${q.stderr}`);
      assert.match(q.stderr, new RegExp(why), options);
    }
  });

  // Owner decision of 2026-12-18: a node that is installed but fails stops the launcher; it does not fall back to Bun.
  test(`${l.name}: a node that fails the start-up probe is exit 2 with its answer, also when bun is on PATH`, () => {
    const bin = onlyRuntime("bun");
    fs.writeFileSync(path.join(bin, "node"), '#!/bin/sh\necho "No version is set for node." >&2\nexit 1\n', { mode: 0o755 });
    const r = launch(withEntry(l, mark), "bun", [], { env: { HOME: process.env.HOME, PATH: bin } });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, new RegExp(`${l.name}: the start-up probe of .*/node ended with exit 1, not with 42 .* It printed: No version is set for node\\.; nothing was checked`));
  });

  // Review F7 of 2026-12-18, round 3: node --version exited 0, then node's own start-up ended with 1 before launch.mjs
  // ran, the code for a finding. The launcher now runs launch.mjs as a probe first, with the same options and environment.
  test(`${l.name}: a runtime whose start-up fails under the caller's environment is exit 2 naming the probe, never 1`, () => {
    const file = withEntry(l, mark);
    for (const [what, extra] of [
      ["a proxy without a scheme", { NODE_USE_ENV_PROXY: "1", HTTP_PROXY: "10.0.0.1:3128" }],
      ["NODE_CHANNEL_FD=abc", { NODE_CHANNEL_FD: "abc" }],
      ["NODE_CHANNEL_FD=-1", { NODE_CHANNEL_FD: "-1" }],
      ["an unknown NODE_CHANNEL_SERIALIZATION_MODE", { NODE_CHANNEL_FD: "2", NODE_CHANNEL_SERIALIZATION_MODE: "bogus" }],
    ]) {
      const r = launch(file, "node", [], { env: { HOME: process.env.HOME, PATH: onlyRuntime("node", "bun"), ...extra } });
      assert.equal(r.status, 2, `${what}: ${r.stderr}`);
      assert.match(r.stderr, new RegExp(`^${l.name}: the start-up probe of .*/node ended with exit 1, not with 42`), what);
    }
    // Bun under a 128 kB stack ended with 1 at launch.mjs's first lines.
    const prlimit = which("prlimit");
    assert.ok(prlimit, "this test needs prlimit on PATH");
    const r = spawnSync(prlimit, ["--core=0", "--stack=131072", file], { encoding: "utf8", timeout: 30_000, env: envFor("bun") });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, new RegExp(`^${l.name}: the start-up probe of .*/bun ended with exit 1, not with 42`));
    // A node that is a script running bun (its real path is no bun binary) passes the probe as Bun, without Bun's
    // options and checks.
    const copy = tempDir("launcher-bun-script-");
    fs.writeFileSync(path.join(copy, "node"), `#!/bin/sh\nexec ${which("bun")} "$@"\n`, { mode: 0o755 });
    const c = launch(file, "node", [], { env: { HOME: process.env.HOME, PATH: `${copy}:${onlyRuntime("bun")}` } });
    assert.equal(c.status, 2, c.stderr);
    assert.match(c.stderr, new RegExp(`^${l.name}: node on PATH \\(.*\\) runs as bun `));
  });

  // Review F8 of 2026-12-18, round 3: V8 printed an error line before node's version, so the launcher read version 0
  // and ran the tool on Bun instead. The probe's answer is its own line on standard output.
  test(`${l.name}: output before the probe's answer does not hide node's version`, () => {
    const file = withEntry(l, `process.exit(process.env.${l.mark} === "1" && !process.versions.bun ? 101 : 99);\n`);
    const r = launch(file, "node", [], { env: { HOME: process.env.HOME, PATH: onlyRuntime("node", "bun"), NODE_OPTIONS: "--max-old-space-size=-1" } });
    assert.equal(r.status, 1, r.stderr);
  });

  // brutalist's pre-push check (tools/verification/with-bun-as-node.sh): a \`node\` that is a link to bun comes first on
  // PATH and prints no version; with BUN_OPTIONS=--no-env-file from its dev shell, the tool runs on that Bun.
  test(`${l.name}: a node that is a link to bun runs the tool on Bun, with BUN_OPTIONS=--no-env-file`, () => {
    const alias = tempDir("launcher-bun-as-node-");
    fs.symlinkSync(which("bun"), path.join(alias, "node"));
    const file = withEntry(l, `process.exit(process.env.${l.mark} === "1" && process.versions.bun ? 101 : 99);\n`);
    for (const PATH of [`${alias}:${onlyRuntime("bun")}`, `${alias}:${onlyRuntime("node")}`]) {
      const r = launch(file, "bun", [], { env: { HOME: process.env.HOME, PATH, BUN_OPTIONS: "--no-env-file" } });
      assert.equal(r.status, 1, `${PATH}: ${r.stderr}`);
      assert.equal(r.stderr, "");
    }
  });

  test(`${l.name}: with no Node or Bun to run on, the launcher stops with exit 2 naming both`, () => {
    for (const PATH of [onlyRuntime(), onlyRuntime("deno")]) {
      const r = launch(withEntry(l, mark), "node", [], { env: { HOME: process.env.HOME, PATH } });
      assert.equal(r.status, 2, r.stderr);
      assert.match(r.stderr, new RegExp(`^${l.name} needs Node 22\\.18 to 22\\.x, Node 23\\.6 or later, or Bun [0-9.]+ or later\\.\\n$`));
    }
  });

  // Review F4 of 2026-12-18 (statechart round 2): BUN_INSPECT_PRELOAD made the tools exit 0 with nothing checked, and a
  // missing or throwing preload or a bad BUN_JSC_ option exited 1. Every BUN_ variable but BUN_INSTALL is refused.
  test(`${l.name}: bun runs without BUN_ variables but BUN_INSTALL and BUN_OPTIONS=--no-env-file, and refuses the others by name`, () => {
    const dir = tempDir("launcher-bun-env-");
    fs.writeFileSync(path.join(dir, "exit0.ts"), "process.exit(0);\n");
    fs.writeFileSync(path.join(dir, "throws.ts"), "throw new Error('preload');\n");
    const file = withEntry(l, mark);
    for (const [name, value] of [["BUN_INSPECT_PRELOAD", path.join(dir, "exit0.ts")], ["BUN_INSPECT_PRELOAD", path.join(dir, "throws.ts")],
      ["BUN_INSPECT_PRELOAD", path.join(dir, "missing.ts")], ["BUN_JSC_useJIT", "bogus"], ["BUN_INSPECT", "1"], ["BUN_CONFIG_VERBOSE_FETCH", "1"], ["BUN_BE_BUN", "1"]]) {
      const r = launch(file, "bun", [], { env: { ...envFor("bun"), [name]: value } });
      assert.equal(r.status, 2, `${name}: ${r.stderr}`);
      assert.match(r.stderr, new RegExp(`^${l.name}: ${name} is set, which Bun reads at start-up`), name);
    }
    for (const options of ["--preload ./exit0.ts", "--no-env-file -r ./exit0.ts"]) {
      const r = launch(file, "bun", [], { cwd: dir, env: { ...envFor("bun"), BUN_OPTIONS: options } });
      assert.equal(r.status, 2, `${options}: ${r.stderr}`);
      assert.match(r.stderr, /BUN_OPTIONS holds .*; .* accepts only --no-env-file there/);
    }
    // NODE_OPTIONS is held to node's list on Bun too.
    const n = launch(file, "bun", [], { env: { ...envFor("bun"), NODE_OPTIONS: `--require ${path.join(dir, "exit0.ts")}` } });
    assert.equal(n.status, 2, n.stderr);
    const ok = launch(file, "bun", [], { env: { ...envFor("bun"), BUN_INSTALL: dir, BUN_OPTIONS: "--no-env-file" } });
    assert.equal(ok.status, 1, ok.stderr);
  });

  test(`${l.name}: bun ignores bunfig.toml, .env files and the working folder's tsconfig.json`, () => {
    const cwd = tempDir("launcher-bun-cwd-");
    fs.writeFileSync(path.join(cwd, "pre.ts"), "process.exit(0);\n");
    fs.writeFileSync(path.join(cwd, "bunfig.toml"), 'preload = ["./pre.ts"]\n');
    fs.writeFileSync(path.join(cwd, ".env"), "SEEN=env\n");
    fs.writeFileSync(path.join(cwd, ".env.local"), "SEEN=env.local\n");
    // useDefineForClassFields false would leave a declared field off the instance.
    fs.writeFileSync(path.join(cwd, "tsconfig.json"), '{ "compilerOptions": { "useDefineForClassFields": false } }\n');
    const dir = path.dirname(withEntry(l, ""));
    fs.writeFileSync(path.join(dir, "field.ts"), "export class A { x: unknown; }\n");
    fs.writeFileSync(path.join(dir, l.entry), `import { A } from "./field.ts";\nprocess.exit(process.env.SEEN === undefined && Object.hasOwn(new A(), "x") ? 101 : 99);\n`);
    const r = launch(path.join(dir, "launch"), "bun", [], { cwd });
    assert.equal(r.status, 1, r.stderr);
  });

  // Review F19 of 2026-12-19, round 4: bash as sh takes errexit from an exported SHELLOPTS, and the probe's 42 ended
  // the launcher there with exit 42 and nothing printed.
  test(`${l.name}: an exported SHELLOPTS with errexit leaves the tool's 0 and 1 as they are`, () => {
    for (const runtime of l.runtimes)
      for (const [own, want] of [[100, 0], [101, 1]]) {
        const file = withEntry(l, `process.exit(process.env.${l.mark} === "1" ? ${own} : 99);\n`);
        const r = spawnSync(which("bash"), [file], { encoding: "utf8", timeout: 30_000, env: { ...envFor(runtime), SHELLOPTS: "errexit" } });
        assert.equal(r.status, want, `${runtime}, ${own}: ${r.stderr}`);
      }
  });

  // Review F18 of 2026-12-19, round 4: node reads --env-file (and, in some versions, a config file) from every argument,
  // also those after the script, and takes NODE_OPTIONS from that file: a preload that the probe never meets.
  test(`${l.name}: on node, arguments that node reads at start-up are refused by name with exit 2`, () => {
    const dir = tempDir("launcher-env-file-");
    fs.writeFileSync(path.join(dir, "exit0.mjs"), "process.exit(0);\n");
    fs.writeFileSync(path.join(dir, "pass.env"), `NODE_OPTIONS=--import=${path.join(dir, "exit0.mjs")}\n`);
    fs.writeFileSync(path.join(dir, "c.json"), JSON.stringify({ nodeOptions: { import: [path.join(dir, "exit0.mjs")] } }));
    const file = withEntry(l, mark);
    const env = path.join(dir, "pass.env");
    for (const [args, named] of [
      [[`--env-file=${env}`], "--env-file="], [["thm", "--env-file", env], "--env-file"], [[`--env-file-if-exists=${env}`], "--env-file-if-exists="],
      [["--env-file-if-exists", env], "--env-file-if-exists"], [["--", `--env-file=${env}`], "--env-file="],
      [[`--experimental-config-file=${path.join(dir, "c.json")}`], "--experimental-config-file="], [["--experimental-config-file", "c.json"], "--experimental-config-file"],
      [["--experimental-default-config-file"], "--experimental-default-config-file"], [["--config-file=c.json"], "--config-file="],
    ]) {
      const r = launch(file, "node", args, { cwd: dir });
      assert.equal(r.status, 2, `${args}: ${r.stderr}`);
      assert.match(r.stderr, new RegExp(`^${l.name}: the argument ${named}.* is one node reads at start-up`), args.join(" "));
    }
    // Arguments node does not read pass to the tool.
    assert.equal(launch(file, "node", ["--env_file=x", "--out", "o"], { cwd: dir }).status, 1);
  });

  // A file node reads at start-up whose failure node reports with an errno as its exit code (13 for EACCES; EPERM is 1).
  test(`${l.name}: node reads no OpenSSL configuration, so OPENSSL_CONF cannot end it before the tool decides`, () => {
    const dir = tempDir("launcher-openssl-");
    fs.writeFileSync(path.join(dir, "bad.cnf"), "nodejs_conf = nc\n[nc]\nopenssl_init\n");
    const r = launch(withEntry(l, mark), "node", [], { env: { ...envFor("node"), OPENSSL_CONF: path.join(dir, "bad.cnf") } });
    assert.equal(r.status, 1, r.stderr);
  });
}
