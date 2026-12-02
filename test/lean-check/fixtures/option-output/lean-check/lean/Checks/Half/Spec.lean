import Checks.Half.Model
import Checks.Half.Wrong

namespace Checks.Half

/-- Half of an amount is never negative. -/
theorem half_not_negative (n : Int) (a : Amount) (h : half n = some a) : 0 ≤ a.units := by
  unfold half at h
  split at h
  · contradiction
  · cases h; dsimp only; omega

theorem half_not_negative_witness : ∃ (n : Int) (a : Amount), half n = some a :=
  ⟨0, { units := 0 }, rfl⟩

theorem half_not_negative_rejects :
    ¬ ∀ (n : Int) (a : Amount), Wrong.noGuard n = some a → 0 ≤ a.units := by
  intro h
  exact absurd (h (-2) { units := -1 } rfl) (by decide)

end Checks.Half
