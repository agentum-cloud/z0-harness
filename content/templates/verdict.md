FIX
# Verdict story <id> round <n>, story/<id> <sha>, reviewer <date>
base: <sha>
worktree: <path>
branch: story/<id>

Line 1 above is exactly one word: PASS, FIX or BLOCK. Replace it. PASS means no open finding; BLOCK means the story cannot be fixed as it is.

Checked: gate result, tests run, what was reproduced, what was read by diff (files). One short paragraph.

## Findings (ranked; the same `#N` lines are appended to findings.md by absolute path; round 2 continues the numbers, never reuses one)
#1 HIGH, file:line, what is wrong and why. Shown by: `<command>`. Fix: <one line>.
  Every following line of a finding is indented by two spaces, a quoted `#N` line too.
#2 LOW, file:line, ...

## Mutations
Copy made under a temp dir; the product was not edited. A survivor is a finding.

| # | change (one line) | test that failed | result |
|---|---|---|---|
| 1 | <guard removed> | <test name> | killed |
| 2 | <guard removed> | none | survived |

## Architecture (only if the story added a package or an import)
Did a dependency direction change? yes or no, with the report line.
