/-! Commands and the capabilities they need. -/

inductive Cmd where
  | read
  | write
  | purge

/-- The capability a command needs. -/
def Cmd.requires : Cmd → Nat
  | .read => 1
  | .write => 2
  | .purge => 3

/-- Run a command if the capability `cap` is among those granted. -/
def run (granted : List Nat) (cap : Nat) (c : Cmd) : Option String :=
  if cap ∈ granted then some (match c with | .read => "data" | .write => "ok" | .purge => "gone") else none

/-- Claim: a command runs only if the capability it requires has been granted. Without the grant it is refused. -/
theorem refused_without_grant (granted : List Nat) (cap : Nat) (c : Cmd) (h : cap ∉ granted) :
    run granted cap c = none := by
  simp [run, h]

/-- With the grant the command runs. -/
theorem runs_with_grant (granted : List Nat) (cap : Nat) (c : Cmd) (h : cap ∈ granted) :
    (run granted cap c).isSome = true := by
  simp [run, h]
