// conform's exits for each answer of everystate, through its engine seam with a fake everystate: 0 a pass, 20 (also
// without the model's bounds) and 12 a transition that is not a step (exit 1), 20 that conforms without the bounds a
// step past them (not followed), any other exit of everystate exit 2, and a start the model lacks exit 1.
import { test } from "node:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { conformCmd } from "../../../skills/implicit-to-explicit/scripts/conform.ts";

const REPO = path.resolve(import.meta.dirname, "..", "..", "..");
const MODULE = path.join(REPO, "test", "implicit-to-explicit", "fixture", "xstate", "checkout.ts") + "#faithful";

// FAKE_START answers a trace of one line, FAKE_STEP a longer one, FAKE_FREE a run with -noconstraints
const FAKE = String.raw`#!/bin/sh
t=""; free=""; probe=""
while [ $# -gt 0 ]; do case "$1" in -trace) t="$2"; shift ;; -noconstraints) free=1 ;; -behavior) probe=1 ;; esac; shift; done
if [ -n "$probe" ]; then echo '{"status":"conforms","vars":["attempts","state"]}'; exit 0; fi
n=$(wc -l < "$t")
if [ "$n" -eq 1 ]; then c=$FAKE_START; elif [ -n "$free" ]; then c=$FAKE_FREE; else c=$FAKE_STEP; fi
case $c in
  0) echo '{"status":"conforms"}' ;;
  20) echo '{"status":"mismatch","message":"fake mismatch","enabled":[]}' ;;
  12) echo '{"status":"invariant","name":"ShipsOnlyPaid","message":"fake invariant"}' ;;
  *) echo '{"status":"trace-error","message":"fake trace error"}' ;;
esac
exit $c
`;

async function run(start: number, step: number, free: number): Promise<{ code: number; out: string }> {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "conform-engine-")));
  fs.mkdirSync(path.join(root, "m"));
  fs.writeFileSync(path.join(root, "m", "MC_code.cfg"), "SPECIFICATION Spec\n");
  // the actions conform names for the checkout's events (PAY is Pay); the fake everystate never reads the module
  fs.writeFileSync(path.join(root, "m", "M.tla"), "---- MODULE M ----\nPay == TRUE\nPayFailed == TRUE\nShip == TRUE\nNext == Pay \\/ PayFailed \\/ Ship\nSpec == Init /\\ [][Next]_vars\n====\n");
  fs.writeFileSync(path.join(root, "m", "view.mjs"), "export const state = (v) => v.state.payment;\n");
  const fake = path.join(root, "everystate");
  fs.writeFileSync(fake, FAKE, { mode: 0o755 });
  const ledger = { machines: [{ id: "checkout", events: [{ id: "pay", name: "pay" }, { id: "pay-failed", name: "a payment fails" }, { id: "ship", name: "ship" }], model: { spec: "m/M.tla", view: "m/view.mjs", bounds: "One checkout.", rules: [{ id: "ShipsOnlyPaid", says: "The shop ships only a paid checkout." }], runs: [{ kind: "code", config: "MC_code.cfg", rules: [], checked: {} }] } }] };
  Object.assign(process.env, { FAKE_START: String(start), FAKE_STEP: String(step), FAKE_FREE: String(free) });
  const o: string[] = [];
  const io = { out: (s: string) => void o.push(s), err: (s: string) => void o.push(s) };
  const code = await conformCmd({ ledger, root, machine: "checkout", module: MODULE, engine: () => ({ file: fake, via: "fake" }) }, io);
  fs.rmSync(root, { recursive: true });
  return { code, out: o.join("") };
}
const want = (r: { code: number; out: string }, code: number, part: string) => {
  if (r.code !== code || !r.out.includes(part)) throw new Error("exit " + r.code + ", want " + code + " and " + JSON.stringify(part) + ":\n" + r.out);
};

test("everystate exit 0 everywhere: a pass that counts every transition", async () => want(await run(0, 0, 0), 0, "8 are steps of the model"));
test("exit 20, also without the bounds: exit 1 with everystate's words and the model's bounds", async () => {
  const r = await run(0, 20, 20);
  want(r, 1, "fake mismatch");
  want(r, 1, "the model's bounds: One checkout.");
});
test("exit 12: exit 1 naming the rule", async () => want(await run(0, 12, 0), 1, "it breaks the rule ShipsOnlyPaid: The shop ships only a paid checkout."));
// closure review F13: a rule broken just past a bound is still a broken rule; the model check looks at that state too
test("exit 20, then 12 without the bounds: exit 1 naming the rule", async () => want(await run(0, 20, 12), 1, "it breaks the rule ShipsOnlyPaid"));
test("exit 21 of everystate: exit 2, not a verdict", async () => want(await run(0, 21, 0), 2, "everystate conform exited 21"));
test("exit 21 without the bounds: exit 2", async () => want(await run(0, 20, 21), 2, "-noconstraints exited 21"));
test("a start the model lacks: exit 1", async () => want(await run(20, 0, 0), 1, "starts in a state that the model does not start in"));
test("every step past the bounds: none followed, so the transitions beyond the start are never taken: exit 2", async () => want(await run(0, 20, 0), 2, "the walk never took"));
