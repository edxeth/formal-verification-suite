-- Positive: a derived DecidableEq and `=` reach the T.ctorIdx / T.ctorIdx._impl pair Lean generates. Not a finding.
namespace Checks.Discount

inductive Tier where
  | low
  | high
  deriving DecidableEq

def tierGate : Bool := if Tier.high = Tier.low then true else false

theorem tierGate_false : tierGate = false := by decide

end Checks.Discount
