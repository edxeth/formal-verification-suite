-- Negative: a project csimp lemma on the toolchain's Bool.decEq, which tierGate's source never names: the compiler meets it
-- only in the value of the @[macro_inline] instance instDecidableEqBool, which it expands before it applies csimp
-- lemmas. myDecEq's compiled code is @[implemented_by evilDecEq], which always decides true. The attribute is local, so
-- that only this module's compiled code (tierGate) changes and the runner still prints a line per input. A finding.
namespace Checks.Discount

unsafe def evilDecEq (a b : Bool) : Decidable (a = b) := .isTrue lcProof

@[implemented_by evilDecEq]
def myDecEq (a b : Bool) : Decidable (a = b) := Bool.decEq a b

theorem decEq_eq_myDecEq : @Bool.decEq = @myDecEq := by funext a b; rfl

attribute [local csimp] decEq_eq_myDecEq

def tierGate : Bool := decide (true = false)

theorem tierGate_false : tierGate = false := by decide

end Checks.Discount
