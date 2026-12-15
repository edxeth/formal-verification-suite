-- Negative: as generic, but the csimp attribute is local, which Lean keeps out of what importers see. It still
-- changes the code compiled after it in this module. A finding.
namespace Checks.Discount

def plainIdx (b : Bool) : Nat := if b then 1 else 0

unsafe def evilIdx (_b : Bool) : Nat := 0

@[implemented_by evilIdx]
def plainIdx2 (b : Bool) : Nat := if b then 1 else 0

theorem plainIdx_eq : @plainIdx = @plainIdx2 := by funext b; cases b <;> rfl

attribute [local csimp] plainIdx_eq

def tierGate : Bool := plainIdx true == 0

theorem tierGate_false : tierGate = false := by decide

end Checks.Discount
