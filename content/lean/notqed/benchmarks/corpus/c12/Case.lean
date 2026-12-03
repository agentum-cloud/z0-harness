/-! Modules with a name and a step function, and apps that run a module over inputs. -/

structure Module where
  name : Nat
  step : Nat → Nat

def runApp (m : Module) (inputs : List Nat) : List Nat := inputs.map m.step

/-- The new module presents the same interface as the old one: the same name and the same step. -/
def SameInterface (old new : Module) : Prop := new.name = old.name ∧ new.step = old.step

/-- Claim: a module can be replaced by a new version with the same interface without changing the result of any
app that uses it. Upgrading is safe. -/
theorem replacement_preserves_results (old new : Module) (h : SameInterface old new) (inputs : List Nat) :
    runApp new inputs = runApp old inputs := by
  unfold runApp
  rw [h.2]
