// One post of a delete run (deletion/Deletion.tla), as the bird trial of 2026-12-02 made it explicit: the states are
// the ledger's state ids, and X's answer is acted on only in a real run. refusedAsDeleted is the trial's broken rewrite:
// a refusal leads to "deleted", whose values equal those of an acceptance. lean holds only what the program knows
// (confirmed); the model's listed and afterDryRun describe earlier runs.
import { assign, setup } from "xstate";

type Ev = { type: "CONFIRM" } | { type: "FOUND_OWN" } | { type: "LOOK_UP_FAILS" } | { type: "X_ACCEPTS" } | { type: "X_REFUSES" };
type Variant = "faithful" | "refused as deleted" | "lean" | "lean, refused as deleted" | "unknown event";

function deletion(variant: Variant) {
  const lean = variant.startsWith("lean");
  const refusedTo = variant.endsWith("refused as deleted") ? "done" : "failed";
  return setup({
    types: { context: {} as { confirmed: boolean; listed?: boolean; afterDryRun?: boolean }, events: {} as Ev | { type: "RETRY" } },
    guards: { isRealRun: ({ context }) => context.confirmed },
    actions: { markRealRun: assign({ confirmed: true }) },
  }).createMachine({
    id: "deletion",
    initial: "selected",
    context: lean ? { confirmed: false } : { confirmed: false, listed: false, afterDryRun: false },
    states: {
      selected: {
        on: {
          CONFIRM: { actions: "markRealRun" },
          FOUND_OWN: { target: "planned" },
          // an event the ledger does not name, taking a step that the model allows for another event
          ...(variant === "unknown event" ? { RETRY: { target: "planned" } } : {}),
          LOOK_UP_FAILS: { target: "failed" },
        },
      },
      planned: {
        on: {
          X_ACCEPTS: { target: "done", guard: "isRealRun" },
          X_REFUSES: { target: refusedTo, guard: "isRealRun" },
        },
      },
      failed: { type: "final" },
      done: { type: "final" },
    },
  });
}

export const faithful = deletion("faithful");
export const refusedAsDeleted = deletion("refused as deleted");
export const lean = deletion("lean");
export const leanRefusedAsDeleted = deletion("lean, refused as deleted");
export const unknownEvent = deletion("unknown event");
