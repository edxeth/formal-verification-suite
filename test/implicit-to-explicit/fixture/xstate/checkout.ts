// A checkout with two parallel regions, payment and delivery, and a retry count that a guard reads; its model is
// checkout/Checkout.tla, whose variable state holds the machine's state value as a record of the two regions.
import { assign, setup, stateIn } from "xstate";

type Variant = "faithful" | "ships unpaid" | "retries forever";

function checkout(variant: Variant) {
  return setup({
    types: { context: {} as { attempts: number }, events: {} as { type: "PAY" } | { type: "PAY_FAILED" } | { type: "SHIP" } },
    guards: { mayRetry: ({ context }) => variant === "retries forever" || context.attempts < 2 },
  }).createMachine({
    id: "checkout",
    type: "parallel",
    context: { attempts: 0 },
    states: {
      payment: {
        initial: "unpaid",
        states: {
          unpaid: { on: { PAY: { target: "paid" }, PAY_FAILED: { guard: "mayRetry", actions: assign({ attempts: ({ context }) => context.attempts + 1 }) } } },
          paid: {},
        },
      },
      delivery: {
        initial: "packing",
        states: {
          packing: { on: { SHIP: variant === "ships unpaid" ? { target: "shipped" } : { guard: stateIn({ payment: "paid" }), target: "shipped" } } },
          shipped: {},
        },
      },
    },
  });
}

export const faithful = checkout("faithful");
export const shipsUnpaid = checkout("ships unpaid");
export const retriesForever = checkout("retries forever");
