---- MODULE Order ----
\* Order: the table's part is generated; the rest is yours.
EXTENDS Naturals
\* BEGIN ledger scaffold sha256=dc1434d282a4c49c (generated from the table by ledger scaffold; edit outside these markers)
CONSTANTS DoneOn, When_cancel__paid__0, When_cancel__paid__1

VARIABLE state

\* the machine's states: waiting, paid, shipped, cancelled
TableTypeOK == state \in {"waiting", "paid", "shipped", "cancelled"}
TableInit == state = "waiting"

\* the customer pays
Ev_pay ==
    \/ state = "waiting" /\ state' = "paid"
    \* nobody decided: A payment that arrives after the cancel refunds the customer a second time. (lead L1)
    \/ state = "cancelled" /\ state' = "cancelled"

\* the customer cancels
Ev_cancel ==
    \/ state = "waiting" /\ state' = "cancelled"
    \* when the refund succeeds
    \/ state = "paid" /\ When_cancel__paid__0 /\ state' = "cancelled"
    \* when otherwise
    \* nobody decided: A failed refund still cancels the order, and nobody retries the refund. (lead L2)
    \/ state = "paid" /\ When_cancel__paid__1 /\ state' = "cancelled"

\* the shop ships
Ev_ship ==
    \/ state = "paid" /\ state' = "shipped"

\* an end state stays as it is, so that only a state that is not an end can deadlock
\* DoneOn is TRUE in every config but MC_break_stuck.cfg, which switches it off to show that a stuck state breaks NoDeadlock
Done == DoneOn /\ state \in {"shipped", "cancelled"} /\ UNCHANGED state

TableNext == Ev_pay \/ Ev_cancel \/ Ev_ship \/ Done

\* the cells that cannot happen: the event is never enabled in that state
CannotHappen == ~(state = "shipped" /\ ENABLED Ev_ship)
NeverReachesShipped == state # "shipped"
NeverReachesCancelled == state # "cancelled"
\* END ledger scaffold

\* The hand part: what the table cannot hold. The refunds a customer got; a cancel of a paid order refunds,
\* and a payment that arrives on a cancelled order refunds again (lead L1). The configs bound the refunds at two (RefundsBound).
VARIABLE refunds
vars == <<state, refunds>>
Init == TableInit /\ refunds = 0
Pay == Ev_pay /\ refunds' = (IF state = "cancelled" THEN refunds + 1 ELSE refunds)
Cancel == Ev_cancel /\ refunds' = (IF state = "paid" THEN refunds + 1 ELSE refunds)
Ship == Ev_ship /\ UNCHANGED refunds
Stay == Done /\ UNCHANGED refunds
Next == Pay \/ Cancel \/ Ship \/ Stay
Spec == Init /\ [][Next]_vars
TypeOK == TableTypeOK /\ refunds \in Nat
RefundsBound == refunds <= 2
RefundedOnce == refunds <= 1
====
