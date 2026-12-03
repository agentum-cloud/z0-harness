/-! Event ids come from an abstract source `src`: the i-th event emitted gets id `src i`. How a real system produces
ids is outside the model. -/

def emitted (src : Nat → Nat) (n : Nat) : List Nat := (List.range n).map src

/-- Claim: if the source never returns the same id twice, then no two of the first `n` events share an id. -/
theorem ids_distinct (src : Nat → Nat) (hinj : Function.Injective src) (n : Nat) : (emitted src n).Nodup :=
  List.Pairwise.map src (fun _ _ hab h => hab (hinj h)) List.nodup_range

/-- Negative control: a source that repeats an id gives duplicates, so the injectivity hypothesis is needed. -/
theorem repeating_source_collides : ¬ (emitted (fun _ => 7) 2).Nodup := by decide

/-- Satisfiability: the hypothesis holds for a concrete source, and the ids it gives are distinct. -/
theorem odd_source_injective : Function.Injective (fun i : Nat => 2 * i + 1) := by
  intro a b h; simp at h; omega

example : emitted (fun i => 2 * i + 1) 3 = [1, 3, 5] := by decide
