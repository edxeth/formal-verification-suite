// BEGIN ledger scaffold sha256=28069559d835c39e (generated from the table by ledger scaffold; edit outside these markers)
// Plain words for the checker's charts: each state's name, each event's name.
const states = {"selected":"chosen","planned":"on the list","failed":"failed","done":"deleted"};
const steps = {"Ev_confirm":"the user asks for a real run","Ev_found_own":"the post turns out to be the user's own","Ev_look_up_fails":"the post cannot be used","Ev_x_accepts":"X accepts the deletion","Ev_x_refuses":"X refuses the deletion","Done":"nothing more happens"};
const tableState = (v) => states[v.state];
const tableStep = (action) => steps[action.replace(/\(.*$/, "")] ?? action;
// END ledger scaffold

// Yours: refine the labels when you add variables; keep each label in the ledger's chartStates.
export const state = (v) => tableState(v);
export const step = (action) => tableStep(action);
