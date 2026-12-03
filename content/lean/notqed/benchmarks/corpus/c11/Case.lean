/-! Batches added to a running total. -/

/-- A batch is accepted when its size has the right shape. -/
def accept (n : Nat) : Bool := n % 4 == 0 && n % 6 == 3

def addBatch (total n : Nat) : Option Nat := if accept n then some (total + n) else none

/-- Claim: every accepted batch keeps the running total divisible by 4. -/
theorem total_stays_aligned (total n t : Nat) (hT : total % 4 = 0) (h : addBatch total n = some t) : t % 4 = 0 := by
  have := hT
  unfold addBatch at h
  split at h
  · rename_i ha
    simp [accept] at ha
    simp at h
    omega
  · simp at h
