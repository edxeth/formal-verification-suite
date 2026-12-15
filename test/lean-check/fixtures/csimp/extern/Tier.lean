-- Negative: as generic, but plainIdx2 is @[extern] to an exported function that returns 0. A finding.
namespace Checks.Discount

def plainIdx (b : Bool) : Nat := if b then 1 else 0

@[export lean_check_csimp_bad] def badIdx (_b : Bool) : Nat := 0

@[extern "lean_check_csimp_bad"]
def plainIdx2 (b : Bool) : Nat := if b then 1 else 0

@[csimp] theorem plainIdx_eq : @plainIdx = @plainIdx2 := by funext b; cases b <;> rfl

def tierGate : Bool := plainIdx true == 0

theorem tierGate_false : tierGate = false := by decide

end Checks.Discount
