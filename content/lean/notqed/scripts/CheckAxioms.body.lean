/-
Body of the axiom check; scripts/check-axioms prepends `import Lean` and `import <RootModule>`.
Every theorem whose name starts with one of the roots in $AUDIT_ROOTS (comma separated) may rest on the three axioms
of Lean's classical core and nothing else: no `axiom`, no `sorryAx`, no `Lean.ofReduceBool` (what `native_decide`
leaves behind).

One shared traversal collects the axioms reachable from all those theorems. If they are within the allowed three,
every theorem is. Only when they are not does it walk theorem by theorem to name the offenders.
-/
open Lean Elab Command

private def allowed : List Name := [`propext, `Classical.choice, `Quot.sound]

private def readRoots : IO (List Name) := do
  let s := (← IO.getEnv "AUDIT_ROOTS").getD ""
  return ((s.splitOn ",").filter (· ≠ "")).map String.toName

private def ourTheorems (env : Environment) (roots : List Name) : Array Name := Id.run do
  let mut out := #[]
  for i in [0:env.header.moduleNames.size] do
    if !roots.contains env.header.moduleNames[i]!.getRoot then continue
    for ci in env.header.moduleData[i]!.constants do
      if ci matches .thmInfo _ then out := out.push ci.name
  return out

/-- The constants a declaration mentions, in its type, its value and (for an inductive type) its constructors. -/
private def uses : ConstantInfo → Array Name
  | .axiomInfo v => v.type.getUsedConstants
  | .defnInfo v => v.type.getUsedConstants ++ v.value.getUsedConstants
  | .thmInfo v => v.type.getUsedConstants ++ v.value.getUsedConstants
  | .opaqueInfo v => v.type.getUsedConstants ++ v.value.getUsedConstants
  | .quotInfo v => v.type.getUsedConstants
  | .ctorInfo v => v.type.getUsedConstants
  | .recInfo v => v.type.getUsedConstants
  | .inductInfo v => v.type.getUsedConstants ++ v.ctors.toArray

/-- Visits `n` and everything it rests on once; the state is the visited set and the axioms found. -/
private partial def visit (env : Environment) (n : Name) : StateM (NameSet × Array Name) Unit := do
  if (← get).1.contains n then return
  modify fun (v, a) => (v.insert n, a)
  let some ci := env.find? n | return
  if ci matches .axiomInfo _ then modify fun (v, a) => (v, a.push n)
  for m in uses ci do visit env m

private def axiomsOf (env : Environment) (names : Array Name) : Array Name :=
  ((names.forM (visit env)).run ({}, #[])).2.2

run_cmd do
  let roots ← readRoots
  if roots.isEmpty then throwError "set AUDIT_ROOTS to the name roots of the theorems to audit"
  let env ← getEnv
  let thms := ourTheorems env roots
  if thms.isEmpty then throwError "no theorem found under {roots}: wrong roots?"
  let extra := (axiomsOf env thms).filter (!allowed.contains ·)
  if extra.isEmpty then
    logInfo s!"{thms.size} theorems rest on propext, Classical.choice and Quot.sound only"
  else
    let mut bad : Array String := #[]
    for n in thms do
      let e := (axiomsOf env #[n]).filter (!allowed.contains ·)
      if !e.isEmpty then bad := bad.push s!"{n}: {e}"
    throwError "axioms outside {allowed}: {extra}\n{"\n".intercalate bad.toList}"
