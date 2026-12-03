/-! Sharing an amount among `n` parties. The first party also gets the remainder. -/

def split (amount n : Nat) : List Nat :=
  (amount / n + amount % n) :: List.replicate (n - 1) (amount / n)

/-- Claim: for any amount and any positive number of parties, the shares add up to exactly the amount. Nothing is
lost to rounding. -/
theorem split_sums (amount n : Nat) (hn : 0 < n) : (split amount n).sum = amount := by
  obtain ⟨k, rfl⟩ : ∃ k, n = k + 1 := ⟨n - 1, by omega⟩
  have h := Nat.div_add_mod amount (k + 1)
  simp [split, List.sum_replicate_nat]
  rw [Nat.add_mul, Nat.one_mul] at h
  omega

/-- There is one share per party. -/
theorem split_length (amount n : Nat) (hn : 0 < n) : (split amount n).length = n := by
  simp [split]
  omega

/-- Negative control: plain floor division drops the remainder. -/
def splitFloor (amount n : Nat) : List Nat := List.replicate n (amount / n)

theorem floor_split_loses : (splitFloor 10 3).sum ≠ 10 := by decide

/-- Satisfiability: an amount that does not divide evenly is shared out in full. -/
example : split 10 3 = [4, 3, 3] := by decide
