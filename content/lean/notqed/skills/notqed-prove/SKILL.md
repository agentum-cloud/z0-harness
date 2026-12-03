---
name: notqed-prove
description: Fill the sorries of a Lean 4 theorem one step at a time without ever changing its statement. Use after the statement is fixed (see notqed-formalize) and the user wants the proof. A passing build here means the proof is valid, not that it says what its name claims; the audit decides that.
---

# Prove: fill the sorries, never touch the header

## The one rule

The declaration header is the contract: everything from `theorem` or `lemma` through `:=`, including hypotheses,
the conclusion and the docstring that holds the user's sentence. This step does not edit any of it.

If the proof cannot be finished because the statement is false, too strong or does not say what was meant, stop,
report why with the failing goal, and send the user back to `../notqed-formalize/SKILL.md`. Do not weaken a
hypothesis, add one, or change the conclusion to make the proof go through. That would prove a different theorem under
the old name.

Also forbidden to make a proof pass: a new `axiom`, `native_decide`, `unsafe`, `@[implemented_by]`, `set_option`
changes that hide errors, and `sorry` left in the final result. If one seems unavoidable, ask the user and say what it
costs.

## Method

1. **Search before you prove.** Many facts exist already. Look in the project and in Mathlib before writing tactics.
2. **One step at a time.** Write one tactic, check the diagnostics, repeat. End an active proof with `done` to see the
   unsolved goals. Stop writing tactics after any error.
3. **Fix errors in this order**: syntax, then types, then unsolved goals and tactic failures, then linter warnings.
   An "unsolved goals" error appears on the `by` or `=>` line, not where you add tactics: if line 59 says unsolved
   goals and line 65 has a tactic error, fix line 65 first.
4. **Hardest case first.** Do not fill helper lemmas first: `sorry` counts as an axiom, so dependent theorems still
   work. In a proof with cases, `sorry` the easy ones and work on the hardest. Moving a `sorry` earlier into simpler
   lemmas is fine.
5. **Generalize first, instantiate last** when `rw` fails with "motive is not type correct": prove the statement for an
   arbitrary parameter, then instantiate it (`suffices ∀ s, P s by ...`, then `convert`).
6. **Clean up at once**: merge `rw [a]; rw [b]` into `rw [a, b]`, try whether `simp` covers more, remove steps one by
   one to find the minimal proof.
7. **Stuck** means the same failure three times, the same build error twice, or an empty search twice. Stop, write
   what you tried (searches, candidate tactics, the goal), and ask. Do not loop.

## If the goal is false

Say so, with a counterexample if you have one. Offer a sibling `T_counterexample` and a weaker `T_salvaged`, as
suggestions the user approves. Do not prove the negation unless asked.

## Done means

- the file builds, and no `sorry` remains in the agreed scope;
- the header is byte-for-byte the one you were given (check with `git diff` on the header lines);
- you say "valid, not yet audited". A build with no `sorry` and standard axioms shows the proof is valid. It does
  not show the theorem says what its name and docstring claim: that is what the audit in `../../SKILL.md` checks.

Then run `../notqed-checkpoint/SKILL.md`. No commits and no pushes from this step.

## Provenance

Derived from the `lean-proof` skill of leanprover/skills (Apache-2.0) and the `prove` command and header rules of
cameronfreer/lean4-skills (MIT). Modified by NotQED: combined and shortened, commit and run-store machinery removed,
the statement rule made absolute, and the claim that a build with standard axioms is "sound" replaced by "valid, not
yet audited". See `../../NOTICE`.
