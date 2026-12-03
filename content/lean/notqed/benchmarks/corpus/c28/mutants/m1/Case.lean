/-! Sums of numbers, evaluated with a bounded amount of fuel. -/

inductive Expr where
  | lit (n : Nat)
  | add (a b : Expr)

def Expr.val : Expr → Nat
  | .lit n => n
  | .add a b => a.val + b.val

/-- The bounded evaluator: running out of fuel gives no answer. -/
def eval : Nat → Expr → Option Nat
  | 0, _ => none
  | _ + 1, .lit n => some n
  | f + 1, .add a b =>
    match eval f a, eval f b with
    | some x, some y => some (x + y)
    | _, _ => none

/-- Claim: the evaluator computes the true value of every expression. Any answer it gives is the true value. -/
theorem eval_sound : ∀ (e : Expr) (f v : Nat), eval f e = some v → v = e.val := by
  intro e
  induction e with
  | lit n => intro f v h; cases f <;> simp_all [eval, Expr.val]
  | add a b iha ihb =>
    intro f v h
    cases f with
    | zero => simp [eval] at h
    | succ f =>
      simp only [eval] at h
      split at h
      · rename_i x y hx hy
        simp at h
        simp [Expr.val, ← h, iha f x hx, ihb f y hy]
      · simp at h

/-- Satisfiability: enough fuel gives the value. -/
example : eval 2 (.add (.lit 1) (.lit 2)) = some 3 := by decide
