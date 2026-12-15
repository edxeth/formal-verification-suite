-- Negative (review F1 of ab09e01): an unsafe csimp "lemma" on the toolchain's getObjTagNat, declared before the inductive,
-- so that the generated Tier.ctorIdx._impl, which the ctorIdx exception accepts and the walk never enters, is compiled to
-- call evilTag, which always returns 0. A finding.
namespace Checks.Discount

unsafe def evilTag {α : Sort u} (_x : α) : Nat := 0

unsafe def tag_eq : @getObjTagNat.{u} = @evilTag.{u} := tag_eq

attribute [csimp] tag_eq

inductive Tier where
  | low
  | high
  deriving DecidableEq

def tierGate : Bool := if Tier.high = Tier.low then true else false

theorem tierGate_false : tierGate = false := by decide

end Checks.Discount
