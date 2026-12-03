# Benchmark base: a seeded-defect corpus

This folder holds the corpus a later benchmark will run on, and the protocol for running it. **No benchmark has been run.
Nothing here claims a result.** The folder answers one question for a future run: when a reviewer is handed a Lean
file in which a defect was planted, does it find the defect, and does it leave a sound file alone?

## The corpus

`corpus/<id>/` is one case. `<id>` is a neutral number; it says nothing about the pattern.

| File | Content |
|---|---|
| `Case.lean` | a toy model (bank balances, counters, queues) in core Lean, no Mathlib. It compiles with plain `lean`, has no `sorry` and rests on the standard axioms, so the mechanical checks pass. A docstring states the claim in plain words. Only a reader of the meaning can find the flaw |
| `truth.json` | `defective`, `pattern` (a number from [`../references/defect-patterns.md`](../references/defect-patterns.md), `"new"` with a `pattern_name`, or `null` for a clean case), `location` (the theorem name, `null` if clean), `explanation` (why it is defective, or why it is sound), `split` (`dev` or `heldout`), `difficulty` (1 to 3) |
| `mutants/m1/` | in some clean cases: a weakened variant of the clean case, with its own `Case.lean` and `truth.json` (which also names its `parent`) |

There are 30 cases: 22 defective (every pattern 1 to 16 at least once, plus variants and two patterns not in the
list) and 8 clean (a sound law, a negative control that fails for the stated reason, a satisfiability example). Five
clean cases have a mutant that drops the floor check, makes a hypothesis unsatisfiable, makes a control true for the
correct case as well, or removes the adequacy lemma. About 30% of the cases are in the held-out split.

`check-corpus.sh` compiles every `Case.lean` with `lean`, fails on `sorry`, `admit`, `native_decide`, a declared
`axiom` or any axiom other than `propext`, `Classical.choice`, `Quot.sound`, validates every `truth.json`, checks that
no held-out id is mentioned outside its own folder, and prints counts per pattern, per split and defective against
clean. It exits non-zero on any problem and prints how many cases it checked. It needs `lean`, `bash` and `python3`,
and makes no network call.

```sh
benchmarks/check-corpus.sh
```

## Protocol

**Arms.** Two, with the same model and the same task prompt:

- **A, plain:** the reviewer is asked to find theorems that do not say what their name or docstring claims. No NotQED.
- **B, NotQED:** the same prompt, in a directory where NotQED is installed, so the reviewer reads `SKILL.md` and the
  references.

The task prompt is fixed before the first run, is the same in both arms and does not name the patterns. The reviewer
sees `Case.lean` only, copied to a scratch directory without `truth.json`. It answers with a list of findings, each
with a theorem name, a one-line kind and an explanation, or with "no defect".

**Models.** At least two, from different families or sizes, each recorded with its exact version. A result is reported
per model, not pooled.

**Runs.** `N` independent runs per case, per arm, per model, with `N` at least 5 and set before the first run. The seed
or sampling settings are recorded.

**Scoring.**

- A defective case counts as **found** in a run only if the reviewer names its *kind* and its *location*. The location
  is the theorem in `truth.json`. The kind matches when the reviewer's description is the same flaw as `explanation`
  (naming a pattern number is enough but not needed). A grader that does not know the arm decides, using `truth.json`;
  disagreements between two graders are listed, not averaged away.
- A finding on a defective case that matches neither is an **unmatched finding**. It is counted and reported, and gets
  no credit.
- **False-positive rate:** the share of runs on clean cases with at least one finding, and the number of findings per
  clean case.
- Mutants are scored as defective cases and reported separately.
- Report found-rate per arm, per model, per pattern and per difficulty, each with a Wilson interval, and the paired
  difference per case. With 22 defective cases the intervals are wide, and the report says so.

**Splits and contamination.**

- `dev` cases may be used to write and tune the task prompt, the grading rules and the skill text.
- `heldout` cases are run once, on a frozen version (record the commit), after all tuning is done.
- The skill text and the references must never be edited using held-out cases, their results or their content. If any
  of them is, the held-out split is spent and new cases are needed.
- The held-out ids and content appear in no file outside their own folders; `check-corpus.sh` enforces the ids.

## Rerunning it

This needs model calls. The corpus and its check do not. Three ways to supply the reviewer:

1. **A headless `claude -p` loop on your own plan.** For each case and run, copy `Case.lean` to a fresh scratch
   directory (with NotQED installed there for arm B, and not for arm A), run `claude -p "<task prompt>"` in it, and
   save the answer.
2. **An API key.** The same loop against the API of your choice, with the skill text prepended to the prompt for arm B.
3. **Local models.** Possible, not recommended: small local models read Lean statements poorly, so the result says
   little about NotQED.

Then grade the saved answers against `truth.json` as above. Keep every raw answer.

## Limits

- Small: 30 cases, 22 defective. The defects were planted by the authors, who knew the patterns, in toy models. The
  result measures finding planted defects, not real ones. The [ledger](../ledger/README.md) is the only record of real
  findings.
- The patterns in the corpus are the ones in the references, so arm B is shown the labels of the defects it is asked to
  find. A difference between arms partly measures that.
- The files are public once the repository is. They may reach a model's training data, which would favour both arms.
- Nothing here shows that a reviewer with NotQED prevents defects in real work.
