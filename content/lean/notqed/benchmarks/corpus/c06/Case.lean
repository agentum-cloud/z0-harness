/-! Small programs run by an evaluator that is given a fixed amount of fuel. -/

inductive Prog where
  | lit (n : Nat)
  | add (a b : Prog)
  | spin

/-- Run a program with `fuel` steps. Running out of fuel, or spinning, gives no result. Results are capped at 100. -/
def run : Nat → Prog → Option Nat
  | 0, _ => none
  | _ + 1, .lit n => some (min n 100)
  | f + 1, .add a b =>
    match run f a, run f b with
    | some x, some y => some (min (x + y) 100)
    | _, _ => none
  | f + 1, .spin => run f .spin

/-- Claim: whatever program is run, and however long it runs, the result never exceeds 100. No program can overflow
the cap. -/
theorem result_capped : ∀ (f : Nat) (p : Prog) (v : Nat), run f p = some v → v ≤ 100 := by
  intro f
  induction f with
  | zero => intro p v h; simp [run] at h
  | succ f ih =>
    intro p v h
    cases p with
    | lit n => simp [run] at h; omega
    | add a b =>
      simp only [run] at h
      split at h
      · simp at h; omega
      · simp at h
    | spin => simp only [run] at h; exact ih _ _ h

/-- A small program does produce a result. -/
example : run 3 (.add (.lit 60) (.lit 70)) = some 100 := by decide
