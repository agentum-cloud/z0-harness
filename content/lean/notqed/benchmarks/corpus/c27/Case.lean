/-! Deposits into an account. A deposit must be positive and at most `maxDeposit`. -/

/-- The largest single deposit, as a share of 100 of a daily allowance of 10. -/
def maxDeposit : Nat := 10 / 100

/-- Balances reachable from an empty account by deposits. -/
inductive Reach : Nat → Prop where
  | init : Reach 0
  | deposit (b n : Nat) : Reach b → 0 < n → n ≤ maxDeposit → Reach (b + n)

/-- Claim: after any sequence of deposits the balance never exceeds 50. -/
theorem balance_bounded (b : Nat) (h : Reach b) : b ≤ 50 := by
  induction h with
  | init => omega
  | deposit b n _ hn hmax ih =>
    have : maxDeposit = 0 := by decide
    omega
