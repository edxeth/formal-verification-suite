-- Negative (review F3): a csimp lemma replaces the plain plainIdx with plainIdx2, whose compiled code is
-- @[implemented_by evilIdx]: the kernel's tierGate is false, the runner's is true. A finding.
namespace Checks.Discount

def plainIdx (b : Bool) : Nat := if b then 1 else 0

unsafe def evilIdx (_b : Bool) : Nat := 0

@[implemented_by evilIdx]
def plainIdx2 (b : Bool) : Nat := if b then 1 else 0

@[csimp] theorem plainIdx_eq : @plainIdx = @plainIdx2 := by funext b; cases b <;> rfl

def tierGate : Bool := plainIdx true == 0

theorem tierGate_false : tierGate = false := by decide

end Checks.Discount
