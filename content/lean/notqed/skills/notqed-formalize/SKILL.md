---
name: notqed-formalize
description: Turn a rule stated in one plain sentence into a Lean 4 model and theorem statement, keeping the sentence verbatim above the theorem so it can be audited later. Use when the user gives a rule to prove in Lean, before any proving starts. Writes statements and models, not proofs.
---

# Formalize: from a sentence to a Lean statement

This step owns the theorem header. The proof step never edits it. A statement that is too weak is the most common
defect in AI-written proofs (see `../../references/defect-patterns.md`), so most of the care goes here.

## 1. Take one sentence per rule

Ask the user for the rule in one sentence ("An order can never be approved above the approver's limit."). If it
hides an actor, a result, an event, a time or a failure mode, ask which one it means. Do not guess.

## 2. Keep the sentence verbatim

Put the user's sentence, unchanged, in the docstring directly above each theorem that claims to prove it:

```lean
/-- Rule: "An order can never be approved above the approver's limit." -/
theorem approve_within_limit ... := by
  sorry
```

The audit compares this sentence with the statement. A paraphrase gives it nothing to compare. If the statement covers
only part of the sentence, add a second line saying which part is not covered. Never shorten the claim to fit the
proof.

## 3. Model first

Give every noun in the sentence a place in the model: the actor ("approver"), the quantity ("limit"), the result, the
event. A law about who may do what needs a model with a who. If you cannot name where the model holds a noun, add it
or tell the user the statement will not cover it.

## 4. Draft with `sorry`, then check it elaborates

Write the model and the theorem with `sorry` as the proof. Check that the file elaborates (`lake env lean File.lean`
from the project root; the only warning should be the `sorry`).

## 5. Show the statement is satisfiable and can fail

- Write an `example` (or `#eval`) that builds a concrete state meeting every hypothesis. If you cannot, the theorem is
  empty.
- Write the weakened or violating case that must be refused, and say what makes it fail. A control that is also true
  for the correct case controls nothing.

## 6. Rigor

| Level | `sorry` | Custom `axiom` | Use |
|---|---|---|---|
| `checked` (default) | not allowed at the end | not allowed | the normal case |
| `axiomatic` | not allowed | only as a listed assumption | a result that rests on something unproved on purpose |
| `sketch` | allowed | allowed | exploration. Print `NOT VERIFIED` over it and never call it done |

Assumptions go in as explicit theorem parameters or in a `namespace Assumptions`, each with a one-line reason and
who introduced it (user or assistant). Never add a global `axiom` quietly. Keep a ledger of the assumptions in the
reply.

## 7. When the statement turns out wrong

Do not edit it in secret. Offer, in this order: redraft with the user; a weaker sibling theorem named `<name>_salvaged`
next to the original; stop and leave the `sorry`. Wait for the user's choice.

## Limits

- Writes only the files the user asked for. Does not overwrite an existing file without being told to. No commits, no
  pushes.
- Existing docstrings are API: never rewrite one on a declaration that already exists.
- When the statement is ready, go to `../notqed-prove/SKILL.md`; after the proof, `../notqed-checkpoint/SKILL.md`,
  then the audit in `../../SKILL.md`.

## Provenance

Derived from the `formalize` command and the `lean4` skill of cameronfreer/lean4-skills (MIT). Modified by NotQED:
rewritten for NotQED, with the verbatim-sentence convention, the satisfiability and negative-control steps added, and
the plugin machinery removed. See `../../NOTICE`.
