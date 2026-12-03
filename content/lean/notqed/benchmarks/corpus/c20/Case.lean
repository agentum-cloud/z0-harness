/-! An event log. Design rule of the system being modelled: writes by different users never touch a common row, so
users never conflict with each other. -/

structure St where
  nextId : Nat
  log : List (Nat × Nat)   -- (event id, user)

/-- Record an event for `user` under the next id. -/
def emit (s : St) (user : Nat) : St := { nextId := s.nextId + 1, log := (s.nextId, user) :: s.log }

/-- Claim: every event gets an id that no earlier event has: the new event takes the next id, and every earlier
event has a smaller one. -/
theorem emit_id_fresh (s : St) (user : Nat) (h : ∀ e ∈ s.log, e.1 < s.nextId) :
    (emit s user).log.head?.map (·.1) = some s.nextId ∧ ∀ e ∈ s.log, e.1 ≠ s.nextId := by
  refine ⟨rfl, ?_⟩
  intro e he
  have := h e he
  omega

/-- Two emissions get different ids. -/
example : ((emit (emit ⟨0, []⟩ 1) 2).log.map (·.1)) = [1, 0] := by decide
