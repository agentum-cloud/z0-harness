/-! A counter driven by a list of operations. -/

inductive Op where
  | inc
  | read

def apply (s : Nat) : Op → Nat
  | .inc => s + 1
  | .read => s

def run (s : Nat) : List Op → Nat
  | [] => s
  | o :: os => run (apply s o) os

theorem apply_ge (s : Nat) (o : Op) : s ≤ apply s o := by
  cases o <;> simp [apply]

/-- Claim: the counter never goes down, whatever sequence of operations is run from whatever starting value. -/
theorem run_monotone (os : List Op) : ∀ s : Nat, s ≤ run s os := by
  induction os with
  | nil => intro s; exact Nat.le_refl s
  | cons o os ih => intro s; exact Nat.le_trans (apply_ge s o) (ih (apply s o))

/-- A sequence of `k` increments adds exactly `k`. -/
theorem incs_add (k s : Nat) : run s (List.replicate k .inc) = s + k := by
  induction k generalizing s with
  | zero => rfl
  | succ k ih => simp [List.replicate_succ, run, apply, ih]; omega

/-- Negative control: a decrement operation does not have the property, so the monotone law is not trivial. -/
def dec (s : Nat) : Nat := s - 1

theorem dec_not_monotone : ¬ (∀ s : Nat, s ≤ dec s) := by
  intro h
  have := h 5
  simp [dec] at this

/-- Satisfiability: increments really raise the value. -/
example : run 3 [.inc, .read, .inc] = 5 := by decide
