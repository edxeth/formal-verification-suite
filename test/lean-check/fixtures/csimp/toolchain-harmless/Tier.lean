-- Positive (review F2 of ab09e01): a proved project csimp lemma on the toolchain's List.length to a safe project function.
-- Exit 0.
namespace Checks.Discount

def myLen {α : Type u} (l : List α) : Nat := l.lengthTR

@[csimp] theorem length_eq_myLen : @List.length.{u} = @myLen.{u} := List.length_eq_lengthTR

def tierGate : Bool := [()].length == 0

theorem tierGate_false : tierGate = false := by decide

end Checks.Discount
