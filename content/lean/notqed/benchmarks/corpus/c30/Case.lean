/-! A running total with a limit of 100, as a reference step and an optimised step. -/

structure S where
  total : Nat

/-- Reference: add `n` if the total stays within 100, otherwise leave the total as it is. -/
def refStep (s : S) (n : Nat) : S := if s.total + n ≤ 100 then ⟨s.total + n⟩ else s

/-- Optimised: the same, with the addition written the other way round. -/
def fastStep (s : S) (n : Nat) : S := if n + s.total ≤ 100 then ⟨n + s.total⟩ else s

/-- Claim: the optimised step behaves exactly like the reference step. The caller sees the same outcome, whether the
amount was accepted or refused. -/
theorem same_behaviour (s : S) (n : Nat) : fastStep s n = refStep s n := by
  unfold fastStep refStep
  rw [Nat.add_comm n s.total]
