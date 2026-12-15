-- Positive: a derived BEq and `==` reach the T.ctorIdx / T.ctorIdx._impl pair Lean generates. Not a finding.
namespace Checks.Discount

inductive Tier where
  | low
  | high
  deriving BEq

def tierGate : Bool := Tier.high == Tier.low

theorem tierGate_false : tierGate = false := by decide

end Checks.Discount
