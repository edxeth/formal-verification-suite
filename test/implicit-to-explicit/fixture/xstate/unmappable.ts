// Machines that conform cannot map to steps of a model: an invoked actor, a delayed event, a state whose children
// have two shapes, and context values that JSON cannot hold.
import { assign, fromPromise, raise, setup, spawnChild } from "xstate";

export const invokes = setup({
  types: { context: {} as { refunds: number } },
  actors: { charge: fromPromise(async () => "charged") },
}).createMachine({
  id: "order",
  context: { refunds: 0 },
  initial: "waiting",
  states: { waiting: { on: { PAY: { target: "paid" } } }, paid: { invoke: { src: "charge", onDone: { target: "shipped" } } }, shipped: {} },
});

export const delays = setup({ types: { context: {} as { refunds: number } } }).createMachine({
  id: "order",
  context: { refunds: 0 },
  initial: "waiting",
  states: { waiting: { on: { PAY: { target: "paid" } } }, paid: { after: { 1000: { target: "shipped" } } }, shipped: {} },
});

// "off" has no children and "on" has: the value is "off" or {"on": "low"}
export const lamp = setup({}).createMachine({
  id: "lamp",
  initial: "off",
  states: { off: { on: { ON: { target: "on" } } }, on: { initial: "low", states: { low: {}, high: {} }, on: { OFF: { target: "off" } } } },
});

export const bigint = setup({ types: { context: {} as { refunds: number; total: bigint } } }).createMachine({
  id: "order",
  context: { refunds: 0, total: 10n },
  initial: "waiting",
  states: { waiting: { on: { PAY: { target: "paid" } } }, paid: {} },
});

export const aSet = setup({ types: { context: {} as { refunds: number; seen: Set<string> } } }).createMachine({
  id: "order",
  context: { refunds: 0, seen: new Set<string>() },
  initial: "waiting",
  states: { waiting: { on: { PAY: { target: "paid" } } }, paid: {} },
});

// an action stores a field of the event; the walk sends no payload, so the model's variable becomes undefined
export const payloadStore = setup({ types: { context: {} as { refunds: number }, events: {} as { type: "PAY" } | { type: "CANCEL"; refunds?: number } } }).createMachine({
  id: "order",
  context: { refunds: 0 },
  initial: "waiting",
  states: { waiting: { on: { CANCEL: { target: "cancelled", actions: assign({ refunds: ({ event }) => (event.type === "CANCEL" ? (event.refunds as number) : 0) }) } } }, cancelled: {} },
});

export const wildcard = setup({ types: { context: {} as { refunds: number } } }).createMachine({
  id: "order",
  context: { refunds: 0 },
  initial: "waiting",
  states: { waiting: { on: { "*": { target: "paid" } } }, paid: {} },
});

export const spawns = setup({ types: { context: {} as { refunds: number } }, actors: { charge: fromPromise(async () => "charged") } }).createMachine({
  id: "order",
  context: { refunds: 0 },
  initial: "waiting",
  states: { waiting: { on: { PAY: { target: "paid", actions: spawnChild("charge") } } }, paid: {} },
});

export const delayedRaise = setup({ types: { context: {} as { refunds: number } } }).createMachine({
  id: "order",
  context: { refunds: 0 },
  initial: "waiting",
  states: { waiting: { on: { PAY: { target: "paid", actions: raise({ type: "SHIP" }, { delay: 1000 }) } } }, paid: { on: { SHIP: { target: "shipped" } } }, shipped: {} },
});

// an actor spawned inside assign and held in the context: the snapshot holds a child
export const holds = setup({ types: { context: {} as { refunds: number; charge: unknown } }, actors: { charge: fromPromise(async () => "charged") } }).createMachine({
  id: "order",
  context: { refunds: 0, charge: null },
  initial: "waiting",
  states: { waiting: { on: { PAY: { target: "paid", actions: assign({ charge: ({ spawn }) => spawn("charge") }) } } }, paid: {} },
});

// every PAY changes only a field the model lacks, so the walk never repeats a state and reaches its limit
export const endless = setup({ types: { context: {} as { refunds: number; ticks: number } } }).createMachine({
  id: "order",
  context: { refunds: 0, ticks: 0 },
  initial: "waiting",
  states: { waiting: { on: { PAY: { actions: assign({ ticks: ({ context }) => context.ticks + 1 }) } } } },
});
