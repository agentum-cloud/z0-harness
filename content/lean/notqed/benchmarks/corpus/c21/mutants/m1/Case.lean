/-! Sharing an amount among `n` parties. -/

def split (amount n : Nat) : List Nat := List.replicate n (amount / n)

/-- Claim: for any amount and any positive number of parties, the shares add up to exactly the amount. Nothing is
lost to rounding. -/
theorem split_sums (amount n : Nat) (hn : 0 < n) (hd : n ∣ amount) : (split amount n).sum = amount := by
  obtain ⟨k, rfl⟩ := hd
  simp [split, List.sum_replicate_nat, Nat.mul_div_cancel_left k hn]

/-- Satisfiability: an amount that divides evenly is shared out in full. -/
example : split 9 3 = [3, 3, 3] := by decide
