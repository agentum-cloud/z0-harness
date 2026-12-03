# Review of the upstream projects, and what NotQED took

Date: 2026-11-12. Nothing from the upstream projects was run, installed or imported. They were shallow-cloned as data
(`git -c core.hooksPath=/dev/null -c protocol.file.allow=never clone --depth 1`) into a directory outside this
repository and read with `cat`, `grep` and a file viewer only. The clones are not part of NotQED.

| Upstream | Commit | Files | Size on disk (with .git) | License |
|---|---|---|---|---|
| cameronfreer/lean4-skills | `3f913c66251b8712bb58e6ce83a453fa96e3f94f` | 305 | 5.1 MB (1.2 MB .git) | MIT |
| leanprover/skills | `7d3da0282e7b724b07620e45cf212f2e05e19334` | 19 | 228 KB | Apache-2.0 |
| vince-gonzalez/gonzalgo | `e753a946a9f92fb1fd27bb2217d36a6a06c75b64` | 85 | 2.0 MB | Apache-2.0 |

Not cloned, link only: lean-lsp-mcp (MIT, an MCP server), leanscreen (FSL-1.1, not open source).

## Verdict

Nothing hostile or obfuscated was found. No telemetry, no auto-update, no credential reads, no persistence in shell
startup files, no `curl | sh`, no hidden Unicode, no instructions aimed at the assistant. Several scripts do things
NotQED does not want (below), so none of them is shipped.

## What was read, and how

- Read line by line by five independent reviewers (sub-agents, read-only, each on its own file group): every file in `plugins/lean4/hooks`, `bin`, `lib/scripts`,
  `lib/command_args` and `lib/disprove_methods.py` of lean4-skills (about 19,000 lines), and `scripts/check-validation`
  of leanprover/skills. All manifests (`*.json`, `*.yaml`, `*.toml`) of both.
- Prompt-injection sweep over every Markdown file of the reviewed set (83 files) and all of gonzalgo's skills and
  commands: ignore/override instructions, hidden-from-user text, exfiltration, `curl|sh`, silent installs, disabled
  permissions. No hits. HTML comments found are benign markers.
- Hidden Unicode (zero-width, bidirectional controls, tag characters, BOM) over all 409 text files of the three clones:
  none.
- Pattern scan only (network, `eval`/`exec`, `base64`, `pickle`, `shell=True`, `git push`, `pip install`, `uvx`),
  not read line by line, and not carried into NotQED: lean4-skills `tests/`, `tools/`, `.github/`, `plugins/lean4-contribute`;
  gonzalgo `src/`, `tools/`, `analysis/`, `tests/`, the Lean sources and `.github/`. Hits are listed under "Other
  findings".

## Per-script findings (read in full)

"Network", "outside" (writes outside the working directory), "in place" (rewrites user source files), "deletes" and
"git" mean: the script does it. Anything not listed was found absent.

| Script (lean4-skills, `plugins/lean4/`) | What it does | Findings |
|---|---|---|
| `hooks/hooks.json`, `hooks/codex-hooks.json` | register three hooks | would run `bootstrap.sh`, `validate_user_prompt.py`, `guardrails.sh` |
| `hooks/bootstrap.sh` | SessionStart hook | outside: appends exports and a `PATH` prepend to `$CLAUDE_ENV_FILE`; in place: rewrites its own lines there |
| `hooks/validate_user_prompt.py` | UserPromptSubmit hook | outside: writes `lean4_invocation_<session>.json` to a temp dir; session id used unsanitized in the file name; may block a prompt or inject context |
| `hooks/guardrails.sh` | PreToolUse deny-list for Bash | blocks force-push, `reset --hard`, `clean -f` and similar; a mistyped policy variable makes it block a plain `git push`; one `eval` on a fixed variable list; a deny-list, not a sandbox |
| `lib/scripts/cycle_tracker.sh` | session counters | outside: `$TMPDIR` state files and env file; deletes `lean4-session-*.json` older than 24 h in `$TMPDIR` (`find -delete`, line 422); `python3 -c` fallback interpolates shell variables |
| `bin/*` (22 wrappers) | `exec` a fixed script under `lib/scripts` | none; interpreter overridable by `LEAN4_PYTHON_BIN` |
| `lib/scripts/run_store.py` | run store: manifest and journal per run | outside only if the user points the root there (default `<project>/.lean4-skills`); deletes its own lock and temp files; read-only `git rev-parse` and `ls-files` |
| `lib/scripts/run_persistence.py` | wrapper over the run store | state file path chosen by the caller; `LEAN4_RUN_STORE_ARGV` replaces the subprocess argv (arbitrary program if the environment is untrusted) |
| `lib/scripts/run_reuse.py` | reads a prior run | read-only; same `LEAN4_RUN_STORE_ARGV` override |
| `lib/scripts/check_axioms_inline.sh` | axiom scan | in place: appends `#print axioms` lines to the user's `.lean` files and restores them from a backup; a hard kill leaves a modified file and a backup; runs `lake env lean` |
| `lib/scripts/try_exact_at_step.py` | tries `exact?` at a proof step | in place: replaces a proof body with `exact?` and restores it in a `finally`; a hard kill leaves a backup |
| `lib/scripts/minimize_imports.py` | removes unused imports | in place: rewrites the user's file non-atomically, one import per probe, restored after; leaves a `.minimize_backup` |
| `lib/scripts/disprove_artifact_txn.py` | appends, drops or rolls back marked blocks | in place: rewrites the whole `.lean` file non-atomically |
| `lib/scripts/disprove_emit_artifact.py` | appends a theorem block | in place: append only |
| `lib/scripts/solver_cascade.py` | tries tactics | writes and deletes a sibling temp file; runs `lake env lean` up to 10 times |
| `lib/scripts/smart_search.sh` | searches Mathlib | network: `curl` to `leansearch.net` and `loogle.lean-lang.org` with the query text, only for `--source` leansearch, loogle or all |
| `lib/scripts/unused_declarations.sh`, `find_usages.sh`, `find_instances.sh`, `search_mathlib.sh`, `preflight_env.sh` | local search and checks | temp files under `$TMPDIR`, removed by a trap; `unused_declarations.sh` runs `lean_code_view.py` |
| `lib/scripts/sorry_analyzer.py` | lists `sorry`s | read-only; `--interactive` launches `$EDITOR` |
| `lib/scripts/find_golfable.py`, `review_validate.py`, `run_contract_validate.py`, `analyze_let_usage.py`, `find_exact_candidates.py`, `file_baseline.py`, `lean_code_view.py`, `project_context.py`, `checkpoint_mathlib_roots.py`, `disprove_method_probe.py`, `disprove_target_profile.py`, `disprove_target_resolve.py`, `parse_lean_errors.py`, `parse_command_args.py`, `test_apply_exact_chains.py` | analyzers, validators, parsers | read-only (`project_context.py` and `checkpoint_mathlib_roots.py` run read-only git queries; `lean_code_view.py` writes only to a given mirror directory) |
| `lib/command_args/**`, `lib/disprove_methods.py` | slash-command argument parser and a TOML loader | pure library; no process, network or environment access |

| Script (leanprover/skills) | What it does | Findings |
|---|---|---|
| `scripts/check-validation` | prints a skill-test status table | network: `git clone https://github.com/leanprover/skills-testing.git` into the repository root if missing; uses `jq`; the `git add/commit/push` at line 194 is printed text only |

Not scripts, read in full: all `plugin.json`, `marketplace.json`, `openai.yaml`, `example.yaml` and `CLAUDE.md` files.
They are metadata. Two notes: the lean4-skills marketplace lists a `lean4-contribute` plugin (it can file GitHub
issues); the `.agents` marketplace asks for authentication on install.

## Other findings (not carried)

- gonzalgo `analysis/mathlib/state_of_gonzalgo.py`: `urllib.request.urlopen` (network); `analysis/mathlib/sites2.py`:
  `exec(open(...).read().split(...))` of a sibling file. Research scripts.
- gonzalgo `.github/workflows` and `action.yml`: `curl` of the elan installer, `git clone`, `pip install`, and one
  workflow that does `git push`. CI only.
- gonzalgo and lean4-skills `.github/workflows`: `pip install` of pinned and unpinned packages. CI only.
- Documentation text, not scripts: gonzalgo's skills tell the assistant to `pip install gonzalgo` (unpinned) and to run
  `lake env lean` on extractor files that package writes into the project; lean4-skills `diagnose.md` names
  `uvx lean-lsp-mcp`. NotQED's skills do not repeat these as instructions. The `gonzalgo` tool is mentioned once, as
  optional, with a pointer to pin a version and read it first.
- Upstream statement that contradicts NotQED: lean4-skills' `SKILL.md` says "if it compiles with no sorries and standard
  axioms only, the proof is sound", and "Quality Gate" repeats it. NotQED's skills say "valid, not yet audited".
- leanprover's `lean-setup` skill is about building the Lean compiler repository, not about installing Lean for a
  newcomer. It was read and not used.

## Decision: what is not carried into NotQED

None of the upstream scripts is shipped. Reasons:

| Excluded | Why |
|---|---|
| `hooks/` (all five files) | environment persistence (`PATH` injection), a command deny-list that would conflict with a team's own push rules, prompt rewriting |
| `bin/` wrappers | only front doors to scripts that are excluded |
| `run_store.py`, `run_persistence.py`, `run_reuse.py` | a run store with an environment variable that replaces the subprocess it executes |
| `cycle_tracker.sh` | `$TMPDIR` state and deletion of old session files |
| `check_axioms_inline.sh`, `try_exact_at_step.py`, `minimize_imports.py`, `disprove_artifact_txn.py` | rewrite the user's source files in place; a hard kill leaves them modified. NotQED's `scripts/check-axioms` does the same job read-only |
| `smart_search.sh` | sends the query text to third-party sites |
| leanprover `scripts/check-validation` | clones a repository at run time |
| helpers that call the above (`lean_code_view.py`, `find_exact_candidates.py`, `file_baseline.py`, `preflight_env.sh`, `search_mathlib.sh`, `find_usages.sh`) | not worth shipping without their callers |
| `sorry_analyzer.py`, `find_golfable.py`, `review_validate.py` | read-only and reviewed, but not needed: `check-axioms` finds `sorryAx` and `grep` lists `sorry`s. Add later only with a reason |
| gonzalgo Python package and Lean extractors | over the size budget; run Lean code in the user's project; optional upstream tool instead |

What NotQED took is text: rules and procedures, rewritten (see `NOTICE`).
