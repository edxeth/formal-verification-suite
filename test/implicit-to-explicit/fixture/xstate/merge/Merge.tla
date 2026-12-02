---- MODULE Merge ----
\* merge: the table's part is generated; the rest is yours.
EXTENDS Naturals
\* BEGIN ledger scaffold sha256=081732ac9dd93c39 (generated from the table by ledger scaffold; edit outside these markers)
CONSTANTS DoneOn

VARIABLE state

\* the machine's states: new, skipped, ready, finished, dropped
TableTypeOK == state \in {"new", "skipped", "ready", "finished", "dropped"}
TableInit == state = "new"

\* the event upload
Ev_upload ==
    \/ state = "new" /\ state' = "ready"

\* the event skip
Ev_skip ==
    \/ state = "new" /\ state' = "skipped"

\* the event join
Ev_join ==
    \/ state = "skipped" /\ state' = "ready"

\* the event finish
Ev_finish ==
    \/ state = "ready" /\ state' = "finished"

\* the event abandon
Ev_abandon ==
    \/ state = "ready" /\ state' = "dropped"

\* an end state stays as it is, so that only a state that is not an end can deadlock
\* DoneOn is TRUE in every config but MC_break_stuck.cfg, which switches it off to show that a stuck state breaks NoDeadlock
Done == DoneOn /\ state \in {"finished", "dropped"} /\ UNCHANGED state

TableNext == Ev_upload \/ Ev_skip \/ Ev_join \/ Ev_finish \/ Ev_abandon \/ Done

\* the cells that cannot happen: the event is never enabled in that state
CannotHappen == ~(state = "new" /\ ENABLED Ev_join) /\ ~(state = "new" /\ ENABLED Ev_finish) /\ ~(state = "new" /\ ENABLED Ev_abandon) /\ ~(state = "skipped" /\ ENABLED Ev_upload) /\ ~(state = "skipped" /\ ENABLED Ev_skip) /\ ~(state = "skipped" /\ ENABLED Ev_finish) /\ ~(state = "skipped" /\ ENABLED Ev_abandon) /\ ~(state = "ready" /\ ENABLED Ev_upload) /\ ~(state = "ready" /\ ENABLED Ev_skip) /\ ~(state = "ready" /\ ENABLED Ev_join) /\ ~(state = "finished" /\ ENABLED Ev_upload) /\ ~(state = "finished" /\ ENABLED Ev_skip) /\ ~(state = "finished" /\ ENABLED Ev_join) /\ ~(state = "finished" /\ ENABLED Ev_finish) /\ ~(state = "finished" /\ ENABLED Ev_abandon) /\ ~(state = "dropped" /\ ENABLED Ev_upload) /\ ~(state = "dropped" /\ ENABLED Ev_skip) /\ ~(state = "dropped" /\ ENABLED Ev_join) /\ ~(state = "dropped" /\ ENABLED Ev_finish) /\ ~(state = "dropped" /\ ENABLED Ev_abandon)
NeverReachesFinished == state # "finished"
NeverReachesDropped == state # "dropped"
\* END ledger scaffold

\* The hand part, from the review of 2026-12-02 (ite-trial-fix-review/cases.mjs).
\* h: the server holds the file (the world around the machine)
VARIABLE h
vars == <<state, h>>
Init == TableInit /\ h = FALSE
Upload == Ev_upload /\ h' = TRUE
Skip == Ev_skip /\ UNCHANGED h
Join == Ev_join /\ UNCHANGED h
Finish == Ev_finish /\ h /\ UNCHANGED h
Abandon == Ev_abandon /\ UNCHANGED h
Stay == Done /\ UNCHANGED h
Next == Upload \/ Skip \/ Join \/ Finish \/ Abandon \/ Stay
Spec == Init /\ [][Next]_vars
TypeOK == TableTypeOK /\ h \in BOOLEAN
====
