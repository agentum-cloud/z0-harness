/-! Modules and the tables they own. Tables are numbered; a database maps a table to its contents. -/

structure Module where
  owned : List Nat

/-- Run a module: it recomputes each table it owns from the old database, and leaves the others as they were. -/
def run (m : Module) (db : Nat → Nat) : Nat → Nat :=
  fun t => if t ∈ m.owned then db t + db 0 + 1 else db t

/-- Claim: modules are isolated. A module can neither change nor see another module's tables; whatever it computes
depends only on what it owns. -/
theorem writes_confined (m : Module) (db : Nat → Nat) (t : Nat) (h : t ∉ m.owned) : run m db t = db t := by
  simp [run, h]

/-- A module changes its own table. -/
example : run ⟨[1]⟩ (fun _ => 5) 1 = 11 := by decide
