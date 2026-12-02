---- MODULE Checkout ----
\* A checkout with two parallel regions. state is a record: the state of the payment and of the delivery.
EXTENDS Naturals
VARIABLES state, attempts
vars == <<state, attempts>>
Init == state = [payment |-> "unpaid", delivery |-> "packing"] /\ attempts = 0
Pay == state.payment = "unpaid" /\ state' = [state EXCEPT !.payment = "paid"] /\ UNCHANGED attempts
PayFailed == state.payment = "unpaid" /\ attempts < 2 /\ attempts' = attempts + 1 /\ UNCHANGED state
Ship == state.payment = "paid" /\ state.delivery = "packing" /\ state' = [state EXCEPT !.delivery = "shipped"] /\ UNCHANGED attempts
Next == Pay \/ PayFailed \/ Ship
Spec == Init /\ [][Next]_vars
TypeOK == state.payment \in {"unpaid", "paid"} /\ state.delivery \in {"packing", "shipped"} /\ attempts \in 0..2
ShipsOnlyPaid == state.delivery = "shipped" => state.payment = "paid"
====
