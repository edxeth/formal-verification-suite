-- Negative: T.ctorIdx has the value Lean generates, but T.ctorIdx._impl is not getObjTagNat. A finding.
namespace Checks.Discount

set_option genCtorIdx false in
inductive Tier where
  | low
  | high

unsafe def Tier.ctorIdx._impl (_t : Tier) : Nat := 0

@[implemented_by Tier.ctorIdx._impl]
def Tier.ctorIdx : Tier → Nat := fun x => Tier.casesOn (motive := fun _ => Nat) x (nat_lit 0) (nat_lit 1)

def tierGate : Bool := Tier.high.ctorIdx == 5

theorem tierGate_false : tierGate = false := by decide

end Checks.Discount
