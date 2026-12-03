---
name: notqed-checkpoint
description: Run the read-only gate on Lean 4 work before it is committed or pushed. Builds, counts sorries, checks axioms for the whole project and replays changed modules in an independent checker. Use after proving and before the audit. It never commits, stages or pushes.
---

# Checkpoint: the mechanical gate

A checkpoint here is a check, not a save point. It changes nothing in the repository. Committing and pushing are the
user's decision, taken after the audit in `../../SKILL.md`.

Paths below: `<notqed>` is the directory this repository was copied to (from this folder, `../../`).

## Steps

From the Lake project root:

1. **Touched files compile one by one.** `lake env lean path/to/File.lean` for each `.lean` file changed in this
   session. Stop at the first failure and report it.
2. **Whole project builds.** `lake build`. It must exit 0 and print no `error:`.
3. **Sorries.** `grep -rnE '\bsorry\b|\badmit\b' <SourceDir>` and report the count and places. Allowed only where the
   user agreed (`sketch` rigor).
4. **Axioms, whole project.** `<notqed>/scripts/check-axioms <RootModule> <NameRoot>`. Every theorem under the name
   root must rest on `propext`, `Classical.choice`, `Quot.sound` only. It names each offender and prints how many
   theorems it checked. Zero checked is a failure, not a pass.
5. **Independent replay of changed modules.** `<notqed>/scripts/check-kernel origin/main <SourceDir>`. It stops on an
   unknown ref instead of skipping.
6. **Where an axiom comes from**, if step 4 fails: `../notqed-sorry-provenance/SKILL.md`.

## Report

| Check | Result |
|---|---|
| Touched files compile | N files, ok / first error |
| `lake build` | ok / error |
| Sorries | N, listed |
| Axioms | N theorems checked, ok / offenders |
| Kernel replay | N modules, ok / failures |

End with: "Valid, not yet audited." A green gate says the proofs are valid and rest on the standard axioms. It does not
say the theorems mean what their names claim. Give the changed files and the user's sentences to an independent
reader as described in `../../references/audit-protocol.md`.

## What this step does not do

- No `git add`, `commit`, `amend`, `reset`, `checkout`, `stash` or `push`. Leave the working tree as found.
- No file is rewritten. (The upstream checkpoint appends `#print axioms` lines to the sources and restores them
  afterwards; `check-axioms` reads the compiled environment instead.)
- No network access beyond what `lake` itself does for a missing dependency; tell the user before running
  `lake exe cache get` or `lake update`.

## Provenance

Derived from the `checkpoint` command of cameronfreer/lean4-skills (MIT). Modified by NotQED: the commit step and the
in-place axiom scan removed, `check-axioms` and `check-kernel` added. See `../../NOTICE`.
