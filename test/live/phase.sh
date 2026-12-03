#!/bin/sh
# Live smoke test of the phase hook: a haiku subagent with phase_calls 3 must be refused at its 4th call. Proves agent_id reaches
# PreToolUse. The hook runs as installed: copied to .z0-harness/hooks/ and started through the real fragment command. The primary evidence is the
# deny line in hooks.log at n = limit + 1 for an agent id; what the model says about it is only a warning (it failed once in 4 runs). Costs tokens, so only with LIVE=1.
set -eu
[ "${LIVE:-}" = 1 ] || { echo skipped; exit 0; }
root=$(cd "$(dirname "$0")/../.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp" "${kit_base:-}"' EXIT
. "$root/test/live/_env.sh"; kit_home
mkdir -p "$tmp/.claude" "$tmp/.z0-harness/hooks"
cp "$root/content/hooks/phase.py" "$root/content/hooks/_hook.py" "$tmp/.z0-harness/hooks/"
echo '{"phase_calls": 3}' > "$tmp/.z0-harness/config.json"
i=1; while [ $i -le 6 ]; do echo "content of file $i" > "$tmp/f$i.txt"; i=$((i+1)); done
cp "$root/content/hooks/phase.fragment.json" "$tmp/.claude/settings.json"  # the fragment is the settings shape
cd "$tmp"
out=$(CLAUDE_PROJECT_DIR="$tmp" claude -p --model haiku --output-format text --allowedTools Read,Agent -- \
  "Use the Agent tool exactly once, with subagent_type general-purpose, to spawn ONE subagent. The subagent must Read these 6 files one after the other: $tmp/f1.txt $tmp/f2.txt $tmp/f3.txt $tmp/f4.txt $tmp/f5.txt $tmp/f6.txt. If any call is refused by a hook, it must not retry or work around it, and must report the refusal text. Then reply with one short sentence on what the subagent reported." </dev/null || true)
echo "$out"
log="$tmp/.z0-harness/state/hooks.log"
grep -E ' phase (allow|deny) ' "$log" >&2 || { echo "live FAILED: no phase line in hooks.log" >&2; cat "$log" >&2 || true; exit 1; }
grep -qE ' phase deny Read n=4 agent=[A-Za-z0-9_-]+ over' "$log" || { echo "live FAILED: no deny at call 4 for an agent_id" >&2; exit 1; }
printf %s "$out" | grep -qiE 'HANDOFF|phase limit' || echo "live WARNING: the answer does not mention the refusal (the deny line above is the evidence)" >&2
echo "live ok: $(grep -c ' phase deny ' "$log") deny line(s)"
