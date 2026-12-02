// ledger conform (references/make-explicit.md, "Check the XState machine against its model"): every transition that
// the walk finds in an explicit machine must be a step of the machine's TLA+ model under its code run, past whose
// bounds it does not follow; exit 1 names the first one that is not, exit 2 refuses what the check cannot map or never
// walked. Real xstate (this repository's dev dependency) and the real everystate that $JAVA picks, in a login shell
// as the shop tests run it. Fixture machines: fixture/xstate/.
import { after, test } from "node:test";
import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const REPO = path.resolve(import.meta.dirname, "..", "..", "..");
const XSTATE = path.join(REPO, "test", "implicit-to-explicit", "fixture", "xstate");

// The shop as its own repository, with the checkout and radio machines and their models added to the ledger; the
// machines sit outside every coverage area, uncommitted, and resolve xstate from this repository's node_modules.
function setup(): { shop: string; tool: string } {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ledger-conform-e2e-")));
  const shop = path.join(dir, "shop");
  fs.cpSync(path.join(REPO, "test", "implicit-to-explicit", "fixture", "shop"), shop, { recursive: true });
  const lf = path.join(shop, "docs", "state-machines.json");
  const ledger = JSON.parse(fs.readFileSync(lf, "utf8"));
  for (const id of ["checkout", "radio"]) {
    const model = path.join(shop, "docs", "state-machines", id);
    fs.cpSync(path.join(XSTATE, id), model, { recursive: true });
    fs.rmSync(path.join(model, "machine.json"));
    ledger.machines.push(JSON.parse(fs.readFileSync(path.join(XSTATE, id, "machine.json"), "utf8")));
    ledger.coverage[0].machines.push(id);
  }
  fs.writeFileSync(lf, JSON.stringify(ledger, null, 2) + "\n");
  const env = { ...process.env, GIT_AUTHOR_DATE: "2026-11-30T12:00:00Z", GIT_COMMITTER_DATE: "2026-11-30T12:00:00Z", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  execFileSync("git", ["init", "-q"], { cwd: shop });
  execFileSync("git", ["add", "-A"], { cwd: shop, env });
  execFileSync("git", ["commit", "-qm", "fixture"], { cwd: shop, env });
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: shop, encoding: "utf8" }).trim();
  fs.writeFileSync(lf, fs.readFileSync(lf, "utf8").replace('"commit": "0000000000"', '"commit": "' + head + '"'));
  fs.cpSync(XSTATE, path.join(shop, "machines"), { recursive: true });
  fs.symlinkSync(path.join(REPO, "node_modules"), path.join(shop, "node_modules"));
  return { shop, tool: path.join(REPO, "skills", "implicit-to-explicit", "scripts", "ledger") };
}

let made: { shop: string; tool: string } | null = null;
const q = (a: string) => "'" + a.replace(/'/g, "'\\''") + "'";
function ledger(args: string[]): { status: number; out: string } {
  made ??= setup();
  const env = { HOME: os.homedir(), USER: process.env.USER ?? "", LOGNAME: process.env.USER ?? "", TERM: "dumb", SHELL: "/bin/zsh" };
  const cmd = "cd " + q(made.shop) + " && " + [made.tool, ...args].map(q).join(" ") + " 2>&1";
  const r = spawnSync("/bin/zsh", ["-l", "-c", cmd], { env, encoding: "utf8", timeout: 120_000 });
  return { status: r.status ?? 1, out: r.stdout + r.stderr };
}
const conform = (machine: string, module: string) => ledger(["conform", "docs/state-machines.json", "--machine", machine, "--xstate", module]);
const expect = (r: { status: number; out: string }, status: number, ...parts: string[]) => {
  if (r.status !== status) throw new Error("exit " + r.status + ", want " + status + ":\n" + r.out);
  for (const p of parts) if (!r.out.includes(p)) throw new Error("no " + JSON.stringify(p) + " in:\n" + r.out);
};
after(() => {
  if (made) fs.rmSync(path.dirname(made.shop), { recursive: true, force: true });
});

test("the faithful order machine conforms; the late payment past the model's CONSTRAINT bound is not followed", () => {
  // the field cancelledUnpaid splits cancelled: from waiting (0, 1, 2 refunds) and from paid (1, 2). waiting: PAY, CANCEL;
  // paid: SHIP, CANCEL; each cancelled state: PAY, two of them to 3 refunds, past the bound: 9 transitions from 8 states
  expect(conform("order", "machines/order.ts#faithful"), 0, "takes 9 transitions from 8 states; 7 are steps of the model, 2 leave the model's bounds and are not followed", "leaving out RefundedOnce");
});

test("enqueueActions and an event the machine raises in the same step are walked, and conform", () => {
  expect(conform("order", "machines/order.ts#enqueued"), 0, "7 are steps of the model");
  // confirming on CONFIRM is taken only on the raised event; the walk must count it as taken
  expect(conform("order", "machines/order.ts#raised"), 0, "7 are steps of the model");
});

test("an order machine that ships without the guard fails: the shop ships a waiting order", () => {
  expect(conform("order", "machines/order.ts#droppedGuard"), 1, 'in "Waiting for payment" (state = "waiting", refunds = 0), the shop ships (SHIP) leads to "Shipped"', "the model's bounds: One order; a late payment refunds at most twice.");
});

test("an order machine whose guard lets a cancelled order ship fails at that step", () => {
  expect(conform("order", "machines/order.ts#weakenedGuard"), 1, 'in "Cancelled" (state = "cancelled", refunds = 0), the shop ships (SHIP) leads to "Shipped"');
});

test("an order machine with a transition the model lacks (cancel after shipping) fails at that transition", () => {
  expect(conform("order", "machines/order.ts#extraTransition"), 1, 'in "Shipped" (state = "shipped", refunds = 0), the customer cancels (CANCEL) leads to "Cancelled, refunded"', "reached by: the customer pays (PAY), the shop ships (SHIP)");
});

test("a context field the model lacks cannot hide a forbidden step: it is walked as part of the machine's state", () => {
  expect(conform("order", "machines/order.ts#hidden"), 1, 'reached by: the customer cancels (CANCEL), the customer pays (PAY)', 'the customer pays (PAY) leads to "Shipped, refunded"');
});

test("a branch the walk never takes (a guard on the event's payload) is exit 2, named, not a pass", () => {
  expect(conform("order", "machines/order.ts#payloadGuard"), 2, "the walk never took 1 transitions", "order.cancelled on PAY (branch 1)");
});

test("a history state cannot hide a forbidden step: the radio wakes at high volume", () => {
  expect(conform("radio", "machines/radio.ts#radio"), 1, 'the listener wakes it (WAKE) leads to "on, high volume"');
  expect(conform("radio", "machines/radio.ts#loud"), 1, 'the listener wakes it (WAKE) leads to "on, high volume"');
});

test("the faithful checkout with two parallel regions and a guard on the context conforms: 8 transitions from 9 states", () => {
  // not paid with 0, 1, 2 failed payments: PAY, and PAY_FAILED below 2; paid and packing with 0, 1, 2: SHIP
  expect(conform("checkout", "machines/checkout.ts#faithful"), 0, "takes 8 transitions from 9 states; 8 are steps of the model");
});

test("a checkout that ships before the payment region is paid fails at the first step", () => {
  expect(conform("checkout", "machines/checkout.ts#shipsUnpaid"), 1, 'in "not paid, packing" (state = {"payment":"unpaid","delivery":"packing"}, attempts = 0), the shop ships (SHIP) leads to "not paid, shipped"');
});

test("a checkout whose context guard lets a payment fail a third time fails at that step", () => {
  expect(conform("checkout", "machines/checkout.ts#retriesForever"), 1, "a payment fails (PAY_FAILED) leads to", "attempts = 3)");
});

test("what the check cannot map is exit 2, named: an actor, a delay, two shapes of state value, values JSON cannot hold", () => {
  expect(conform("order", "machines/unmappable.ts#invokes"), 2, 'state "order.paid" invokes an actor');
  expect(conform("order", "machines/unmappable.ts#delays"), 2, 'state "order.paid" has a delayed event (after)');
  expect(conform("order", "machines/unmappable.ts#lamp"), 2, 'state "lamp" has children of two shapes');
  expect(conform("order", "machines/unmappable.ts#bigint"), 2, 'the context field "total" in state "waiting" holds a bigint');
  expect(conform("order", "machines/unmappable.ts#aSet"), 2, 'the context field "seen" in state "waiting" holds a Set');
  expect(conform("order", "machines/unmappable.ts#payloadStore"), 2, 'the context field "refunds" in state "cancelled" holds undefined');
});

test("closure review F15: a wildcard event, spawnChild, a delayed raise and a held actor are exit 2, named", () => {
  expect(conform("order", "machines/unmappable.ts#wildcard"), 2, "handles a wildcard event");
  expect(conform("order", "machines/unmappable.ts#spawns"), 2, "spawns an actor (spawnChild)");
  expect(conform("order", "machines/unmappable.ts#delayedRaise"), 2, "sends a delayed event (raise with a delay)");
  expect(conform("order", "machines/unmappable.ts#holds"), 2, "the machine holds an actor");
});

test("closure review F15: a walk that never ends stops at its limit, exit 2, naming the field that kept changing", () => {
  expect(conform("order", "machines/unmappable.ts#endless"), 2, "passed 5000 transitions", "context field ticks");
});

test("closure review F15: a code run with no checked result is reported", () => {
  made ??= setup();
  const lf = path.join(made.shop, "docs", "state-machines.json");
  const before = fs.readFileSync(lf, "utf8");
  const l = JSON.parse(before);
  for (const r of l.machines.find((m: { id: string }) => m.id === "order").model.runs) if (r.kind === "code") delete r.checked;
  fs.writeFileSync(lf, JSON.stringify(l, null, 2) + "\n");
  try {
    expect(conform("order", "machines/order.ts#faithful"), 0, "has not been checked: run ledger runs");
  } finally {
    fs.writeFileSync(lf, before);
  }
});

test("a walk that finds no transition is exit 2, not a pass", () => {
  expect(conform("order", "machines/order.ts#noEvents"), 2, "found no transition");
});

test("a machine whose context lacks a variable of the model is exit 2, naming the variable", () => {
  expect(conform("order", "machines/checkout.ts#faithful"), 2, 'the model\'s variable "refunds" has no context field of that name');
});

test("usage errors are exit 2, so that exit 1 means only a transition that is not a step of the model", () => {
  expect(ledger(["conform", "docs/state-machines.json", "--xstate", "machines/order.ts#faithful", "--machine"]), 2, "--machine needs an id");
  expect(ledger(["conform"]), 2, "Usage");
  expect(ledger(["conform", "docs/state-machines.json", "--machine", "order"]), 2, "--xstate MODULE");
});
