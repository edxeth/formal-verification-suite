// The shop's order (fixture/shop, machine "order") made explicit as an XState 5 machine, and rewrites that change
// what it does. States are named by the ledger's state ids and the context field by the model's variable (refunds).
// The faithful machine keeps the code's behaviour: nothing checks a late payment (lead L1), so it refunds without a
// bound; the model's bound on refunds is a CONSTRAINT of its configs, which the check does not follow past.
import { assign, enqueueActions, not, raise, setup, stateIn } from "xstate";

type Ev = { type: "PAY"; amount?: number } | { type: "CANCEL" } | { type: "SHIP" } | { type: "CONFIRM" };
type Variant = "faithful" | "dropped guard" | "weakened guard" | "extra transition" | "enqueued" | "raised" | "hidden" | "payload guard";

function order(variant: Variant) {
  const refund = variant === "enqueued" ? ("refundQueued" as const) : ("refund" as const);
  // the shop ships only a paid order: one handler for every state, guarded by the state
  const ship = variant === "dropped guard" ? { target: ".shipped" } : { guard: variant === "weakened guard" ? ("notWaiting" as const) : ("paidOnly" as const), target: ".shipped" };
  return setup({
    types: { context: {} as { refunds: number; cancelledUnpaid: boolean }, events: {} as Ev },
    guards: { paidOnly: stateIn("#order.paid"), notWaiting: not(stateIn("#order.waiting")) },
    actions: {
      refund: assign({ refunds: ({ context }) => context.refunds + 1 }),
      refundQueued: enqueueActions(({ enqueue }) => enqueue.assign({ refunds: ({ context }) => context.refunds + 1 })),
    },
  }).createMachine({
    id: "order",
    context: { refunds: 0, cancelledUnpaid: false },
    initial: "waiting",
    on: { SHIP: ship },
    states: {
      waiting: {
        on: {
          // raised: the payment is confirmed by an event the machine raises itself, in the same step
          PAY: variant === "raised" ? { target: "confirming", actions: raise({ type: "CONFIRM" }) } : { target: "paid" },
          CANCEL: { target: "cancelled", actions: assign({ cancelledUnpaid: true }) },
        },
      },
      ...(variant === "raised" ? { confirming: { on: { CONFIRM: { target: "paid" } } } } : {}),
      paid: { on: { CANCEL: { target: "cancelled", actions: refund } } },
      shipped: { on: variant === "extra transition" ? { CANCEL: { target: "cancelled", actions: "refund" } } : {} },
      // not final: a payment that arrives after the cancel refunds again (lead L1), as the code did
      cancelled: {
        on: {
          PAY:
            variant === "hidden"
              ? // BUG: a field the model lacks decides: a late payment on an order cancelled unpaid, after one refund, ships it
                [{ guard: ({ context }) => context.cancelledUnpaid && context.refunds === 1, target: "shipped" }, { actions: "refund" }]
              : variant === "payload guard"
                ? // BUG: a late payment with an amount ships the cancelled order; the walk sends no payload
                  [{ guard: ({ event }) => (event.type === "PAY" ? (event.amount ?? 0) : 0) > 0, target: "shipped" }, { actions: "refund" }]
                : { actions: "refund" },
        },
      },
    },
  });
}

export const faithful = order("faithful");
export const droppedGuard = order("dropped guard");
export const weakenedGuard = order("weakened guard");
export const extraTransition = order("extra transition");
export const enqueued = order("enqueued");
export const raised = order("raised");
export const hidden = order("hidden");
export const payloadGuard = order("payload guard");
// handles no event: the walk finds no transition
export const noEvents = setup({ types: { context: {} as { refunds: number } } }).createMachine({ id: "order", context: { refunds: 0 }, initial: "waiting", states: { waiting: {} } });
