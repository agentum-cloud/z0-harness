# content/lean

`notqed/` is the whole notqed kit (a skill that audits Lean 4 proofs written by an AI), imported from its own repository, under its own Apache-2.0 LICENSE.
The installer does not offer it yet: it comes with the Lean module in v0.3 (the installer skips this folder today).
Tests: `notqed/ledger/test.sh` always; `notqed/benchmarks/check-corpus.sh` needs `lean` on PATH (about 40 s). `bin/check` runs both (the corpus only if `lean` exists) and `tools/check-notqed` guards the license files.
