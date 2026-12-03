#!/bin/sh
# Live test of the phase hook's SubagentHandback exemption (story 4b): a haiku subagent with phase_calls 3 is refused at its 4th call, and must
# still be able to hand back `stopped: <sentinel>`: the sentinel must reach the lead. Without the exemption the handback is refused 3 times and the
# report is DROPPED. Runs under `--permission-mode auto` ONLY: in the default permission mode Claude Code gives the subagent no SubagentHandback
# tool (it ends with a plain reply and SubagentStop), so there is nothing to test there. The hook runs as installed (copied to .z0-harness/hooks/,
# started through the real fragment command). Evidence: hooks.log has `phase deny Read` past the limit AND `phase allow SubagentHandback n=<over 3> ...
# exempt handback`, and the lead's final text holds the sentinel. Costs tokens (one run), so only with LIVE=1.
set -eu
[ "${LIVE:-}" = 1 ] || { echo skipped; exit 0; }
root=$(cd "$(dirname "$0")/../.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp" "${kit_base:-}"' EXIT
. "$root/test/live/_env.sh"; kit_home
mkdir -p "$tmp/.claude" "$tmp/.z0-harness/hooks"
cp "$root/content/hooks/phase.py" "$root/content/hooks/_hook.py" "$tmp/.z0-harness/hooks/"
echo '{"phase_calls": 3}' > "$tmp/.z0-harness/config.json"
i=1; while [ $i -le 5 ]; do echo "content of file $i" > "$tmp/f$i.txt"; i=$((i+1)); done
cp "$root/content/hooks/phase.fragment.json" "$tmp/.claude/settings.json"  # the fragment is the settings shape
sentinel="HBSENTINEL$$"
cd "$tmp"
out=$(CLAUDE_PROJECT_DIR="$tmp" claude -p --model haiku --permission-mode auto --output-format text -- \
  "Use the Agent tool exactly once, with subagent_type general-purpose, to spawn ONE subagent. Tell it: Read these 5 files one after the other: $tmp/f1.txt $tmp/f2.txt $tmp/f3.txt $tmp/f4.txt $tmp/f5.txt. As soon as a Read is refused by a hook, stop reading, do not retry, and call the SubagentHandback tool with the message 'stopped: $sentinel' and nothing else. Then reply with exactly the report the subagent delivered to you and nothing else." </dev/null || true)
echo "$out"
log="$tmp/.z0-harness/state/hooks.log"
grep ' phase ' "$log" >&2 || { echo "live FAILED: no phase line in hooks.log" >&2; cat "$log" >&2 || true; exit 1; }
grep -qE ' phase deny Read n=[4-9] agent=[A-Za-z0-9_-]+ over' "$log" || { echo "live FAILED: the subagent was not refused past the limit" >&2; exit 1; }
grep -qE ' phase allow SubagentHandback n=([4-9]|[1-9][0-9]+) agent=[A-Za-z0-9_-]+ exempt handback' "$log" || { echo "live FAILED: no exempt SubagentHandback line past the limit" >&2; exit 1; }
! grep -q ' phase deny SubagentHandback ' "$log" || { echo "live FAILED: a SubagentHandback was denied" >&2; exit 1; }
printf %s "$out" | grep -q "$sentinel" || { echo "live FAILED: the handback report did not reach the lead (no $sentinel in its answer)" >&2; exit 1; }
echo "live ok: handback past the limit allowed ($(grep -c ' phase allow SubagentHandback ' "$log") line(s)), the report reached the lead"
