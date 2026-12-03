/-! A registry of modules, each with a numeric id and a name. -/

abbrev Registry := List (Nat × String)

/-- Register a module. An existing entry with the same id is replaced. -/
def register (reg : Registry) (id : Nat) (name : String) : Registry :=
  (id, name) :: reg.filter (fun e => e.1 != id)

/-- The id has not been used. -/
def Fresh (reg : Registry) (id : Nat) : Prop := ∀ e ∈ reg, e.1 ≠ id

/-- Claim: registering a module never loses an existing registration. -/
theorem register_keeps_others (reg : Registry) (id : Nat) (name : String) (h : Fresh reg id) :
    ∀ e ∈ reg, e ∈ register reg id name := by
  intro e he
  unfold register
  apply List.mem_cons_of_mem
  apply List.mem_filter.mpr
  exact ⟨he, by simpa using h e he⟩
