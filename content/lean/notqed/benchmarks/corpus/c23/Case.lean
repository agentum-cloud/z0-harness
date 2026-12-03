/-! Versions of a service, as functions from a request to an optional answer (`none` is a refusal). -/

/-- `new` conforms to `old` when every answer `new` gives is an answer `old` gives. -/
def Conforms (new old : Nat → Option Nat) : Prop := ∀ x v, new x = some v → old x = some v

/-- Claim: upgrading to a conforming version is compatible. A caller that got an answer from the old version still gets
that answer from the new version. -/
theorem compatible_upgrade (new old : Nat → Option Nat) (h : Conforms new old) (x v : Nat)
    (ho : old x = some v) : new x = some v ∨ new x = none := by
  cases hn : new x with
  | none => exact Or.inr rfl
  | some w => exact Or.inl (by have := h x w hn; rw [ho] at this; simp_all)

/-- A version that answers the same conforms. -/
theorem conforms_refl (f : Nat → Option Nat) : Conforms f f := fun _ _ h => h
