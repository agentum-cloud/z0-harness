# Hooks and gates

What each piece forces, how it fails, what it logs and how it is bypassed. Technical text: where nothing was measured, it says "not measured".
Python in every hook is the kit's own 3.12 (`README.md`, Requirements), stdlib only. Each hook has `--test` on fixtures and hostile cases, run by `bin/check`.

Two kinds. A **friction** hook refuses a costly habit and says what to do instead; it fails open (any error allows the call and writes an `error` line). A **gate**
guards a fact (a push, a stop, a merge); it fails closed where it can. Neither is a sandbox: they stop the habit of an honest agent, and each section below
names what gets past it.

**Config** is `.z0-harness/config.json`, written once by `install` (yours to edit; for the hooks an invalid or oversized file, a link or a FIFO gives the defaults; `gate` and `merge-check` refuse such a file instead). Keys the code reads:

| Key | Default | Read by | Meaning |
|---|---|---|---|
| `gate` | `make check` | `gate`, `merge-check` | the one command that must pass |
| `read_limit` | 120 | `read-narrow` | longest whole read, in lines |
| `read_context` | 40 | `read-by-diff` | lines around a changed range that may still be read |
| `phase_calls` | 40 | `phase` | calls per phase; the next one is refused |
| `phase_context` | 120000 | `phase` | context tokens per phase |
| `phase_exempt` | `["Explore", "Plan"]` | `phase` | agent types never counted |
| `stop_exempt` | Explore, Plan, claude-code-guide, statusline-setup, fork, web-fetch, codebase-memory, codebase-memory-auditor, codebase-memory-scout | `stop-evidence` | agent types a stop is never judged for |
| `story_branch` | `story/{id}` | `read-by-diff`, `pre-push`, `gate`, `merge-check` | branch pattern, `{id}` once |
| `default_branch` | `main` | `pre-push`, `gate`, `merge-check` | the branch every story must be clean for |

Numbers must be whole and above zero, lists short lists of short strings; anything else falls back to the default. `install` writes `gate`, `read_limit`, `phase_calls`,
`phase_context` and `story_branch`; the others are defaults until you add them.

**Log.** Every hook appends one line per decision to `.z0-harness/state/hooks.log`: `<utc time> <hook> <allow|deny|error> <tool> <note>`. It is never written
through a link and never outside the project. `.z0-harness/bin/hook-stats [--since YYYY-MM-DD] [log]` counts it (see the last section).

## read-narrow (friction)
Event `PreToolUse`, matcher `Read|Bash`. Refuses to read a file whole when it is longer than `read_limit` lines (a Read with no range, or `cat`, `less`, `more`,
`head`, `tail`, `sed` over a long file) and says: use Read with offset and limit of at most that many lines, or search. Example: `Read big.log` of 300 lines is denied
with `read-narrow: .../big.log is 300 lines (limit 120)`; `Read` with offset 200 and limit 50 passes. Binary files and short files pass; a file over 5 MB counts as too long.
Fails open. Logs the file in the note of a deny. Known bypasses: `awk 1 f`, `nl f`, `git show HEAD:f`, a pipe, a script, a command with shell metacharacters (the hook reads only plain simple commands).

## read-by-diff (friction)
Event `PreToolUse`, matcher `Read|Bash`. On a story branch (`story_branch`) whose brief has `base: <sha>`, a file the story changed is not read whole: the call is refused with
the `git diff <base>...story/<id> -- <file>` to run, and a Read whose range touches a changed hunk (plus `read_context` lines) passes. Example: a reviewer that `Read`s a
400-line file the story edited at line 210 is sent to the diff; `Read` offset 190, limit 40 passes. A file the story added, a file it did not change, any 10-line peek, `HANDOFF*.md` and
everything under `_z0-docs/`, `.claude/`, `.z0-harness/` pass. Fails open on any doubt (no base, git failing, a base that is not an ancestor); logs `no-story`, `unchanged`, `hunk-ok`, `deny`.
Known gaps: uncommitted edits are not seen; a merge of the default branch into the story makes its changes count as changed; `awk`, `nl`, `git show`, pipes pass; a whole file can be read in
70 ten-line peeks (a subagent is stopped earlier by `phase`).

## phase (friction)
Event `PreToolUse`, all tools. A subagent that has made `phase_calls` calls, or whose context passed `phase_context` tokens, is refused every further call except writing a
`HANDOFF*.md` of at most 30 lines and one plain `git -C <dir>` command, so it must end with `handoff: <path> <sha>`. Example: the 41st call of an implementer is denied with the way out. It counts
the calls itself (one file per agent in `.z0-harness/state/calls/`), because Claude Code gives PreToolUse no transcript of a subagent. The tool `SubagentHandback` is never refused (a refused
report would be lost). The main session is not counted. Fails open. Known gaps: an Edit of a HANDOFF is not judged for length; a `.git` planted below a refused folder is taken as a work tree root;
`CLAUDE_CONFIG_DIR` is not covered by the guard on `~/.claude`.

## no-skip (friction)
Event `PreToolUse`, matcher `Bash`. Refuses a command that skips or weakens the push gate: `--no-verify` (every prefix from `--no-v`) on a git command that runs hooks, `git commit -n`, writing
`core.hooksPath`, an alias holding those, and `rm`, `mv`, `chmod -x`, `sed -i`, `tee`, a truncating `>` on `.git/hooks/pre-push` or `.z0-harness/git/pre-push`. Example: `git push --no-verify` is denied;
`git commit -m "fix no-verify docs"` and `git grep -e --no-verify` pass (text that is data is not refused). Fails open: a command over 65536 characters is allowed outright (no text check); one that does not parse (an unclosed quote) is allowed unless its raw text
holds `git` and a whole-word prefix of `--no-verify` or `core.hooksPath`. Known bypasses (the docstring lists more): a script run from a file, `python -c`, a command built from a variable, `$GIT_DIR/hooks/..`,
`rm -rf .git/hooks`, `git config include.path`, a `!` alias, `GIT_CONFIG_GLOBAL`, `.git/config` edited by another program. The real gate is `pre-push` itself.

## go-grep (friction, go profile)
Event `PreToolUse`, matcher `Bash`; installed with the hooks, active only in a project with `go.mod` or `_z0-docs/profile.json`. Refuses `grep`, `egrep`, `fgrep`, `rg`, `git grep` for ONE
CamelCase Go identifier (`HandleRequest`, `ErrNotFound`) over many Go files chosen on purpose (`-r --include=*.go`, `-t go`, two or more `.go` arguments) and says to use gopls. Example:
`grep -rn HandleRequest --include=*.go .` is denied; `grep -n HandleRequest server.go`, `grep -rn TODO .` pass. A false refusal is worse than a miss, so everything doubtful passes. Fails open. Known gaps:
`ag`, `ack`, `find -exec grep`, `xargs grep`, `awk`/`sed` searches, a command inside `sh -c` or `$(..)`, `-g '*_test.go'` and `-g 'dir/**/*.go'` filters.

## stop-evidence (gate, Claude Code only)
Events `SubagentStop` and `PreToolUse` with matcher `SubagentHandback`. A subagent may not stop or hand back its report without evidence; it is sent back ONCE per report. The last non-empty
line of its final message must be `gate ok <sha>` (and the transcript must show it ran `.z0-harness/bin/gate` as exactly `<gate>` or `cd <dir> && <gate>`, got that line back, and edited nothing
after; without `CLAUDE_PROJECT_DIR` this cannot be checked and is refused), or `handoff: <path> <sha>` (a `HANDOFF*.md` it wrote), or `stopped: <reason of 3 or more words>` (needs no transcript);
a `z0-reviewer` may instead start with `PASS`, `FIX` or `BLOCK` (also judged with no transcript). Example: an implementer that replies "done, all tests pass" is sent back with the three accepted last lines.
Allowed without a check: agent types in `stop_exempt`, `TeammateIdle`, an empty agent type at `SubagentStop` (Claude Code's internal agents; at the `SubagentHandback` step an empty type is judged like any other), a second stop with `stop_hook_active`, or after the once-only refusal while the transcript has not grown;
at `SubagentStop` an agent that already handed back is deferred to the judgement made at the handback.
Fails: an exception while judging blocks once. A missing transcript, or one that is not a regular file, is judged as no evidence (sent back once; only `stopped:` and a reviewer's verdict word pass without a transcript; run on canned input, 2026-12-02: an empty-type handback without evidence is denied, a `z0-reviewer` `PASS` with a missing transcript is allowed). Garbage on stdin allows and logs
`error`; a marker that cannot be written or read allows and logs `marker-unavailable` (a refusal must never be unrecoverable). Known bypasses, all of them need a deliberate act:
rewriting the `gate` command in `.z0-harness/config.json` to print `gate ok`; overwriting the gate by `cp -t`, `rsync`, `install` into its folder, or by a command that does not parse (counted as no write); `chmod 200` on its own marker;
a tree changed by `sed -i` or a script after the gate; the sha not being checked against HEAD; a stop continued by `SendMessage` that ends without a handback is not judged; with `--agent X`, internal agents are judged like X.
`onFailure` has no effect on stop events in Claude Code, so nothing relies on it.

## ledger (record, Claude Code only)
Events `SubagentStop` and `TeammateIdle`. Appends one row per finished agent to `_z0-docs/ledger.tsv`: `date story role agent model input cache_read write_5m write_1h output calls units note`.
`units = input + f*cache_read + 1.25*write_5m + 2*write_1h + k*output`, with `f` and `k` of the model's row in `.z0-harness/prices.tsv` (an unknown model gets the `*` row and a `prices-missing` note
when the file is gone). It never blocks, never prints, always exits 0; a skip or failure is one line in the log. `units` are an index of cost, not dollars. Known: Haiku 5.5 bills a request over
100,000 prompt tokens at 5x every price and `units` ignore it (measured on one machine: Haiku units about 60 % low); a blocked stop writes two rows for one agent (the report counts the last).

## pre-push (gate; laid with `-t claude-code`)
A real git hook, `.git/hooks/pre-push`, installed from `.z0-harness/git/pre-push` (the engine is laid only when Claude Code is among the `-t` ids; the other assistants get no copy) and only when no other tool owns the hook (otherwise the installer prints the line to add and `doctor` fails until it is there).
git passes every ref being pushed, so there is no shell text to parse. It refuses (exit 1, text starting `z0-harness pre-push: refused`) a push of `story/<id>` while that story has an open finding, and a push of
the default branch while ANY story has one; it also refuses a story's commits pushed under another name. A finding starts at column 0 with `#<N>` in `_z0-docs/stories/<id>/findings.md`; it is closed by a line
`ack #<N> <sha>` or `ack #<N> wontfix: <3 or more words>` in `acks.md`; the same `#N` twice is refused. Files are read from the MAIN worktree. Fails closed. Known gaps: a prefix of the story's commits
under another name, a rewritten copy, a story whose branch exists only as `refs/remotes/`; `git push --no-verify` (that is `no-skip`'s job); a `git clone` has no hook; `includeIf onbranch:` setting a hooks path makes a push from a checked-out story branch skip it; deleting `findings.md` on disk defeats it
(it reads the work tree); a bare repository, a submodule or `--separate-git-dir` are not supported (the installer warns, pushes there go out unchecked).

## gate
`.z0-harness/bin/gate` runs the `gate` command in the CURRENT folder (a story's worktree) with `sh -c`, streams its output, exits with its code, and ends with `gate ok <sha>` (HEAD of that folder; `-`
outside a repository) or `gate failed (exit N)`. A bad config exits 2 and runs nothing. It does not say the tree is clean: uncommitted changes are tested but not in the sha. A gate output over about 30 KB is
stored by Claude Code with a 2 KB preview, so `gate ok` is not visible to `stop-evidence`: keep the gate quiet.

## merge-check
`.z0-harness/bin/merge-check <id>` prints `merge ok <id>` (exit 0) only when `findings.md` exists with no open finding and `verdict.md` starts with exactly `PASS`; else one line per reason, exit 1 (2 for a wrong
command line). Same formats and same main-worktree rule as `pre-push`; fails closed. Same design limit: it reads files from disk.

## ledger-report
`.z0-harness/bin/ledger-report [ledger.tsv]` prints totals by model, story and role and the mean units per implementer; only the last row per agent counts; bad rows are skipped and counted. Read only.

## hook-stats
`.z0-harness/bin/hook-stats [--since YYYY-MM-DD] [hooks.log]` prints, per hook, allow, deny and error counts, the last time and the top 3 deny reasons (80 characters each). A line that is not exactly what the
hooks write is counted as `unparsed` and never shown. It shows how often each hook fired; what a refusal saved is not measured.

## 2. The prompt cache
`z0-harness cache 1h|5m --plan subscription|api` writes keys of `.claude/settings.local.json` (personal, keep it out of git): `subagentPromptCacheTtl` on a subscription, both that and `promptCacheTtl` with an API key
or credits. Names read on https://code.claude.com/docs/en/prompt-caching and https://code.claude.com/docs/en/settings-reference on 2026-12-01 by story 10 (not re-read for this page); they need Claude Code 2.1.242 or newer.
Defaults as documented there: on a subscription the main conversation has 1 hour and subagents 5 minutes; with an API key, credits or a cloud provider everything has 5 minutes.
Prices, as multiples of the input price, from https://platform.claude.com/docs/en/about-claude/pricing as recorded in `content/prices.tsv` on 2026-11-30 (not re-read on the date of this page): 5-minute write
1.25x, 1-hour write 2x, read 0.1x for most models and 0.05x or 0.025x for the newer rows of the table. `cache` prints the same three numbers and a worked example, and "No saving is claimed".
What the tests check (`test/cache.test.mjs`): the keys written per plan, `5m` explicit, merge into an existing file, a user's changed value kept on uninstall, hostile settings files refused, and `cache-check`: a
live `claude -p --model haiku` call in a temp copy built from our keys only, failing unless a 1-hour write (`ephemeral_1h_input_tokens` above zero) is seen, and failing when an environment variable or setting overrides the TTL.
Measured on the maintainers' own transcripts (method and script kept by them; units, not dollars): across 2,054 pauses of 5 to 60 minutes in main conversations, reading instead of re-writing was worth about
1.03 billion units, net of the dearer 1-hour writes; for subagents the same measurement is mixed (+83.5 M over all subagent transcripts, -10.3 M over the 470 ledger runs): break-even, no claim. Counterfactual, with the agent's
behaviour assumed unchanged; how a subscription's usage limit weighs units is not measured; the savings of this kit's own users are not measured.
