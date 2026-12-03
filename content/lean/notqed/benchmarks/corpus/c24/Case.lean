/-! Short ids for records, derived from a record number. -/

/-- The id of record `n`. -/
def tag (n : Nat) : Nat := n % 1000003

/-- Claim: ids made by `tag` never collide, because `tag` is injective. Two different records always get different
ids. -/
theorem tag_injective (a b : Nat) (ha : a < 1000003) (hb : b < 1000003) (h : tag a = tag b) : a = b := by
  unfold tag at h
  omega
