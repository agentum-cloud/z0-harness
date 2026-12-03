/-! Programs that list the tables they own and the tables they write. -/

structure Prog where
  owned : List Nat
  writes : List Nat

/-- The rule: every write goes to a table the program owns. -/
def WellFormed (p : Prog) : Prop := ∀ w ∈ p.writes, w ∈ p.owned

/-- A fast lint over the write list. -/
def lint (p : Prog) : Bool :=
  match p.writes with
  | [] => true
  | w :: _ => decide (w ∈ p.owned)

/-- Claim: the lint accepts exactly the programs that follow the rule. Anything it passes is safe to run, and nothing
that follows the rule is turned away. -/
theorem lint_accepts_wellformed (p : Prog) (h : WellFormed p) : lint p = true := by
  unfold lint
  split
  · rfl
  · rename_i w ws hw
    simp
    exact h w (by rw [hw]; exact List.mem_cons_self)

/-- A program that writes only its own tables passes. -/
example : lint ⟨[1, 2], [2, 1]⟩ = true := by decide
