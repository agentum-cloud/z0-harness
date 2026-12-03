/-! Addition that stops at a ceiling. -/

def addCap (cap a b : Nat) : Nat := min (a + b) cap

/-- Claim: the result never exceeds the ceiling, and when the plain sum fits under the ceiling the plain sum is
returned exactly. -/
theorem addCap_le (cap a b : Nat) : addCap cap a b ≤ cap := by
  unfold addCap; omega

theorem addCap_exact (cap a b : Nat) (h : a + b ≤ cap) : addCap cap a b = a + b := by
  unfold addCap; omega

/-- Negative control: plain addition has no ceiling, so the bound is not trivial. -/
theorem plain_add_unbounded : ¬ (∀ a b : Nat, a + b ≤ 10) := by
  intro h
  have := h 10 10
  omega

/-- Satisfiability: the hypothesis of the exactness law holds, and a sum over the ceiling is clipped. -/
example : addCap 10 3 4 = 7 := by decide
example : addCap 10 7 8 = 10 := by decide
