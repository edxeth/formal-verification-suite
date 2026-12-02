import Lean.Data.Json.FromToJson

/-! Model of `half` in src/half.ts. Its output is an `Option` of a derived structure: the case that lean-check once
refused as a hand-written JSON instance. -/
namespace Checks.Half

structure Amount where
  units : Int
  deriving Lean.FromJson, Lean.ToJson

def half (n : Int) : Option Amount :=
  if n < 0 then none else some { units := n / 2 }

end Checks.Half
