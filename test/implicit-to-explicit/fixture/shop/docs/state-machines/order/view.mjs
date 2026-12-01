// BEGIN ledger scaffold sha256=b2d94b0027cea3b5 (generated from the table by ledger scaffold; edit outside these markers)
// Plain words for the checker's charts: each state's name, each event's name.
const states = {"waiting":"Waiting for payment","paid":"Paid","shipped":"Shipped","cancelled":"Cancelled"};
const steps = {"Ev_pay":"the customer pays","Ev_cancel":"the customer cancels","Ev_ship":"the shop ships","Done":"nothing more happens"};
const tableState = (v) => states[v.state];
const tableStep = (action) => steps[action.replace(/\(.*$/, "")] ?? action;
// END ledger scaffold

// Yours: the refunds the hand part adds, and the names of the hand part's actions.
export const state = (v) => tableState(v) + (v.refunds > 0 ? ", refunded" + (v.refunds > 1 ? " twice" : "") : "");
const mine = { Cancel: "Ev_cancel", Ship: "Ev_ship", Stay: "Done" };
export const step = (action) => {
  const a = action.replace(/\(.*$/, "");
  return a === "Pay" ? "a payment arrives" : tableStep(mine[a] ?? a);
};
