---- MODULE Expire ----
\* expire: the table's part is generated; the rest is yours.
EXTENDS Naturals
\* BEGIN ledger scaffold sha256=78633761ddc2eaf4 (generated from the table by ledger scaffold; edit outside these markers)
CONSTANTS DoneOn

VARIABLE state

\* the machine's states: pending, settled
TableTypeOK == state \in {"pending", "settled"}
TableInit == state = "pending"

\* the event pay
Ev_pay ==
    \/ state = "pending" /\ state' = "settled"

\* an end state stays as it is, so that only a state that is not an end can deadlock
\* DoneOn is TRUE in every config but MC_break_stuck.cfg, which switches it off to show that a stuck state breaks NoDeadlock
Done == DoneOn /\ state \in {"settled"} /\ UNCHANGED state

TableNext == Ev_pay \/ Done

\* the cells that cannot happen: the event is never enabled in that state
CannotHappen == ~(state = "settled" /\ ENABLED Ev_pay)
NeverReachesSettled == state # "settled"
\* END ledger scaffold

\* The hand part, from the review of 2026-12-02 (ite-trial-fix-review/cases.mjs).
VARIABLE paid
vars == <<state, paid>>
Init == TableInit /\ paid = FALSE
Pay == Ev_pay /\ paid' = TRUE
\* the bill runs out unpaid: the world's step, no event of the machine
Expire == state = "pending" /\ state' = "settled" /\ UNCHANGED paid
Stay == Done /\ UNCHANGED paid
Next == Pay \/ Expire \/ Stay
Spec == Init /\ [][Next]_vars
TypeOK == TableTypeOK /\ paid \in BOOLEAN
====
