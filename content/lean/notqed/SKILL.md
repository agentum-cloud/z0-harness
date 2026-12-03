---
name: notqed
description: Audit Lean 4 proofs written or changed by an AI before trusting them. Use when a Lean theorem, model or law was just written, when someone says a property is "proved in Lean", or before pushing Lean code. It checks that a proof is valid, that it rests on the three classical axioms only, and, the part that matters most, that it says what its name claims (not vacuous, not a tautology, not true only because the model is too weak).
---

# Lean proof audit

A Lean proof that builds is valid. It is not necessarily meaningful. AI-written proofs fail in the second way far more
often than in the first: the theorem is true and proved, and says less than its name and docstring claim. A build does
not catch this. A kernel replay does not catch it. Only a reader who attacks the statement does.

Run the mechanical checks first, because they are cheap. Then do the review, because that is where the defects are.

## Skills and hand-off order

The skills in `skills/` take a rule from a sentence to an audited proof. Each is text only. The scripts NotQED ships are listed below. They are meant to run in this order, and the audit is never
run by the author of the proofs.

| Step | Skill | Who | Output |
|---|---|---|---|
| 0 | `skills/notqed-lean-setup` | assistant, with the user's yes | a working Lean and Mathlib project |
| 1 | `skills/notqed-formalize` | writer | model and theorem statements, the user's sentence verbatim above each |
| 2 | `skills/notqed-prove` | writer | proofs; the headers are not touched |
| 3 | `skills/notqed-checkpoint` | writer | the mechanical gate (section 1 below), no commit |
| 4 | this file, sections 2 and 3 | a fresh reader | verdict and plain-words report |
| 5 | fixes | writer | a too-weak statement goes back to step 1, never edited in step 2 |

Helpers: `skills/notqed-sorry-provenance` (was it proved, where does an axiom come from) and
`skills/notqed-mathlib-style` (conventions, reference only). A build with no `sorry` and the standard axioms shows a
proof is valid. It does not show the theorem is meaningful.

The scripts, all NotQED's own:

- `scripts/check-axioms`: fails if a theorem under a name root rests on an axiom other than the three classical ones.
- `scripts/check-kernel`: replays changed (or all) modules with `leanchecker`.
- `scripts/notqed-ledger`: read-only report over `ledger/findings.jsonl`; exit 1 on a malformed row.
- `ledger/test.sh`: checks that report against a fixture and rejects malformed rows.
- `benchmarks/check-corpus.sh`: compiles every seeded-defect case with `lean` and validates every `truth.json`.

## 1. Mechanical checks (seconds)

From the Lake project root:

```sh
lake build                                      # every proof compiles
grep -rnE '\bsorry\b|\badmit\b|native_decide' <SourceDir>   # nothing in proofs
scripts/check-axioms <RootModule> <NameRoot>    # every theorem rests on propext, Classical.choice, Quot.sound only
scripts/check-kernel origin/main <SourceDir>    # changed modules replayed by an independent checker (~7 s each)
```

- `check-axioms` walks the axioms reachable from all theorems under the name root in one shared traversal. It fails on
  an `axiom`, a `sorryAx` and the `Lean.ofReduceBool` that `native_decide` leaves behind, and names each offender.
- `check-kernel` runs `leanchecker`, which ships with the toolchain, so it needs nothing installed. Replaying a whole
  library with Mathlib takes minutes, so replay only the modules that changed and run `scripts/check-kernel all <dir>`
  nightly.
- These two checks guard against a wrong toolchain, tampering and stray axioms. They say nothing about meaning.
- They must not fail open: an unknown ref, a failing listing or an odd path stops them with a non-zero exit, and they
  print how many modules they checked. A green result that checked nothing is a defect (pattern 13).

If a check fails on an axiom and you need to know where it comes from, or whether a green build admitted a failed proof,
read `skills/notqed-sorry-provenance/SKILL.md`.

## 2. Review (the part that finds defects)

Give the review to a reader who did not write the proofs, with the files and the claim, never with your conclusion.
Read `references/audit-protocol.md` for the questions and `references/defect-patterns.md` for the shapes that recur.
Do not run builds in a checkout another agent is committing to: read by commit with `git show <sha>:<path>`.

For every theorem the reviewer answers, with `file:line`:

1. **Vacuity.** Show a concrete state or value that satisfies every hypothesis. If none exists, or the only one is the
   trivial one, the theorem is empty.
2. **Tautology.** Is the conclusion true by the definition of the thing it is about (a definition that already
   conjoins the property)? Then the theorem restates the definition.
3. **Negative control.** Is there a weakened variant that must fail, and does it fail for the stated reason and not a
   different trivial one? A control whose conclusion is also true for the correct case controls nothing.
4. **Claim against statement.** Read the name and the docstring. Does the statement deliver all of it? An actor, a
   result, an event, a time, a failure mode that the model does not contain is a claim the proof cannot support.
5. **What the world must guarantee.** List every hypothesis that is true only if the surrounding system makes it true
   (unique ids, atomic commit, one transaction). Each one is a task for the implementation and a test for its
   conformance. A proof with an unlisted assumption is a proof of a different system.

A verdict is `PASS | FIX | BLOCK`, findings ranked, each with a concrete counterexample or a fix. No praise and no
restatement of what the code does. (The ledger scripts keep their own internal `verdict` values `merge | do-not-merge`; they are
not the kit's verdict words.)

## 3. After the review

- Fix by the root, not by the symptom: when a theorem is too weak, strengthen the model (add the actor, the output,
  the id counter) instead of weakening the name.
- If a law cannot be stated honestly, rename it to what it proves. A true theorem with a modest name beats an
  impressive name over a weak statement.
- Record the assumptions the proof makes about the real system where the implementer will read them.
- Re-run section 1, then ask the same reviewer to check the fixes by commit.

## Limits

- This audits proofs, not programs. A proved model does not prove the code that implements it. Generate test cases from
  the model and make the code reproduce each one.
- Nothing here proves Lean itself consistent. The independent checkers reduce the trust placed in one implementation
  of the kernel, they do not remove it.
