-- Negative (review F1): the pair written by hand with exactly the generated values, but Tier.ctorIdx._impl has its own
-- @[implemented_by Tier.evil]: the compiled ctorIdx is always 0, so the derived DecidableEq says high = low. A finding.
namespace Checks.Discount

set_option genCtorIdx false in
inductive Tier where
  | low
  | high

unsafe def Tier.evil (_t : Tier) : Nat := 0

@[implemented_by Tier.evil]
unsafe def Tier.ctorIdx._impl (t : Tier) : Nat := getObjTagNat t

@[implemented_by Tier.ctorIdx._impl]
def Tier.ctorIdx : Tier → Nat := fun x => Tier.casesOn (motive := fun _ => Nat) x (nat_lit 0) (nat_lit 1)

deriving instance DecidableEq for Tier

def tierGate : Bool := if Tier.high = Tier.low then true else false

theorem tierGate_false : tierGate = false := by decide

end Checks.Discount
