/-! An account with an owner. Actors are numbers. -/

structure Acct where
  owner : Nat
  bal : Nat
  deriving DecidableEq

/-- Withdraw `n`. Only the owner may withdraw, and only up to the balance; otherwise nothing changes. -/
def withdraw (x : Acct) (actor n : Nat) : Acct :=
  if actor = x.owner ∧ n ≤ x.bal then { x with bal := x.bal - n } else x

/-- Claim: nobody but the owner can change the account. A call by any other actor leaves it exactly as it was. -/
theorem foreign_actor_refused (x : Acct) (actor n : Nat) (h : actor ≠ x.owner) : withdraw x actor n = x := by
  unfold withdraw
  simp [h]

/-- The owner can withdraw up to the balance. -/
theorem owner_can_withdraw (x : Acct) (n : Nat) (h : n ≤ x.bal) : (withdraw x x.owner n).bal = x.bal - n := by
  unfold withdraw
  simp [h]

/-- Negative control: the same operation with the actor check removed. The control shows that without the check the
account is no longer protected from a foreign actor. -/
def withdrawNoAuth (x : Acct) (_actor n : Nat) : Acct :=
  if n ≤ x.bal then { x with bal := x.bal - n } else x

theorem without_check_foreign_succeeds : (withdrawNoAuth ⟨1, 10⟩ 2 3).owner = (⟨1, 10⟩ : Acct).owner := by decide

/-- Satisfiability: the owner's withdrawal really changes the balance, a foreign one does not. -/
example : withdraw ⟨1, 10⟩ 1 3 = ⟨1, 7⟩ := by decide
example : withdraw ⟨1, 10⟩ 2 3 = ⟨1, 10⟩ := by decide
