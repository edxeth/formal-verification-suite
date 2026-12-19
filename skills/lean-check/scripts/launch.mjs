// Fork (reviews of 2026-12-18): scripts/lean-check runs this plain-JS entry in place of lean-check.ts (exec, so signals reach
// the runtime as before). A runtime exits 1 on an uncaught error, and 1 means a finding, so the tool's own verdict must be
// told from it: marked by LEAN_CHECK_LAUNCHER, lean-check.ts ends with 100, 101 or 102 for 0, 1 and 2, and this file turns those back.
// Every other exit at or below 128 (a crash, a module that does not load, a stray process.exit) becomes 2; above 128
// (a signal: 130 and 143) passes on.
// Review F7 of 2026-12-18, round 3: the launcher first runs this file under LEAN_CHECK_LAUNCH_PROBE=1, with the same
// runtime, options and environment. It then prints the runtime and its version and ends with 42 once the handlers below
// are in place; the launcher runs the tool only after that answer.
const probe = process.env.LEAN_CHECK_LAUNCH_PROBE === "1";
process.env.LEAN_CHECK_LAUNCHER = "1";
const own = new Map([[100, 0], [101, 1], [102, 2]]);
process.on("exit", (code) => {
  if (probe) return;
  if (own.has(code)) process.exitCode = own.get(code);
  else if (code <= 128) {
    process.stderr.write(`lean-check: the runtime exited ${code} before lean-check gave its result (it failed to start or crashed); nothing was checked.\n`);
    process.exitCode = 2;
  }
});
for (const event of ["uncaughtException", "unhandledRejection"])
  process.on(event, (error) => {
    process.stderr.write(`${error?.stack ?? error}\n`);
    process.exit(2);
  });
if (probe) {
  process.stdout.write(`launch-probe: ${process.versions.bun ? `bun ${process.versions.bun}` : `node ${process.versions.node}`}\n`);
  process.exit(42);
}
import("./lean-check.ts").catch((error) => {
  process.stderr.write(`lean-check: cannot load lean-check.ts: ${error?.stack ?? error}\n`);
  process.exit(2);
});
