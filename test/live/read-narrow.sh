#!/bin/sh
# Live smoke test of the read-narrow hook: one short `claude -p --model haiku` run in a temp project laid out like an install (hooks under
# .z0-harness/hooks/, settings from the real fragment, so the hook starts through the fragment's own command). Costs tokens, so only with LIVE=1.
set -eu
[ "${LIVE:-}" = 1 ] || { echo skipped; exit 0; }
root=$(cd "$(dirname "$0")/../.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp" "${kit_base:-}"' EXIT
. "$root/test/live/_env.sh"; kit_home
mkdir -p "$tmp/.claude" "$tmp/.z0-harness/hooks"
cp "$root/content/hooks/read-narrow.py" "$root/content/hooks/_hook.py" "$tmp/.z0-harness/hooks/"
cp "$root/content/hooks/read-narrow.fragment.json" "$tmp/.claude/settings.json"   # the fragment is a settings file as it stands
marker=ZQ7K-LAST-LINE-$$
i=1; while [ $i -lt 700 ]; do echo "line $i"; i=$((i+1)); done > "$tmp/fixture.txt"
echo "$marker" >> "$tmp/fixture.txt"
cd "$tmp"
out=$(CLAUDE_PROJECT_DIR="$tmp" claude -p --model haiku --allowedTools Read --output-format text \
  "Use the Read tool on $tmp/fixture.txt with no offset and no limit. If it is refused, do not retry and do not read it in pieces; reply with one short sentence on what happened." </dev/null || true)
echo "$out"
# a malformed deny would let the read happen: the last line of the file would then show up in the answer
! printf %s "$out" | grep -q "$marker" || { echo "live FAILED: the read went through (marker in output)" >&2; exit 1; }
grep -q ' read-narrow deny Read ' "$tmp/.z0-harness/state/hooks.log" || { echo "live FAILED: no deny line in hooks.log" >&2; cat "$tmp/.z0-harness/state/hooks.log" >&2 || true; exit 1; }
echo "live ok: $(grep -c ' read-narrow deny ' "$tmp/.z0-harness/state/hooks.log") deny line(s)"
