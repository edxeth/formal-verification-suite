// BEGIN ledger scaffold sha256=941d1ff5c8be1e2b (generated from the table by ledger scaffold; edit outside these markers)
// Plain words for the checker's charts: each state's name, each event's name.
const states = {"pending":"pending","settled":"settled"};
const steps = {"Ev_pay":"the event pay","Ev_waive":"the event waive","Done":"nothing more happens"};
const tableState = (v) => states[v.state];
const tableStep = (action) => steps[action.replace(/\(.*$/, "")] ?? action;
// END ledger scaffold

// Yours: refine the labels when you add variables; keep each label in the ledger's chartStates.
export const state = (v) => tableState(v);
export const step = (action) => tableStep(action);
