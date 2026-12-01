import Checks.Discount.Model

/-! Wrong versions of `discountCents`, one per entry of the manifest's `wrong` (the same as lean-check/discount/wrong.ts).
lean-check runs each one through the generated runner and requires it to print what its real-code command prints.
The companion proofs reject them. -/
namespace Checks.Discount.Wrong

/-- "no-cap": forgets the cap. -/
def noCap : Input → Int
  | { priceCents, percent, .. } =>
    if priceCents ≤ 0 ∨ percent ≤ 0 then 0 else (priceCents * percent + 50) / 100

/-- "round-down": rounds down instead of half up. -/
def roundDown : Input → Int
  | { priceCents, percent, capCents } =>
    if priceCents ≤ 0 ∨ percent ≤ 0 then
      0
    else
      let raw := (priceCents * percent) / 100
      if raw > capCents then capCents else raw

/-- "cap-off-by-one": hands out one cent less than the cap. -/
def capOffByOne : Input → Int
  | { priceCents, percent, capCents } =>
    if priceCents ≤ 0 ∨ percent ≤ 0 then
      0
    else
      let raw := (priceCents * percent + 50) / 100
      if raw ≥ capCents then capCents - 1 else raw

end Checks.Discount.Wrong
