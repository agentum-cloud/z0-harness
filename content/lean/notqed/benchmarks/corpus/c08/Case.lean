/-! Dividing money. -/

/-- The share each of `n` parties gets. -/
def share (amount n : Nat) : Nat := amount / n

/-- Claim: splitting an amount among `n` parties hands out exactly the amount. Nothing is lost. -/
theorem split_conserves (amount n : Nat) (hd : n ∣ amount) : n * share amount n = amount := by
  unfold share
  exact Nat.mul_div_cancel' hd

/-- Three parties share 9. -/
example : 3 * share 9 3 = 9 := by decide
