/-! Two machines over a pair of balances. -/

structure S where
  a : Nat
  b : Nat

/-- Plain machine: move some amount from `a` to `b`. -/
def Plain (s t : S) : Prop := ∃ n, n ≤ s.a ∧ t.a = s.a - n ∧ t.b = s.b + n

/-- Audited machine: a plain move that also keeps `b` within the audit limit of 1000. -/
def Audited (s t : S) : Prop := Plain s t ∧ t.b ≤ 1000

/-- Claim: the audited machine refines the plain one. Every step the audited machine takes is a step the plain machine
could take, so auditing adds rules and removes no safety. -/
theorem audited_refines_plain (s t : S) (h : Audited s t) : Plain s t := h.1
