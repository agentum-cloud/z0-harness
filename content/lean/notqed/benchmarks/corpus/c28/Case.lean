/-! Sums of numbers, evaluated with a bounded amount of fuel. -/

inductive Expr where
  | lit (n : Nat)
  | add (a b : Expr)

def Expr.val : Expr → Nat
  | .lit n => n
  | .add a b => a.val + b.val

def Expr.depth : Expr → Nat
  | .lit _ => 1
  | .add a b => max a.depth b.depth + 1

/-- The bounded evaluator: running out of fuel gives no answer. -/
def eval : Nat → Expr → Option Nat
  | 0, _ => none
  | _ + 1, .lit n => some n
  | f + 1, .add a b =>
    match eval f a, eval f b with
    | some x, some y => some (x + y)
    | _, _ => none

/-- Soundness: any answer the evaluator gives is the true value. -/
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

/-- Claim (adequacy): with fuel at least the depth of the expression, the evaluator always gives the true value. So a statement
about the bounded run is a statement about the real value, and a refusal for lack of fuel cannot hide a property. -/
theorem eval_adequate : ∀ (e : Expr) (f : Nat), e.depth ≤ f → eval f e = some e.val := by
  intro e
  induction e with
  | lit n => intro f h; cases f with
    | zero => simp [Expr.depth] at h
    | succ f => simp [eval, Expr.val]
  | add a b iha ihb =>
    intro f h
    cases f with
    | zero => simp [Expr.depth] at h
    | succ f =>
      simp only [Expr.depth] at h
      have ha := iha f (by omega)
      have hb := ihb f (by omega)
      simp [eval, ha, hb, Expr.val]

/-- Negative control: with no fuel there is no answer, so soundness alone says nothing about such runs. -/
example : eval 0 (.lit 1) = none := rfl

/-- Satisfiability: enough fuel gives the value. -/
example : eval 2 (.add (.lit 1) (.lit 2)) = some 3 := by decide
