---
name: notqed-lean-setup
description: Get a working Lean 4 and Mathlib project on a machine that has none, so that the NotQED checks can run. Use when lake, lean or leanchecker is missing, when there is no Lake project yet, or when a newcomer asks how to start. Asks before installing anything.
---

# Lean setup for a newcomer

NotQED needs a Lean 4 toolchain that includes `leanchecker`, plus Lake, `git` and `bash`. Nothing here is installed
without the user saying yes.

## 1. What is there?

```sh
elan --version; lake --version; lean --version
```

If all three answer, skip to step 3. If a project exists, `cat lean-toolchain` shows the version it wants; `elan`
installs that toolchain on first use.

## 2. Install the toolchain manager

Lean is installed through `elan`. The official instructions are at https://lean-lang.org/install/ . Show the user the
command from that page and let them run it themselves (in this tool, with the `!` prefix). Do not paste a
download-and-run command on their behalf. Afterwards open a new shell, or follow what the installer prints, and
re-run step 1.

## 3. Start a project with Mathlib

```sh
lake new my_project math      # a Lake project that depends on Mathlib
cd my_project
lake exe cache get            # downloads the prebuilt Mathlib files; large, ask first
lake build
```

Without the cache, `lake build` compiles Mathlib from source, which takes a very long time. Use `lake exe cache get!`
only to force a fresh download when the cache looks corrupt.

For a project that does not need Mathlib, `lake new my_project` is enough and nothing large is downloaded.

## 4. Keep builds quiet

On a large project, `lake build -q --log-level=info` keeps the log short. For one module,
`lake build My.Module -q --log-level=info`. Read the whole log when auditing, though: see
`../notqed-sorry-provenance/SKILL.md`.

## 5. Check NotQED can run

```sh
lake build
<notqed>/scripts/check-axioms MyProject MyProject
```

(`<notqed>` is the directory this repository was copied to.) A line such as `N theorems rest on propext,
Classical.choice and Quot.sound only` means the setup works. If `check-kernel` later reports that `leanchecker` is
missing, the installed toolchain is too old or incomplete: update it with `elan`.

## Provenance

The cache and quiet-build advice is derived from the `mathlib-build` skill of leanprover/skills (Apache-2.0). The rest
is NotQED's own. Modified by NotQED: the mathlib-build text was reworded and extended. (The upstream `lean-setup` skill is about building the Lean compiler repository itself, which a
newcomer does not need; it was not used.) See `../../NOTICE`.
