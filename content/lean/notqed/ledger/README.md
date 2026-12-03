# Findings ledger

An append-only record of the findings that NotQED-style reviews turned up, kept in the repository itself. No database.
`findings.jsonl` holds one JSON object per line, one line per confirmed finding. `scripts/notqed-ledger` prints a
read-only report. `ledger/test.sh` checks the report against a small fixture.

## Schema

| Field | Value |
|---|---|
| `id` | unique string, for example `p1-r3-02` |
| `date` | `YYYY-MM-DD` the row was written |
| `project` | free-text label, anonymous (`p1`) |
| `round` | label of the review round, in the order the rounds happened |
| `verdict` | the round's verdict, internal to the ledger (`merge` or `do-not-merge`, not the kit's verdict words); the same on every row of a round |
| `pattern` | `1` to the number of patterns (the report reads the count from the headings of [`references/defect-patterns.md`](../references/defect-patterns.md)), or `"new"` |
| `pattern_name` | short name, required when `pattern` is `"new"` |
| `severity` | `blocks-merge`, `fix-before-use` or `record` (the table in [`references/audit-protocol.md`](../references/audit-protocol.md)) |
| `claim` | one generic sentence: no file paths, no project names |
| `outcome` | `fixed`, `accepted-as-limit` or `disputed-by-author-and-reviewer-agreed` |
| `found_by` | `reviewer`, `author` or `tool` |
| `source` | optional; set on rows that were not logged live |

The report fails with a non-zero exit on a malformed row, a duplicate id, a round with mixed verdicts, a `merge` round
that holds a `blocks-merge` finding, or a `do-not-merge` round that holds none. It always prints how many rows it read.

## Adding a row

After a round ends and the author has confirmed each finding, append one line per finding. Never edit or delete a
line; a correction is a new row with the reason in its `claim`. Then run `ledger/test.sh` and
`scripts/notqed-ledger`.

## Honesty rule

- Count only findings the author confirmed. A disputed finding is a row only when the author and the reviewer agreed
  on the outcome (`disputed-by-author-and-reviewer-agreed`).
- Never claim defects prevented. A row says a reviewer found something; it does not say what would have happened
  without the review.
- Counts are not effectiveness. They have no denominator: how many defects a round missed, or how many a different
  reviewer would have found, is unknown.

## Case study

One project, reviewers are AI agents, no control group, rows reconstructed, not a benchmark.

All 33 rows were reconstructed afterwards from review messages (`source` says so). Severity and outcome were assigned
at reconstruction, not at the time. Rounds are listed in the order they happened; `L` is the review of the accounting-ledger
laws.

| Round | Verdict | Findings | Blocks merge | Fix before use | Record |
|---|---|---|---|---|---|
| 1 | merge | 6 | 0 | 5 | 1 |
| L | merge | 7 | 0 | 4 | 3 |
| 2 | do not merge | 8 | 5 | 2 | 1 |
| 3 | do not merge | 4 | 2 | 2 | 0 |
| 4 | do not merge | 5 | 2 | 3 | 0 |
| 5 | merge | 3 | 0 | 2 | 1 |
| **Total** | | **33** | **9** | **18** | **6** |

Rounds until a merge verdict, counted from the first round after the previous merge: 1, 1 and 4. Patterns 1 and 6
account for four findings each, pattern 14 and pattern 4 for three each. Of the 33 findings, 27 were fixed and 6
accepted as limits.

Rounds F1 to F3 (12 rows, not in the table) were logged by the lead from review messages the same day.

What this does not show: that the reviews were better than another process, that the same defects would not have been
caught later, or how many defects were missed.
