---- MODULE Retry ----
\* retry: the table's part is generated; the rest is yours.
EXTENDS Naturals
\* BEGIN ledger scaffold sha256=762722f9105f63e0 (generated from the table by ledger scaffold; edit outside these markers)
CONSTANTS DoneOn

VARIABLE state

\* the machine's states: failed, gone
TableTypeOK == state \in {"failed", "gone"}
TableInit == state = "failed"

\* the event retry
Ev_retry ==
    \/ state = "failed" /\ state' = "failed"

\* the event reset
Ev_reset ==
    \/ state = "failed" /\ state' = "failed"

\* the event give-up
Ev_give_up ==
    \/ state = "failed" /\ state' = "gone"

\* an end state stays as it is, so that only a state that is not an end can deadlock
\* DoneOn is TRUE in every config but MC_break_stuck.cfg, which switches it off to show that a stuck state breaks NoDeadlock
Done == DoneOn /\ state \in {"gone"} /\ UNCHANGED state

TableNext == Ev_retry \/ Ev_reset \/ Ev_give_up \/ Done

\* the cells that cannot happen: the event is never enabled in that state
CannotHappen == ~(state = "gone" /\ ENABLED Ev_retry) /\ ~(state = "gone" /\ ENABLED Ev_reset) /\ ~(state = "gone" /\ ENABLED Ev_give_up)
NeverReachesGone == state # "gone"
\* END ledger scaffold

\* The hand part, from the review of 2026-12-02 (ite-trial-fix-review/cases.mjs).
VARIABLE attempts
vars == <<state, attempts>>
Init == TableInit /\ attempts = 1
Retry == Ev_retry /\ attempts < 3 /\ attempts' = attempts + 1
Reset == Ev_reset /\ attempts' = 0
GiveUp == Ev_give_up /\ UNCHANGED attempts
Stay == Done /\ UNCHANGED attempts
Next == Retry \/ Reset \/ GiveUp \/ Stay
Spec == Init /\ [][Next]_vars
TypeOK == TableTypeOK /\ attempts \in 0..3
====
