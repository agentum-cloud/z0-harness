# The process

One story at a time goes from idea to merge through the loop below. Each rule says what enforces it: a **hook** (installed in
`.claude/settings.json`, Claude Code only), a **gate script**, or **advice** (the agent must obey the text; on other assistants
everything here is advice). Hooks stop the habit of an honest agent; they are not a sandbox.

## Roles
- **Owner**: the human. Decides product and money, and says "merge". Nothing merges without that word.
- **Lead**: the main session. Writes briefs, starts agents, checks by hand, writes acks, merges, reads the ledger.
- **Implementer**: `z0-implementer`, builds one story in its own worktree.
- **Reviewer**: `z0-reviewer`, judges it independently, never talks to the implementer.

## The loop
1. **Idea.** For a design question with several angles, run a round table (skill `z0-round-table`); the owner decides.
2. **Brief.** The lead copies `_z0-docs/templates/brief.md` to `_z0-docs/stories/<id>/brief.md` (line 1 `# Story <id>`,
   and the lines `base: <sha>`, `main: <path of the main worktree>`, `worktree: <path>`, `branch: story/<id>`, all filled). More than two pages is two stories. Advice.
3. **Worktree.** One per story, never a clone: `git worktree add <path> -b story/<id> <base>`. Advice.
4. **Implement.** Start `z0-implementer`. EVERY prompt to an agent on this story (also a fresh one after a handoff, and
   the reviewer) names `_z0-docs/stories/<id>/brief.md` and the worktree path: the ledger reads the story from that path. It works in phases of about 30 calls. The `phase` hook refuses the 41st call, or any call once the context
   passes 120 k tokens, except Read and Write of `HANDOFF*.md` (a Write over 30 lines is refused; an Edit is not judged: advice)
   and one plain `git -C <dir>` command per call. The implementer then replies `handoff: <path> <sha>` and the lead starts a
   fresh implementer on that file. `stop-evidence` accepts a stop after exactly one of the three final replies (below) and
   blocks any other stop once.
5. **Lead checks by hand.** The report is not trusted: tree clean, the commit exists, the gate run by the lead as
   `cd <worktree> && <main>/.z0-harness/bin/gate` (it finds its config from the folder it is installed in, runs the gate command in the current folder and prints
   `gate ok <sha of that folder's HEAD>`; a `gate ok` from another folder does not count), every "Done when" line run on the real thing. Advice.
6. **Independent review.** A fresh `z0-reviewer`, told nothing of the implementer's conclusions, runs the checks, mutates
   each guard in a copy, and writes `findings.md` and `verdict.md` (skill `z0-review`). It never messages the implementer;
   the lead relays. Its read-only stance on the product is advice. `phase` counts the reviewer too: at the limit it writes `_z0-docs/stories/<id>/HANDOFF-review.md` in the
   main worktree and replies `handoff: <that path> <sha under review>`; the lead starts a fresh reviewer from that file.
7. **Fix rounds.** On `FIX` the lead starts an implementer on the same branch with the findings, writes the acks, then starts a
   reviewer on the new diff only. `findings.md` is append-only and numbers are never reused (an old `ack #1` must not close a
   new `#1`); `pre-push` and `merge-check` REFUSE a duplicate `#N`. A fix that did not hold is re-raised as a new number; `verdict.md` is overwritten each round. At most 2 rounds, then the lead asks the owner. `BLOCK` stops at once. Advice.
8. **Merge.** On the owner's word. First the lead `git rm`s any committed `HANDOFF*.md` of the branch. `.z0-harness/bin/merge-check <id>` must print `merge ok <id>`: the findings file has no open
   finding and `verdict.md` starts with `PASS`. The `pre-push` git hook refuses to push `story/<id>` while that story has an
   open finding, and the default branch while ANY story has one.
9. **Measure.** The `ledger` hook appends one row per finished subagent to `_z0-docs/ledger.tsv`; read it with
   `.z0-harness/bin/ledger-report`. Rows are written by the hook, never by hand.

## Folders
`_z0-docs/` is where the process leaves its records: briefs, verdicts, handoffs, the ledger. The project keeps its own specs and decisions in `docs/`
(what the product IS; `_z0-docs/` holds how the work was done). A brief LINKS to a spec in `docs/`, it never copies it: one source of truth.
A project with no `docs/` has `_z0-docs/` alone.

## Worktrees
The main worktree holds `_z0-docs/`. Only `pre-push` and `merge-check` read findings and acks, and they read them there, so a
story worktree cannot hide an open finding. The reviewer appends `findings.md` and writes `verdict.md`; only the lead writes `acks.md`; the
implementer writes only inside its own worktree.

**Where commands run.** A subagent's shell starts in the lead's current folder (normally the main one) on every call, not in its worktree. So the brief
names the worktree path; the implementer runs every git command as `git -C <worktree> ...` (a non-git command as
`cd <worktree> && <cmd>` in the same call), uses absolute paths, and commits only on `story/<id>`. A plain `git commit` would
land on the default branch. The reviewer diffs `<base>...story/<id>`, never `...HEAD`.

## Verdict words
First word of `verdict.md`: `PASS | FIX | BLOCK`. Nothing else is a verdict.
- `PASS`: no open finding. `FIX`: findings, each fixable in the story. `BLOCK`: a finding the story cannot fix; stop.

## Formats
- **Finding** (`_z0-docs/stories/<id>/findings.md`): starts at column 0 with `#N`, then severity, `file:line`, what is wrong,
  and the command that shows it. Example: `#2 high, src/a.py:40, empty input crashes; shown by: python3 src/a.py ''`.
  Every following line of that finding is indented by two spaces, a quoted `#N` line too (any other line starting `#<digits>`
  counts as a finding). Lines starting `##` are headings.
- **Ack** (`_z0-docs/stories/<id>/acks.md`, written by the lead): `ack #N <sha>` (7 to 40 hex, the fixing commit) or
  `ack #N wontfix: <reason of 3 or more words>`. A malformed ack does not count; a finding without a valid ack is open.
- **HANDOFF** (`HANDOFF.md` or `HANDOFF-<n>.md`, max 30 lines): done, next, open, files, sha. Template in `_z0-docs/templates/`.
- **Final reply** of an agent: its LAST line is exactly one of: `gate ok <sha>` (done, gate passed), `handoff: <path> <sha>` (phase
  ended, work remains), `stopped: <reason>` (cannot go on). `stop-evidence` accepts all three. A reviewer's reply: verdict word, gate result, path of
  `verdict.md`, or a last line `handoff:` / `stopped:`.

## Limits
| Limit | Value | Kept by |
|---|---|---|
| Handoff length | 30 lines | `phase`, on a Write |
| Calls per phase | about 30; the 41st is refused | `phase` |
| Context per phase | 120 k tokens | `phase` |
| Fix rounds | 2, then ask the owner | advice |
| Whole-file read | refused above 120 lines; read by range | `read-narrow` |

Call, context and read limits are keys of `.z0-harness/config.json` (`phase_calls`, `phase_context`, `phase_exempt`,
`read_limit`; also `gate`, `story_branch`, `default_branch`). The 30-line handoff and the 2 fix rounds are process rules, not
keys. Reading a change: `git -C <worktree> diff --stat <base>...story/<id>`, then one file at a time with `-- <file>`, not
the whole file. Advice.

## Architecture review (optional step)
When a story adds a package or an import, the reviewer reads the dependency report of the language profile (the go profile
produces it, when installed) and says in the verdict whether a dependency direction changed. Advice.

## What is enforced
| Rule | Strength |
|---|---|
| 40-call / 120 k phase limit, 30-line handoff Write | hook `phase`, friction, fails open |
| Long whole-file reads refused | hook `read-narrow` (wired by the installer from its fragment), friction, fails open |
| No `--no-verify`, no hooks-path override | hook `no-skip`, friction, fails open |
| Stop only with `gate ok <sha>`, `handoff:`, `stopped:` or a verdict | hook `stop-evidence`, blocks once |
| Push blocked while a finding lacks an ack | git `pre-push`, fails closed |
| Merge needs `PASS` and no open finding | `merge-check`, run by the lead |
| Ledger row per finished agent | hook `ledger`, never blocks |
| Worktrees, independence, reviewer read-only, fix rounds, read by diff, hand checks, owner's word | advice |

Friction hooks let a call through when they themselves fail, and log an `error` line to `.z0-harness/state/hooks.log`.
