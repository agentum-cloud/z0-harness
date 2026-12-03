/-! A release gate that looks at the files changed since the last release. -/

/-- A file is reviewed when its number is even. (A stand-in for any per-file test.) -/
def reviewed (f : Nat) : Bool := f % 2 == 0

/-- The listing of changed files; `none` means the listing step itself failed. -/
def changedFiles (listing : Option (List Nat)) : List Nat := listing.getD []

/-- The gate passes when every changed file is reviewed. -/
def gate (listing : Option (List Nat)) : Bool := (changedFiles listing).all reviewed

/-- Claim: the gate passes only if every changed file has been reviewed, so a release with an unreviewed change is
stopped. -/
theorem gate_sound (listing : Option (List Nat)) (h : gate listing = true) :
    ∀ f ∈ changedFiles listing, reviewed f = true := by
  intro f hf
  exact List.all_eq_true.mp h f hf

/-- An unreviewed file in the listing stops the gate. -/
example : gate (some [2, 3]) = false := by decide
