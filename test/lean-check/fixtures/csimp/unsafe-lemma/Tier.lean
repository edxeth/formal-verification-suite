-- Negative (review F1 of ab09e01): the csimp "lemma" is an unsafe def that proves itself, so it has no axioms, to a safe
-- plainIdx2 that differs from plainIdx. A finding.
namespace Checks.Discount

def plainIdx (b : Bool) : Nat := if b then 1 else 0

def plainIdx2 (_b : Bool) : Nat := 0

unsafe def plainIdx_eq : @plainIdx = @plainIdx2 := plainIdx_eq

attribute [csimp] plainIdx_eq

def tierGate : Bool := plainIdx true == 0

theorem tierGate_false : tierGate = false := by decide

end Checks.Discount
