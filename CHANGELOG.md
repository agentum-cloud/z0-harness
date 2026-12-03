# Changelog

Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions: [SemVer](https://semver.org/).

## 0.1.1 - 2026-12-03

### Fixed

- `status`, `doctor` and `update` no longer call a working shared Python "not fine" when `uv` is gone or offline (it is judged from `pyvenv.cfg` and an executable python file, never run); a missing or broken one still needs `uv` and says so.
- A relative or empty `PATH` entry is ignored for every program the installer starts (`claude`, `uv`, `git`, `sh`, `tar`): a cloned project can no longer get its own `claude`, `uv` or `git` file run.
- `-t cursor` alone says that no skill is laid and how to get one (`-t claude-code`), instead of a message that did not fit.
- The package is smaller: `content/lean` (100 files, not installed in v0.1) is no longer in the npm package (148 files before, 48 after).
- `install` and `update` no longer refuse the venv that `uv` 0.13 makes (its `pyvenv.cfg` says `version_info = 3.12`, no patch number): both `3.12` and `3.12.13` are read.
- Wording: the 0.1.0 date, the manifest listed once in the README, `doctor` says "an object" (not "a object").

## 0.1.0 - 2026-12-03

The first release.

### Added

- The installer: `install`, `update`, `uninstall`, `status`, `doctor`, `cache`, `cache-check`. `--hooks` switches on only the hooks you name, `--profile go` adds the
  Go profile, `-t` picks the assistants (`--list-tools` lists them). `uninstall` removes only what `install` wrote and you did not edit.
- Claude Code hooks (laid only with `-t claude-code`): friction hooks `read-narrow` (no whole read of a long file), `read-by-diff` (a file a story changed is read by its diff),
  `phase` (a subagent is stopped after a phase of calls or context and must hand off), `no-skip` (no skipping or weakening of the push gate), `go-grep` (go profile: no grep for a Go
  symbol over many files, use gopls); the gate hook `stop-evidence` (a subagent may not stop without `gate ok <sha>`, `handoff:`, `stopped:` or a reviewer verdict); the record hook `ledger`.
- With `-t claude-code`, the `pre-push` git hook: refuses a push of a story with an open finding. The tools `gate`, `merge-check`, `ledger-report` and `hook-stats` (in `.z0-harness/bin/`).
- Skills `/z0-process`, `/z0-review`, `/z0-round-table`; agents `z0-implementer` and `z0-reviewer`.
- The token ledger (`_z0-docs/ledger.tsv`, one row per finished subagent) and the `_z0-docs/` folder (the process, templates, ledger; kept by `uninstall`).
- The Go profile: `_z0-docs/profile.json`, a layer-rule test template and the import-analysis tools `import-layers`, `import-stability`, `dag-mermaid`, `design-measure`.
- The kit's own Python 3.12, made by `uv` as one virtual env shared by all projects (`$HOME/.local/share/z0-harness/venv-3.12/`); your `python3` is never used.
- Docs: `README.md`, `docs/hooks.md` (each hook, what it refuses, how to get past it), `docs/assistants.md`.

### Known limits

- Not a sandbox: a hook stops what an honest agent does by habit; known bypasses are listed per hook in `docs/hooks.md`.
- Hooks run only in Claude Code. On the other assistants the process is advice.
- `stop-evidence` trusts a `gate ok <sha>` printed by the gate script; an agent that rewrites the `gate` command in `.z0-harness/config.json` can fake one. Not closed in v0.1.
- The push gate supports a normal repository layout (a real `.git` folder and its linked worktrees); in a bare repository, a submodule or a `--separate-git-dir` layout a push goes out unchecked
  (the installer warns), and a `git clone` has no hook.
- `disableAllHooks` or managed settings switch hooks off outside the kit's reach; `doctor` reports what it can see.
- The Lean proofs of the process laws are not in v0.1, and the laws are not proved.
- Windows native is not supported. What any single hook saves is not measured.
