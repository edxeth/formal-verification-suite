-- Negative: Lean's own generator (mkCtorIdx) makes the pair, but in another module than the inductive's. A finding.
import Checks.Discount.TierType
import Lean.Meta.Constructions.CtorIdx

namespace Checks.Discount

run_meta Lean.mkCtorIdx ``Tier

def tierGate : Bool := Tier.high.ctorIdx == 5

theorem tierGate_false : tierGate = false := by decide

end Checks.Discount
