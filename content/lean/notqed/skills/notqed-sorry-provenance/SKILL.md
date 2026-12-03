---
name: notqed-sorry-provenance
description: Find out whether a Lean 4 proof was really proved, and where an unexpected axiom comes from. Use when check-axioms names an offender, when a build is green but a theorem looks too easy, when someone reports a pass rate for AI-generated proofs, or when asked why a theorem depends on Classical.choice or sorryAx. Uses only what ships with Lean; an external tool is optional.
---

# Was it proved, and what does it rest on?

A green `lake build` does not mean a theorem was proved. Lean admits a declaration that failed to elaborate by
inserting a synthetic `sorry`, and an axiom report cannot tell that from a `sorry` somebody typed.

## The three outcomes of a failed proof

| Case | In the environment? | `#print axioms` shows | How to tell |
|---|---|---|---|
| 1. A `sorry` typed in the source | yes | `sorryAx` | grep the source; the build warns "declaration uses `sorry`" |
| 2. A proof that failed to elaborate and was admitted anyway | yes | `sorryAx`, same as case 1 | no typed `sorry` in the source, and the build log has an `error:` |
| 3. A failure after which the declaration never entered the environment | no | nothing: there is nothing to report on | the name is unknown to Lean |

Case 3 has fooled a benchmark: in Lean issue 8212 `apply?` made a synthetic `sorry` without logging an error, so a
build exited 0 although the theorem was never added. The rule is to check that the declaration you claim is in the
environment.

## Checks with Lean alone

In a scratch file that imports the module (do not edit the project's files):

```lean
#check @MyLib.headline_theorem        -- "unknown constant" means case 3
#print axioms MyLib.headline_theorem  -- the axioms it rests on
```

Run one such pair per headline theorem. Then:

1. Read the whole build log, not the exit code alone. Any `error:` line means a declaration may be missing or admitted.
2. If `sorryAx` appears and the source has no typed `sorry` for it, either the failed proof was admitted (case 2) or the
   `sorry` is inherited from a dependency. Check the dependency's own axioms the same way.
3. `Lean.ofReduceBool` or `Lean.ofReduceNat` means `native_decide`: the result was obtained by compiling and running
   code, so the compiler is trusted instead of the kernel. That is a different claim from "the kernel checked it".
4. Any axiom beyond `propext`, `Classical.choice`, `Quot.sound` is a custom axiom. A hard theorem assumed as an
   `axiom` and then applied compiles perfectly.
5. `<notqed>/scripts/check-axioms` does steps 3 and 4 for every theorem under a name root and names each offender.

## Where an axiom comes from

`check-axioms` prints lines like `MyLib.from_bad: #[MyLib.bad]`. To find the route, run `#print axioms` on the lemmas
the offender uses (`#print MyLib.from_bad` shows the term), and descend until the axiom first appears. Mark each step
as a statement dependency (the theorem's type mentions it) or a proof dependency (only its proof uses it). A proof
step can often be rerouted by changing a tactic. A statement step cannot be touched without changing what the theorem
says.

Optional, external: the `gonzalgo` tool (Apache-2.0, https://github.com/vince-gonzalez/gonzalgo) computes that path
over a whole project, with each hop labelled statement or proof. It is a Python package that runs Lean extractor files
in your project. Installing it is the user's choice; if they do, they pin a version and read what it installs first.
NotQED does not depend on it.

## Reporting a pass rate honestly

State the corpus size, how many entered the environment, how many carry `sorryAx` and why, the denominator used, and
the Lean and Mathlib versions. Count "submitted", "entered the environment" and "carries `sorryAx`" separately: they
are different populations, and mixing them overstates a rate. One measured corpus of 10,000 generated proofs had 1
unparsable, 270 that never entered the environment and 560 admitted with `sorryAx` (Gonzalez, 2026).

## What not to conclude

- A proof that depends on `Classical.choice` is not wrong. Nearly all of Mathlib does, and for theorems about the reals
  the statement already requires it. Report whether the statement or the proof introduced it.
- A model is not dishonest because its output carries `sorryAx`; Lean admitted the declaration.
- Do not claim a theorem is constructively provable. This reports what a proof rests on.
- None of this says the theorem means what its name claims. That is the audit in `../../SKILL.md`.

## Provenance

Derived from the `lean-generated-proof-audit` and `lean-axiom-provenance` skills of vince-gonzalez/gonzalgo
(Apache-2.0). Modified by NotQED: condensed to what needs no installed tool, procedures rewritten with Lean's own
`#check` and `#print axioms`, and the gonzalgo commands reduced to an optional pointer. See `../../NOTICE`.
