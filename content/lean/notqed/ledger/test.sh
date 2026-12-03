#!/bin/sh
# Fails if the report on the fixture changes, if a malformed ledger is accepted, or if the real ledger is malformed.
set -e
cd "$(dirname "$0")/.."
out=$(mktemp); trap 'rm -f "$out"' EXIT
scripts/notqed-ledger ledger/testdata/fixture.jsonl > "$out" || { echo "FAIL: fixture rejected"; exit 1; }
diff -u ledger/testdata/fixture.expected "$out" || { rm -f "$out"; echo "FAIL: report changed"; exit 1; }
if scripts/notqed-ledger ledger/testdata/bad.jsonl >/dev/null 2>&1; then echo "FAIL: malformed rows accepted"; exit 1; fi
n=$(grep -cE '^## [0-9]+\. ' references/defect-patterns.md)
row='{"id":"x","date":"2026-01-01","project":"t","round":"1","verdict":"do-not-merge","pattern":%s,"severity":"blocks-merge","claim":"c","outcome":"fixed","found_by":"reviewer"}\n'
printf "$row" "$n" > "$out"; scripts/notqed-ledger "$out" >/dev/null || { echo "FAIL: last pattern rejected"; exit 1; }
printf "$row" "$((n + 1))" > "$out"; if scripts/notqed-ledger "$out" >/dev/null 2>&1; then echo "FAIL: pattern past the last accepted"; exit 1; fi
scripts/notqed-ledger ledger/findings.jsonl > "$out" || { echo "FAIL: the real ledger is malformed"; exit 1; }
head -1 "$out"
echo "ok: ledger report matches the fixture, malformed rows fail"
