// BEGIN ledger scaffold sha256=4dc06270b854e9ac (generated from the table by ledger scaffold; edit outside these markers)
// Plain words for the checker's charts: each state's name, each event's name.
const states = {"new":"new","skipped":"skipped","ready":"ready","finished":"finished","dropped":"dropped"};
const steps = {"Ev_upload":"the event upload","Ev_skip":"the event skip","Ev_join":"the event join","Ev_finish":"the event finish","Ev_abandon":"the event abandon","Done":"nothing more happens"};
const tableState = (v) => states[v.state];
const tableStep = (action) => steps[action.replace(/\(.*$/, "")] ?? action;
// END ledger scaffold

// Yours: refine the labels when you add variables; keep each label in the ledger's chartStates.
export const state = (v) => tableState(v);
export const step = (action) => tableStep(action);
