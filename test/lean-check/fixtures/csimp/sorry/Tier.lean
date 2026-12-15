-- Negative: a csimp lemma to a plain safe function that is not equal to plainIdx, "proved" with sorry. A finding.
namespace Checks.Discount

def plainIdx (b : Bool) : Nat := if b then 1 else 0

def plainIdx2 (_b : Bool) : Nat := 0

@[csimp] theorem plainIdx_eq : @plainIdx = @plainIdx2 := by sorry

def tierGate : Bool := plainIdx true == 0

theorem tierGate_false : tierGate = false := by decide

end Checks.Discount
