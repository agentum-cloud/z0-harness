# Handoff story <id>

worktree: <path>
branch: story/<id>

Max 30 lines. Written when a phase ends (about 30 calls); the next agent starts from this file and the brief.

## Done
- What is finished and committed, one line each.

## Next
- The next step, concrete enough to start without asking.

## Open
- Questions, failing checks, things not understood. Write "none" if none.

## Files
- Files touched, one per line.

## Sha
<sha of the last commit>

The last line of your reply is exactly `handoff: <path> <sha>`. Commit with `git -C <worktree> ...`.
