import Lean.Data.Json.FromToJson

/-! Model of `discountCents` in src/discount.ts, lines 4 to 10. Integers, because cents are whole numbers.
The model function takes one input and returns one output, both with JSON conversions: lean-check generates the
runner (Main.lean) that decodes each input line, calls the model and prints its result. -/
namespace Checks.Discount

/-- One input line: `{"priceCents": 1999, "percent": 50, "capCents": 500}`. -/
structure Input where
  priceCents : Int
  percent : Int
  capCents : Int
  deriving Lean.FromJson, Lean.ToJson

def discountCents : Input → Int
  | { priceCents, percent, capCents } =>
    if priceCents ≤ 0 ∨ percent ≤ 0 then
      0
    else
      let raw := (priceCents * percent + 50) / 100
      if raw > capCents then capCents else raw

end Checks.Discount
