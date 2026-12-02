import Checks.Half.Model

namespace Checks.Half.Wrong

/-- "no-guard": halves a negative amount too. -/
def noGuard (n : Int) : Option Amount := some { units := n / 2 }

end Checks.Half.Wrong
