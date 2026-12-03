/-! A queue of numbers kept as a list, front first. -/

def enq (q : List Nat) (x : Nat) : List Nat := q ++ [x]

def deq : List Nat → Option (Nat × List Nat)
  | [] => none
  | h :: t => some (h, t)

/-- Claim: first in, first out. Adding to the back never changes what comes out of the front, and the rest of the queue
keeps its order with the new element behind it. -/
theorem deq_enq_front (q : List Nat) (x h : Nat) (t : List Nat) (hq : deq q = some (h, t)) :
    deq (enq q x) = some (h, enq t x) := by
  cases q with
  | nil => simp [deq] at hq
  | cons a as => simp [deq] at hq; obtain ⟨rfl, rfl⟩ := hq; simp [deq, enq]

/-- An element added to an empty queue comes out first. -/
theorem deq_enq_empty (x : Nat) : deq (enq [] x) = some (x, []) := rfl

/-- Negative control: a stack puts new elements at the front. It fails the law on a concrete queue. -/
def push (q : List Nat) (x : Nat) : List Nat := x :: q

theorem stack_breaks_order : ¬ (deq (push [1] 2) = some (1, push [] 2)) := by decide

/-- Satisfiability: the law's hypothesis holds for a nonempty queue and the conclusion follows. -/
example : deq (enq [1, 2] 3) = some (1, enq [2] 3) := by decide
