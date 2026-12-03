/-! A balance that may not go below zero. -/

structure Acct where
  bal : Int

/-- The invariant. -/
def NonNeg (s : Acct) : Prop := 0 ≤ s.bal

/-- Withdraw `n` if the balance covers it, otherwise do nothing. -/
def withdraw (s : Acct) (n : Int) : Acct := if n ≤ s.bal then ⟨s.bal - n⟩ else s

/-- Claim: a withdrawal can never take the balance below zero. -/
theorem withdraw_keeps_inv (s : Acct) (n : Int) (h : NonNeg s) : NonNeg (withdraw s n) := by
  unfold withdraw NonNeg at *
  split <;> simp_all <;> omega

/-- Negative control: an overdrawn account violates the invariant, so the invariant is not trivially true. -/
def overdrawn : Acct := ⟨-5⟩

theorem control_overdrawn_violates : ¬ NonNeg overdrawn := by simp [NonNeg, overdrawn]
