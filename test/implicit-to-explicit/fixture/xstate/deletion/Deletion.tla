---- MODULE Deletion ----
\* Post deletion: the table's part is generated; the rest is yours.
EXTENDS Naturals
\* BEGIN ledger scaffold sha256=d37e1236a5846f8f (generated from the table by ledger scaffold; edit outside these markers)
CONSTANTS DoneOn, When_x_accepts__planned__0, When_x_refuses__planned__0

VARIABLE state

\* the machine's states: selected, planned, failed, done
TableTypeOK == state \in {"selected", "planned", "failed", "done"}
TableInit == state = "selected"

\* the user asks for a real run
Ev_confirm ==
    \/ state = "selected" /\ state' = "selected"

\* the post turns out to be the user's own
Ev_found_own ==
    \/ state = "selected" /\ state' = "planned"

\* the post cannot be used
Ev_look_up_fails ==
    \/ state = "selected" /\ state' = "failed"

\* X accepts the deletion
Ev_x_accepts ==
    \* when the run is real
    \/ state = "planned" /\ When_x_accepts__planned__0 /\ state' = "done"

\* X refuses the deletion
Ev_x_refuses ==
    \* when the run is real
    \/ state = "planned" /\ When_x_refuses__planned__0 /\ state' = "failed"

\* an end state stays as it is, so that only a state that is not an end can deadlock
\* DoneOn is TRUE in every config but MC_break_stuck.cfg, which switches it off to show that a stuck state breaks NoDeadlock
Done == DoneOn /\ state \in {"failed", "done"} /\ UNCHANGED state

TableNext == Ev_confirm \/ Ev_found_own \/ Ev_look_up_fails \/ Ev_x_accepts \/ Ev_x_refuses \/ Done

\* the cells that cannot happen: the event is never enabled in that state
CannotHappen == ~(state = "selected" /\ ENABLED Ev_x_accepts) /\ ~(state = "selected" /\ ENABLED Ev_x_refuses) /\ ~(state = "planned" /\ ENABLED Ev_confirm) /\ ~(state = "planned" /\ ENABLED Ev_found_own) /\ ~(state = "planned" /\ ENABLED Ev_look_up_fails) /\ ~(state = "failed" /\ ENABLED Ev_confirm) /\ ~(state = "failed" /\ ENABLED Ev_found_own) /\ ~(state = "failed" /\ ENABLED Ev_look_up_fails) /\ ~(state = "failed" /\ ENABLED Ev_x_accepts) /\ ~(state = "failed" /\ ENABLED Ev_x_refuses) /\ ~(state = "done" /\ ENABLED Ev_confirm) /\ ~(state = "done" /\ ENABLED Ev_found_own) /\ ~(state = "done" /\ ENABLED Ev_look_up_fails) /\ ~(state = "done" /\ ENABLED Ev_x_accepts) /\ ~(state = "done" /\ ENABLED Ev_x_refuses)
NeverReachesFailed == state # "failed"
NeverReachesDone == state # "done"
\* END ledger scaffold

\* The hand part, as the post-deletion model of the bird trial (2026-12-02) wrote it. confirmed: the run is real.
\* listed: an earlier dry run listed this post. afterDryRun: a dry run came before this run. The machine holds
\* confirmed; listed and afterDryRun describe earlier runs.
VARIABLES confirmed, listed, afterDryRun
hand == <<confirmed, listed, afterDryRun>>
vars == <<state, confirmed, listed, afterDryRun>>
Init == TableInit /\ confirmed = FALSE /\ listed = FALSE /\ afterDryRun \in BOOLEAN
Confirm == Ev_confirm /\ confirmed' = TRUE /\ UNCHANGED <<listed, afterDryRun>>
LookUp == (Ev_found_own \/ Ev_look_up_fails) /\ UNCHANGED hand
Accept == confirmed /\ Ev_x_accepts /\ UNCHANGED hand
Refuse == confirmed /\ Ev_x_refuses /\ UNCHANGED hand
\* the dry run ends and the user runs the command again, which remembers nothing of the dry run's list
RunEnds == ~confirmed /\ state \in {"planned", "failed"}
           /\ state' = "selected" /\ confirmed' = FALSE /\ listed' = (state = "planned") /\ afterDryRun' = TRUE
Stay == Done /\ UNCHANGED hand
Next == Confirm \/ LookUp \/ Accept \/ Refuse \/ RunEnds \/ Stay
Spec == Init /\ [][Next]_vars
TypeOK == TableTypeOK /\ confirmed \in BOOLEAN /\ listed \in BOOLEAN /\ afterDryRun \in BOOLEAN
\* a post that a real run deletes after a dry run was listed by that dry run
ListedBeforeDeleted == (state = "done" /\ afterDryRun) => listed
====
