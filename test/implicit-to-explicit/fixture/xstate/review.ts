// The false passes of the review of 2026-12-02 (ite-trial-fix-review/cases.mjs), each against its model in
// settle/, retry/, expire/ and merge/. Every broken machine took exit 0 before the fix.
import { assign, createMachine } from "xstate";

// pay and waive both go pending -> settled; only pay records the money (paid)
export const settleFaithful = createMachine({ id: "settle", initial: "pending", context: { paid: false }, states: { pending: { on: { PAY: { target: "settled", actions: assign({ paid: true }) }, WAIVE: { target: "settled" } } }, settled: { type: "final" } } });
// the waiver is recorded as a payment
export const waiveAsPaid = createMachine({ id: "settle", initial: "pending", context: { paid: false }, states: { pending: { on: { PAY: { target: "settled", actions: assign({ paid: true }) }, WAIVE: { target: "settled", actions: assign({ paid: true }) } } }, settled: { type: "final" } } });

// retry and reset both stay in failed; retry adds an attempt, reset sets none
export const retryFaithful = createMachine({ id: "retry", initial: "failed", context: { attempts: 1 }, states: { failed: { on: { RETRY: { guard: ({ context }) => context.attempts < 3, actions: assign({ attempts: ({ context }) => context.attempts + 1 }) }, RESET: { actions: assign({ attempts: 0 }) }, GIVE_UP: { target: "gone" } } }, gone: { type: "final" } } });
// reset adds an attempt, as retry does
export const resetAddsAttempt = createMachine({ id: "retry", initial: "failed", context: { attempts: 1 }, states: { failed: { on: { RETRY: { guard: ({ context }) => context.attempts < 3, actions: assign({ attempts: ({ context }) => context.attempts + 1 }) }, RESET: { guard: ({ context }) => context.attempts < 3, actions: assign({ attempts: ({ context }) => context.attempts + 1 }) }, GIVE_UP: { target: "gone" } } }, gone: { type: "final" } } });

// pay does not record the payment; only Expire, a step of the model that no event names, settles unpaid
export const payNotRecorded = createMachine({ id: "expire", initial: "pending", context: { paid: false }, states: { pending: { on: { PAY: { target: "settled" } } }, settled: { type: "final" } } });
// pay records the payment
export const payRecorded = createMachine({ id: "expire", initial: "pending", context: { paid: false }, states: { pending: { on: { PAY: { target: "settled", actions: assign({ paid: true }) } } }, settled: { type: "final" } } });

// h (the server holds the file) is not in the machine; finish needs h, which skip then join never sets
export const finishesAlways = createMachine({ id: "merge", initial: "new", states: { new: { on: { UPLOAD: { target: "ready" }, SKIP: { target: "skipped" } } }, skipped: { on: { JOIN: { target: "ready" } } }, ready: { on: { FINISH: { target: "finished" }, ABANDON: { target: "dropped" } } }, finished: { type: "final" }, dropped: { type: "final" } } });
// the same machine without the way that skips the upload
export const uploadsFirst = createMachine({ id: "merge", initial: "new", states: { new: { on: { UPLOAD: { target: "ready" } } }, ready: { on: { FINISH: { target: "finished" }, ABANDON: { target: "dropped" } } }, finished: { type: "final" }, dropped: { type: "final" } } });

// a wizard of two pages (wizard/): NEXT and BACK
export const wizard = createMachine({ id: "wizard", initial: "one", states: { one: { on: { NEXT: { target: "two" } } }, two: { on: { BACK: { target: "one" } } } } });

// the lean deletion machine (deletion.ts) whose CONFIRM also counts its clicks without a bound: the walk hits its limit
export const leanCountsConfirms = createMachine({ id: "deletion", initial: "selected", context: { confirmed: false, clicks: 0 }, states: { selected: { on: { CONFIRM: { actions: assign({ confirmed: true, clicks: ({ context }) => context.clicks + 1 }) } } } } });
