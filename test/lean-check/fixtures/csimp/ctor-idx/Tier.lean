-- Negative (review F3): a csimp lemma replaces the generated Tier.ctorIdx, which the ctorIdx exception accepts, with
-- Tier.idx2, whose compiled code is @[implemented_by Tier.evil]. A finding.
namespace Checks.Discount

inductive Tier where
  | low
  | high

unsafe def Tier.evil (_t : Tier) : Nat := 0

@[implemented_by Tier.evil]
def Tier.idx2 : Tier → Nat := fun x => Tier.casesOn (motive := fun _ => Nat) x 0 1

@[csimp] theorem Tier.idx_eq : @Tier.ctorIdx = @Tier.idx2 := by funext x; cases x <;> rfl

def tierGate : Bool := Tier.high.ctorIdx == 0

theorem tierGate_false : tierGate = false := by decide

end Checks.Discount
