import Checks.Discount.Model
import Checks.Discount.Wrong

namespace Checks.Discount

/-- The discount is never more than the cap, when the cap is not negative. -/
theorem discount_le_cap (priceCents percent capCents : Int) (hCap : 0 ≤ capCents) :
    discountCents { priceCents, percent, capCents } ≤ capCents := by
  unfold discountCents
  dsimp only
  split
  · omega
  · split <;> omega

theorem discount_le_cap_witness : ∃ _priceCents _percent capCents : Int, 0 ≤ capCents :=
  ⟨1999, 50, 500, by decide⟩

theorem discount_le_cap_rejects :
    ¬ ∀ priceCents percent capCents : Int, 0 ≤ capCents →
      Wrong.noCap { priceCents, percent, capCents } ≤ capCents := by
  intro h
  exact absurd (h 1000 50 100 (by decide)) (by decide)

/-- When the cap is not in the way, the discount is the percent of the price, rounded half up. -/
theorem discount_rounds_half_up (priceCents percent capCents : Int) (hPrice : 0 < priceCents) (hPercent : 0 < percent)
    (hRoom : (priceCents * percent + 50) / 100 ≤ capCents) :
    discountCents { priceCents, percent, capCents } = (priceCents * percent + 50) / 100 := by
  unfold discountCents
  dsimp only
  split
  · omega
  · split <;> omega

theorem discount_rounds_half_up_witness :
    ∃ priceCents percent capCents : Int,
      0 < priceCents ∧ 0 < percent ∧ (priceCents * percent + 50) / 100 ≤ capCents :=
  ⟨150, 1, 10, by decide⟩

theorem discount_rounds_half_up_rejects :
    ¬ ∀ priceCents percent capCents : Int, 0 < priceCents → 0 < percent → (priceCents * percent + 50) / 100 ≤ capCents →
      Wrong.capOffByOne { priceCents, percent, capCents } = (priceCents * percent + 50) / 100 := by
  intro h
  exact absurd (h 100 10 10 (by decide) (by decide) (by decide)) (by decide)

end Checks.Discount
