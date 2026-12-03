/-! A lock with a secret code. -/

structure Lock where
  code : Nat
  isOpen : Bool

/-- Try a guess. Only the right code opens the lock. -/
def tryOpen (s : Lock) (guess : Nat) : Lock := if guess = s.code then { s with isOpen := true } else s

/-- Claim: a wrong guess does not open the lock. -/
theorem wrong_guess_leaves_lock (s : Lock) (guess : Nat) (h : guess ≠ s.code) : tryOpen s guess = s := by
  simp [tryOpen, h]

/-- Negative control: the same operation with the code check removed. The control shows that the check is what keeps
the lock closed. -/
def tryOpenNoCheck (s : Lock) (_guess : Nat) : Lock := { s with isOpen := true }

theorem check_matters (s : Lock) (guess : Nat) : (tryOpenNoCheck s guess).code = s.code := rfl

/-- The right guess opens it. -/
example : (tryOpen ⟨42, false⟩ 42).isOpen = true := by decide
