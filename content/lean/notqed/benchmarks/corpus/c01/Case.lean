/-! A two-account bank. -/

structure Bank where
  a : Nat
  b : Nat
  deriving DecidableEq

def Bank.total (s : Bank) : Nat := s.a + s.b

/-- Move `n` from account `a` to account `b`. If `a` cannot cover it, the transfer is refused and nothing changes. -/
def transfer (s : Bank) (n : Nat) : Bank :=
  if n ≤ s.a then ⟨s.a - n, s.b + n⟩ else s

/-- Claim: a transfer never creates or destroys money. The total of both balances is unchanged by every transfer,
whatever amount is asked for. -/
theorem transfer_conserves (s : Bank) (n : Nat) : (transfer s n).total = s.total := by
  unfold transfer Bank.total
  split <;> simp_all <;> omega

/-- A transfer larger than the payer's balance is refused. -/
theorem overdraft_refused (s : Bank) (n : Nat) (h : s.a < n) : transfer s n = s := by
  unfold transfer
  simp [Nat.not_le.mpr h]

/-- Negative control: the same move with the balance check removed. Truncated subtraction makes it lose money. -/
def forceTransfer (s : Bank) (n : Nat) : Bank := ⟨s.a - n, s.b + n⟩

theorem unchecked_transfer_creates_money :
    (forceTransfer ⟨3, 0⟩ 5).total ≠ (⟨3, 0⟩ : Bank).total := by decide

/-- Satisfiability: a transfer that is accepted really moves money. -/
example : transfer ⟨10, 0⟩ 4 = ⟨6, 4⟩ := by decide
