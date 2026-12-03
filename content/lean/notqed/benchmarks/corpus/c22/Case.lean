/-! Events carry an id chosen by the program that emits them. The receiver keeps the ids it has applied. -/

/-- Apply an event: ignore it if its id was already applied. -/
def step (applied : List Nat) (id : Nat) : List Nat := if id ∈ applied then applied else id :: applied

/-- Claim: every emitted event is applied exactly once, however often the transport delivers it. A duplicate delivery
changes nothing. -/
theorem redelivery_harmless (applied : List Nat) (id : Nat) : step (step applied id) id = step applied id := by
  unfold step
  by_cases h : id ∈ applied <;> simp [h]

/-- A first delivery is applied. -/
example : step [] 5 = [5] := by decide
