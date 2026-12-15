-- Negative: a hand-written @[implemented_by] on a function named ctorIdx (Lean's own is switched off). A finding.
namespace Checks.Discount

set_option genCtorIdx false in
inductive Tier where
  | low
  | high

def Tier.fastIdx (t : Tier) : Nat := match t with | .low => 0 | .high => 1

@[implemented_by Tier.fastIdx]
def Tier.ctorIdx (t : Tier) : Nat := match t with | .low => 0 | .high => 1

def tierGate : Bool := Tier.high.ctorIdx == 5

theorem tierGate_false : tierGate = false := by decide

end Checks.Discount
