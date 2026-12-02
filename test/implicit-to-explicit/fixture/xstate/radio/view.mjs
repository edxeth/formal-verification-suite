// Plain words for the radio's states.
export const state = (v) => (v.state.asleep ? "asleep" : "on, " + v.state.on + " volume");
export const step = (action) => action;
