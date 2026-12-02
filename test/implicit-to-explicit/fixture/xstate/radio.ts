// A radio that wakes at low volume (radio/Radio.tla). radio remembers the volume with a history state and so wakes
// at high volume; loud does the same without history. Both break the model.
import { setup } from "xstate";

type Ev = { type: "UP" } | { type: "DOWN" } | { type: "SLEEP" } | { type: "WAKE" };

export const radio = setup({ types: { events: {} as Ev } }).createMachine({
  id: "radio",
  initial: "on",
  states: {
    on: { initial: "low", states: { low: { on: { UP: { target: "high" } } }, high: { on: { DOWN: { target: "low" } } }, hist: { type: "history" } }, on: { SLEEP: { target: "asleep" } } },
    asleep: { initial: "z", states: { z: {} }, on: { WAKE: { target: "on.hist" } } },
  },
});

export const loud = setup({ types: { events: {} as Ev } }).createMachine({
  id: "radio",
  initial: "on",
  states: {
    on: { initial: "low", states: { low: { on: { UP: { target: "high" } } }, high: { on: { DOWN: { target: "low" } } } }, on: { SLEEP: { target: "asleep" } } },
    asleep: { initial: "z", states: { z: {} }, on: { WAKE: { target: "on.high" } } },
  },
});
