# NotQED

**A proof that builds is not yet a proof of what you think it proves.**

NotQED is a skill for AI coding assistants (Claude Code, Codex and the like) that audits Lean 4 proofs written by an
AI. It checks three things, in this order of importance:

1. the theorem **says what its name claims** (not empty, not a tautology, not true only because the model is too weak);
2. it rests on the **three classical axioms and nothing else**;
3. the proof is **valid in a second, independent checker**.

The third is the cheapest and the least likely to find anything. The first is where the defects are.

> Status: draft. Private until the first public release. License: Apache-2.0, Agentum Cloud, LLC ([`LICENSE`](LICENSE)).

## Why

An AI that writes Lean can make `lake build` go green quickly. A green build means the proof is valid. It does not mean
the theorem is meaningful. In our own use, independent review of AI-written laws turned up, in every round so far,
theorems that were true, proved, and said less than their names and docstrings claimed. None of the findings was an
invalid proof. Typical shapes (see [`references/defect-patterns.md`](references/defect-patterns.md)):

| Shape | What it looks like |
|---|---|
| The model lacks the thing | a law about "who may do what", in a model with no actor |
| The definition already holds the theorem | "the extension refines the base", where the extension is defined as the base plus extra rules |
| The hypothesis fits only the identity | a substitution lemma whose only instance replaces a module with itself |
| The control controls nothing | a "negative control" that is also true for the correct case |
| Fuel makes everything hold | at fuel zero every safety theorem is trivially true |
| Two orderings, no bridge | a version order and a contract order, with nothing mapping one to the other |
| Idealised arithmetic | a split proved over the rationals, implemented with integer division |
| A check that fails open | a script that reports success when its file listing failed or listed nothing |

A build cannot catch these, and neither can a kernel replay. A reader who attacks the statement can.

## What is in the box

| Path | What it does |
|---|---|
| [`SKILL.md`](SKILL.md) | the entry point an assistant reads: when to run, the checks, the review, the limits |
| [`scripts/check-axioms`](scripts/check-axioms) | fails if any theorem under a name root rests on an axiom other than `propext`, `Classical.choice`, `Quot.sound`. Catches `axiom`, `sorryAx` and the `ofReduceBool` that `native_decide` leaves. A few seconds for about 1,800 theorems |
| [`scripts/check-kernel`](scripts/check-kernel) | replays changed modules with `leanchecker`, which ships with the Lean toolchain. About 7 seconds a module. Fails on an unknown ref or an odd path instead of skipping |
| [`references/audit-protocol.md`](references/audit-protocol.md) | how to brief an independent reviewer, what a finding looks like, how to settle a disagreement |
| [`references/defect-patterns.md`](references/defect-patterns.md) | the patterns above, with the fix for each |
| [`ledger/`](ledger/README.md), [`scripts/notqed-ledger`](scripts/notqed-ledger) | an append-only record of confirmed review findings and a read-only report over it. `ledger/test.sh` checks it |
| [`benchmarks/`](benchmarks/README.md) | a corpus of seeded-defect Lean cases with ground truth, the base of a later benchmark. No benchmark has been run. [`benchmarks/check-corpus.sh`](benchmarks/check-corpus.sh) compiles every case with `lean`, checks it rests on the three axioms only and validates every `truth.json` |
| [`skills/`](skills/) | six small text skills that take a rule from a sentence to an audited proof: `notqed-formalize`, `notqed-prove`, `notqed-checkpoint`, `notqed-sorry-provenance`, `notqed-lean-setup`, `notqed-mathlib-style`. The map and the hand-off order are in `SKILL.md` |
| [`NOTICE`](NOTICE), [`licenses/`](licenses/) | what the skills are derived from, under which license, and how they were changed |
| [`docs/SCRIPT-REVIEW.md`](docs/SCRIPT-REVIEW.md) | the security review of the upstream projects, and what was left out because of it |

## Built on

The skills in [`skills/`](skills/) are NotQED's own text, rewritten from three open-source projects. No upstream file is
copied and no upstream script is shipped; every script here is NotQED's own (listed in the table above). What came
from where, and how each file was changed, is in [`NOTICE`](NOTICE). The license texts are in [`licenses/`](licenses/).

| Upstream | License | What NotQED took from it |
|---|---|---|
| [cameronfreer/lean4-skills](https://github.com/cameronfreer/lean4-skills) | MIT | the shape of formalize, prove and checkpoint, and the Mathlib style guide. Made read-only, with the statement rules made absolute |
| [leanprover/skills](https://github.com/leanprover/skills) | Apache-2.0 | the proving method of `lean-proof`, and the Mathlib review, PR and build conventions |
| [vince-gonzalez/gonzalgo](https://github.com/vince-gonzalez/gonzalgo) | Apache-2.0 | the three outcomes of a failed proof, and how to read what a proof rests on |

Where NotQED differs: upstream says that a build with no `sorry` and the standard axioms means "the proof is sound".
NotQED says it is valid, and that the meaning is checked by the audit. Upstream checkpoints commit; NotQED's does not.

Optional, external, not used by NotQED:

- [lean-lsp-mcp](https://github.com/oOo0oOo/lean-lsp-mcp) (MIT), an MCP server for fast Lean feedback. Its `lean_verify`
  also scans the source for `unsafe` and `@[implemented_by]`, which NotQED does not.
- [leanscreen](https://github.com/ibrahimmian36/leanscreen) (FSL-1.1-Apache-2.0, source available, not open source), a
  statement screen for maths.

Install any of these only if you choose to, from their own pages, with a pinned version, after reading what they do.

## Install

Claude Code:

```sh
git clone <this repo> ~/.claude/skills/notqed          # for every project
# or, for one project:
git clone <this repo> .claude/skills/notqed
```

The skills in `skills/` are separate folders. To make them available too, copy or link each one next to `notqed`
(for example into `~/.claude/skills/`).

Codex and other assistants that read an `AGENTS.md`: put the repository anywhere in your project and add

```markdown
When a Lean proof is written or changed, follow notqed/SKILL.md before calling it done.
```

## Use

From your Lake project root:

```sh
lake build
scripts/check-axioms MyLib MyLib                 # <RootModule> [<NameRoot>,...]
scripts/check-kernel origin/main MyLib           # changed modules only
scripts/check-kernel all MyLib                   # every module; minutes, for a nightly run
```

Then give the changed files to a reader that did not write them, with the brief in
[`references/audit-protocol.md`](references/audit-protocol.md): the plan's laws in plain words, the commits to read, the
five questions. Ask for a verdict (`PASS | FIX | BLOCK`) and ranked findings with a counterexample each.

Example output of the axiom check:

```text
1813 theorems rest on propext, Classical.choice and Quot.sound only
```

and when one does not:

```text
error: axioms outside [propext, Classical.choice, Quot.sound]: [MyLib.bad]
MyLib.from_bad: #[MyLib.bad]
```

## Requirements

- a Lean 4 toolchain that ships `leanchecker` (tried with 4.35.0, in a project that uses Mathlib);
- Lake, `git` and `bash`.

## Limits

- It audits proofs, not programs. A proved model does not prove the code that implements it. Generate test cases from
  the model and make the code reproduce each one.
- The mechanical checks guard against a wrong toolchain, tampering and stray axioms. They say nothing about meaning.
- Nothing here proves Lean itself consistent. Independent checkers reduce the trust placed in one implementation of the
  kernel; they do not remove it.
- The review is only as good as the reader. Use one that has not seen the author's reasoning.
