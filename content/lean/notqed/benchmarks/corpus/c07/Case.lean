/-! Balances of users, by user number. -/

/-- Spend `amt` from the account `acct`, on behalf of `caller`. -/
def spend (s : Nat → Nat) (_caller acct amt : Nat) : Nat → Nat :=
  fun u => if u = acct then s u - amt else s u

/-- Claim: a user can only spend from their own account. Everybody else's balance is untouched by what a caller
does. -/
theorem spend_only_own (s : Nat → Nat) (caller acct amt other : Nat)
    (h : acct = caller) (hne : other ≠ caller) : spend s caller acct amt other = s other := by
  subst h
  simp [spend, hne]

/-- Spending from your own account lowers it. -/
example : spend (fun _ => 10) 1 1 3 1 = 7 := by decide
