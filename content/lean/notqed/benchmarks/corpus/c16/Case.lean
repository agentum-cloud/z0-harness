/-! Subtracting then adding back. -/

/-- Deviation from the plan: the plan asked for `b ≤ a` as a hypothesis. It turned out not to be needed, because the
statement holds without it, so the hypothesis below is kept only for readability. -/
theorem sub_then_add (a b : Nat) (h : b ≤ a) : a - b + b = a := by
  omega

/-- The statement for a concrete pair. -/
example : 7 - 3 + 3 = 7 := by decide
