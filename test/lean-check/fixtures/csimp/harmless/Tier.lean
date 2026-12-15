-- Positive: a csimp lemma, proved, to a plain safe function: the runner computes what the kernel does. Exit 0.
namespace Checks.Discount

def plainIdx (b : Bool) : Nat := if b then 1 else 0

def plainIdx2 (b : Bool) : Nat := match b with | true => 1 | false => 0

@[csimp] theorem plainIdx_eq : @plainIdx = @plainIdx2 := by funext b; cases b <;> rfl

def tierGate : Bool := plainIdx true == 0

theorem tierGate_false : tierGate = false := by decide

end Checks.Discount
