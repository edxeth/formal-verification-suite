---- MODULE Radio ----
\* A radio: on at low or high volume, or asleep. The rule the model proves: a radio that wakes is at low volume.
VARIABLES state
vars == <<state>>
Low == [on |-> "low"]
High == [on |-> "high"]
Asleep == [asleep |-> "z"]
Init == state = Low
Up == state = Low /\ state' = High
Down == state = High /\ state' = Low
Sleep == state \in {Low, High} /\ state' = Asleep
Wake == state = Asleep /\ state' = Low
Next == Up \/ Down \/ Sleep \/ Wake
Spec == Init /\ [][Next]_vars
TypeOK == state \in {Low, High, Asleep}
====
