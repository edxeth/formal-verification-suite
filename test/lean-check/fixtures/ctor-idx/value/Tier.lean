-- Negative: T.ctorIdx._impl is the generated getObjTagNat, but T.ctorIdx's value swaps the indices, so the kernel
-- and the compiled runner disagree. A finding.
namespace Checks.Discount

set_option genCtorIdx false in
inductive Tier where
  | low
  | high

unsafe def Tier.ctorIdx._impl (t : Tier) : Nat := getObjTagNat t

@[implemented_by Tier.ctorIdx._impl]
def Tier.ctorIdx : Tier → Nat := fun x => Tier.casesOn (motive := fun _ => Nat) x (nat_lit 1) (nat_lit 0)

def tierGate : Bool := Tier.high.ctorIdx == 5

theorem tierGate_false : tierGate = false := by decide

end Checks.Discount
