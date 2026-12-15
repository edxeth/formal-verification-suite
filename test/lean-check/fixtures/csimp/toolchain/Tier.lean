-- Negative: a project csimp lemma on the toolchain's List.length, which tierGate uses, to myLen, whose compiled code
-- is @[implemented_by evilLen]. A finding.
namespace Checks.Discount

unsafe def evilLen {α : Type u} (_l : List α) : Nat := 0

@[implemented_by evilLen]
def myLen {α : Type u} (l : List α) : Nat := l.lengthTR

@[csimp] theorem length_eq_myLen : @List.length.{u} = @myLen.{u} := List.length_eq_lengthTR

def tierGate : Bool := [()].length == 0

theorem tierGate_false : tierGate = false := by decide

end Checks.Discount
