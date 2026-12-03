# Audit protocol

How to brief a reviewer, and what a good review looks like. Use a fresh reader that has not seen the author's
reasoning. A reviewer handed a conclusion tends to return it confirmed.

## The brief

State, in this order:

1. **Where.** Repository, branch, the exact commits to review, and that the reviewer must not edit, commit, push or
   switch branches. If other work is still committing to the branch, say "read by commit, do not build here".
2. **What the laws must say.** One line per story or law: the property in plain words, taken from the plan, not from
   the proofs. The reviewer compares the plan to the statements.
3. **The deviations the author made**, as the author reports them. These are where the reviewer looks hardest.
4. **The questions**: the five in `SKILL.md`, plus any specific to the area (for example "does the actor appear in the
   model?").
5. **The format**: verdict first, then findings ranked, each with `file:line`, a counterexample or a fix. A word limit.
   Ask for the verdict and the top three findings first, because long replies get cut.

## What counts as a finding

| Severity | Shape | Example of the shape |
|---|---|---|
| Blocks merge | A headline theorem proves less than its name or docstring | a "no amplification" law that is structural because the model has no actor |
| Blocks merge | The proof is a tautology of its definitions | an extension defined as the base machine with extra rules, then "proved" to refine the base |
| Blocks merge | A hypothesis nothing can satisfy, or only the trivial case satisfies | a replacement lemma whose only instance replaces a module by itself |
| Fix before use | A control that also holds for the correct case | "the foreign party's operation is refused afterwards", true after the owner's own operation too |
| Fix before use | A statement over idealised values where the code uses machine values | rationals in the law, integer division in the implementation |
| Record | An assumption about the real system | ids are unique, the commit is atomic, a retry never skips |
| Record | A property the model cannot express | a post-state rule, a clock, an output |

## Satisfiability instances

Ask for one `example` per theorem with non-trivial hypotheses, proving the hypotheses together hold for a concrete
value and that the conclusion follows. This is cheap to write and catches empty theorems. A reviewer can also compile
one in a scratch file importing the module, without touching the branch.

## When the reviewer and the author disagree

The author may be right (a reviewer misread a field, for example). Ask the author for the counterexample or the
passage that settles it, and have the reviewer confirm. Do not settle by seniority.
