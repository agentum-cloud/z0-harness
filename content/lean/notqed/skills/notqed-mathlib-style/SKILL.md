---
name: notqed-mathlib-style
description: Reference for Mathlib naming and style conventions, and the PR title and workflow conventions of mathlib4. Use when writing Lean that should read like Mathlib, or when a file is meant to go upstream. Style never overrides meaning; it is not part of the audit.
---

# Mathlib conventions (reference)

Official sources, which win over this page:
https://leanprover-community.github.io/contribute/style.html ,
https://leanprover-community.github.io/contribute/naming.html ,
https://leanprover-community.github.io/contribute/doc.html .

Style changes must not change what a theorem says. Do not reformat or rename a statement the user wrote without
asking; the sentence above it and the audit refer to it.

## Naming

- `snake_case` for theorems and lemmas (anything returning `Prop`); `UpperCamelCase` for types, structures, classes and
  inductives; `lowerCamelCase` for functions and definitions that return data.
- When a type or structure name appears inside a `snake_case` theorem name, it is written in `lowerCamelCase`:
  `IsCompact` gives `isCompact_iff_...`. Acronym cases are in the naming page.
- A `Prop`-valued class that is a noun takes `Is`: `IsProbabilityMeasure`. An adjective does not: `Normal`.
- `le`/`lt` for the first occurrence of `≤`/`<`; `ge`/`gt` when the arguments are swapped.
- Files are `UpperCamelCase.lean`.

## Layout

- Lines of at most 100 characters. Do not wrap at 80 when the line fits in 100.
- `by` ends the previous line, never alone on a line. Focus subgoals with `·`. Prefer newlines to `;`.
- Prefer a term proof to `by exact t` for simple cases.
- Ordinary lambdas are `fun x ↦ ...`; keep `=>` for `match` and `do` branches.
- `show P by tac` for a tactic proof, `show P from term` for a term proof; never `show P from by tac`.
- Implicit `{x}` when it can be inferred from other arguments; explicit `(x)` for the main data, hypotheses and
  arguments used in the body.
- Every new file starts with a module docstring (`/-! # Title ... -/`) naming the main results.

## Mathlib review points

- A new definition comes with its API lemmas and attributes (`@[simp]`, `@[ext]`). Watch for instance diamonds.
- Prefer bundled morphisms with `FunLike`, and `SetLike` for subobjects.
- Leave a terminal `simp` unsqueezed unless a performance problem is measured.
- Normal forms: `s.Nonempty`; `hne : x ≠ ⊥` as a hypothesis, `hlt : ⊥ < x` as a conclusion.
- Needing `erw`, or `rfl` after `simp` or `rw`, usually means a lemma is missing from the API.
- Consider splitting files over about 1000 lines.
- Docstrings do not narrate development history.

## Contributing to mathlib4

- A PR title is `<type>(<scope>): <subject>`. Types: `feat`, `fix`, `doc`, `style`, `refactor`, `test`, `chore`, `perf`,
  `ci`. The scope is the module path without the `Mathlib/` prefix (`Data/Nat/Basic`). The subject is imperative, with
  no capital and no final period.
- PRs come from a fork. Run `lake exe mk_all` after adding or removing a file, so the root import file is current.
- Before building Mathlib, fetch the cache: `lake exe cache get`.

## Provenance

Derived from `references/mathlib-style.md` of cameronfreer/lean4-skills (MIT) and the `mathlib-review`, `mathlib-pr`
and `mathlib-build` skills of leanprover/skills (Apache-2.0). Modified by NotQED: condensed, reorganised and reworded;
examples and plugin-specific text removed. See `../../NOTICE`.
