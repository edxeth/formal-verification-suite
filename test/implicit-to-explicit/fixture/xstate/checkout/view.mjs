// Plain words for the checkout's states and steps.
const payment = { unpaid: "not paid", paid: "paid" };
const delivery = { packing: "packing", shipped: "shipped" };
export const state = (v) => payment[v.state.payment] + ", " + delivery[v.state.delivery] + (v.attempts > 0 ? ", " + v.attempts + " failed payments" : "");
const steps = { Pay: "the customer pays", PayFailed: "a payment fails", Ship: "the shop ships" };
export const step = (action) => steps[action.replace(/\(.*$/, "")] ?? action;
