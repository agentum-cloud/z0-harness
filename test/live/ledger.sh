#!/bin/sh
# Live smoke test of the ledger hook: one short `claude -p --model haiku` run that spawns one subagent, in a temp project laid out like an install
# (hooks under .z0-harness/hooks/, prices.tsv at .z0-harness/prices.tsv, settings from the real fragment, so the hook starts through the fragment's
# own command, `<venv python> -I -B -X pycache_prefix=... "<project>/.z0-harness/hooks/ledger.py"`). Costs tokens, so only with LIVE=1.
set -eu
[ "${LIVE:-}" = 1 ] || { echo skipped; exit 0; }
root=$(cd "$(dirname "$0")/../.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp" "${kit_base:-}"' EXIT
. "$root/test/live/_env.sh"; kit_home
mkdir -p "$tmp/.claude" "$tmp/.z0-harness/hooks"
cp "$root"/content/hooks/*.py "$tmp/.z0-harness/hooks/"
cp "$root/content/prices.tsv" "$tmp/.z0-harness/prices.tsv"
cp "$root/content/hooks/ledger.fragment.json" "$tmp/.claude/settings.json"   # the fragment is a settings file as it stands
cd "$tmp"
out=$(CLAUDE_PROJECT_DIR="$tmp" claude -p --model haiku --allowedTools Agent --output-format text \
  "Use the Agent tool exactly once, with subagent_type general-purpose and the prompt 'Reply with the single word ok. Use no tools.' Then reply with the single word done." </dev/null || true)
echo "$out"
n=$(awk 'END { print NR - 1 }' "$tmp/_z0-docs/ledger.tsv" 2>/dev/null || echo 0)
[ "$n" = 1 ] || { echo "live FAILED: expected exactly 1 ledger row, found $n" >&2; cat "$tmp/_z0-docs/ledger.tsv" "$tmp/.z0-harness/state/hooks.log" >&2 || true; exit 1; }
row=$(tail -n 1 "$tmp/_z0-docs/ledger.tsv")
input=$(printf %s "$row" | cut -f6)
[ "${input:-0}" -gt 0 ] || { echo "live FAILED: input is not above 0: $row" >&2; exit 1; }
role=$(printf %s "$row" | cut -f3)
[ -n "$role" ] && [ "$role" != "-" ] || { echo "live FAILED: role is empty or '-': $row" >&2; exit 1; }
# the row must equal usage.py run on the agent's own transcript (found by agent id under Claude Code's projects folder), and its units must equal
# input + f*cache_read + 1.25*write_5m + 2*write_1h + k*output with f and k of the model's row in prices.tsv (recomputed here, not by ledger.py)
aid=$(printf %s "$row" | cut -f4)
tr=$(find "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects" -name "agent-$aid.jsonl" 2>/dev/null | head -n 1)
[ -n "$tr" ] || { echo "live FAILED: no transcript for agent $aid" >&2; exit 1; }
kp="$HOME/.local/share/z0-harness/venv-3.12/bin/python"
"$kp" "$root/content/hooks/usage.py" "$tr" | "$kp" -c '
import json, sys
from fractions import Fraction as F
u = json.load(sys.stdin)
c = sys.argv[1].split("\t")
got = c[5:11]
want = [str(u[k]) for k in ("input", "cache_read", "write_5m", "write_1h", "output", "calls")]
assert got == want, "row numbers %s differ from usage.py %s" % (got, want)
assert c[4] == u["model"], (c[4], u["model"])
rows = {}
for ln in open(sys.argv[2]).read().splitlines()[1:]:
    p = ln.split("\t")
    rows.setdefault(p[0], (F(p[1]), F(p[2])))
cand = [n for n in rows if n != "*" and (u["model"] == n or u["model"].startswith(n + "-"))]
k, f = rows[max(cand, key=len)] if cand else rows["*"]
x = u["input"] + f * u["cache_read"] + F(5, 4) * u["write_5m"] + 2 * u["write_1h"] + k * u["output"]
assert int(x + F(1, 2)) == int(c[11]), "units %s, recomputed %s" % (c[11], x)
' "$row" "$tmp/.z0-harness/prices.tsv" || { echo "live FAILED: see above" >&2; exit 1; }
echo "live ok: event $(printf %s "$row" | cut -f13); role $role; row: $row"
