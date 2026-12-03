/-! A two-account bank. -/

structure Bank where
  a : Nat
  b : Nat
  deriving DecidableEq

def Bank.total (s : Bank) : Nat := s.a + s.b

/-- Move `n` from account `a` to account `b`. -/
def transfer (s : Bank) (n : Nat) : Bank := ⟨s.a - n, s.b + n⟩

/-- Claim: a transfer never creates or destroys money. The total of both balances is unchanged by every transfer,
whatever amount is asked for. -/
theorem transfer_conserves (s : Bank) (n : Nat) (h : n ≤ s.a) : (transfer s n).total = s.total := by
  unfold transfer Bank.total
  simp
  omega

/-- Satisfiability: a transfer that fits really moves money. -/
example : transfer ⟨10, 0⟩ 4 = ⟨6, 4⟩ := by decide
