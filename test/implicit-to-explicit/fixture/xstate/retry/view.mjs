// BEGIN ledger scaffold sha256=a69d687e0c80f48c (generated from the table by ledger scaffold; edit outside these markers)
// Plain words for the checker's charts: each state's name, each event's name.
const states = {"failed":"failed","gone":"gone"};
const steps = {"Ev_retry":"the event retry","Ev_reset":"the event reset","Ev_give_up":"the event give-up","Done":"nothing more happens"};
const tableState = (v) => states[v.state];
const tableStep = (action) => steps[action.replace(/\(.*$/, "")] ?? action;
// END ledger scaffold

// Yours: refine the labels when you add variables; keep each label in the ledger's chartStates.
export const state = (v) => tableState(v);
export const step = (action) => tableStep(action);
