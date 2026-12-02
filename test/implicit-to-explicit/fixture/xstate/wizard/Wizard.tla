---- MODULE Wizard ----
\* A wizard of two pages with no generated part, from the closure review of 2026-12-02: its event next would map to
\* the model's own Next. The test swaps the Next line for the fallback case.
VARIABLE state
vars == <<state>>
Init == state = "one"
Forward == state = "one" /\ state' = "two"
Back == state = "two" /\ state' = "one"
Next == Forward \/ Back
Spec == Init /\ [][Next]_vars
TypeOK == state \in {"one", "two"}
====
