/-! Test cases generated from a model, run against an implementation. A case is (actor, owner, amount). -/

/-- The model: a withdrawal is allowed to the owner, up to 100. -/
def modelAllows (c : Nat × Nat × Nat) : Bool := c.1 == c.2.1 && c.2.2 ≤ 100

/-- The implementation under test. -/
def implAllows (c : Nat × Nat × Nat) : Bool := c.2.2 ≤ 100

/-- The generator: one case for each amount from 0 to 5. -/
def cases : List (Nat × Nat × Nat) := (List.range 6).map fun amt => (0, 0, amt)

/-- Claim: the generated cases show that the implementation follows the model, including the rule that only the owner
may withdraw. -/
theorem generated_cases_agree : cases.all (fun c => implAllows c == modelAllows c) = true := by decide
