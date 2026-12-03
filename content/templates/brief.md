# Story <id>: <title>

base: <sha>
main: <path of the main worktree>
worktree: <path>
branch: story/<id>

Lead: every agent prompt on this story names `_z0-docs/stories/<id>/brief.md` (the ledger reads the story from it).
Rules: `_z0-docs/process.md`. Work only in the worktree above: your shell starts elsewhere: use
`git -C <worktree> ...`; commit only on the branch above. No push, no tag, no new dependency, no config change.

## Goal
What exists after this story that did not before, and why.

## Read first
Files and docs to read, with the reason (by range).

## Files
Files to create or change; nothing else.

## Behaviour
Checkable statements, failure cases included.

## Tests
Each guard gets a test; prove it by deleting the guard in a copy.

## Done when
Commands and their expected result. The last: `cd <worktree> && <main>/.z0-harness/bin/gate`, which prints `gate ok <sha>`.

## Not in this story
Left out.

## Report
At most 12 lines: commit sha, each "Done when" output, deviations and why.
Last line exactly `gate ok <sha>`, `handoff: <path> <sha>` or `stopped: <reason>`.

## Review brief (reviewer only)
Read the change by diff: `git -C <worktree> diff --stat <base>...story/<id>`, then the same with `-- <file>`, one file at a time.
Run every "Done when" line yourself. Mutate each guard in a copy. Guards to mutate: <list>.
If the story adds a package or an import, say whether a dependency direction changed.
Append `findings.md`, write `verdict.md` in `_z0-docs/stories/<id>/` of the main worktree.
