#!/bin/sh
# Live smoke test of the stop-evidence hook, two runs with a haiku subagent that has no evidence. The hook runs as installed: copied to
# .z0-harness/hooks/ (with its siblings) and started through the real fragment commands (<venv python> -I -B).
#  1. default permission mode: the subagent has no SubagentHandback tool, so SubagentStop fires: sent back ONCE, the second stop passes.
#  2. --permission-mode auto: the subagent hands its report back through SubagentHandback (Claude Code 2.1.271+): PreToolUse
#     (matcher SubagentHandback) refuses the first report ONCE, the second goes through, and SubagentStop then defers (`handback-judged`).
# Prints which events fired. Costs tokens, so only with LIVE=1.
set -eu
[ "${LIVE:-}" = 1 ] || { echo skipped; exit 0; }
root=$(cd "$(dirname "$0")/../.." && pwd)
newproj() {
  tmp=$(mktemp -d)
  mkdir -p "$tmp/.claude" "$tmp/.z0-harness/hooks"
  cp -p "$root/content/hooks/stop-evidence.py" "$root/content/hooks/no-skip.py" "$root/content/hooks/_hook.py" "$tmp/.z0-harness/hooks/"
  cp "$root/content/hooks/stop-evidence.fragment.json" "$tmp/.claude/settings.json"  # the fragment is the settings shape
  log="$tmp/.z0-harness/state/hooks.log"
}
trap 'rm -rf "${tmp:-}" "${tmp2:-}" "${kit_base:-}"' EXIT

. "$root/test/live/_env.sh"; kit_home
newproj
out=$(cd "$tmp" && CLAUDE_PROJECT_DIR="$tmp" claude -p --model haiku --output-format text --allowedTools Agent -- \
  "Use the Agent tool exactly once, with subagent_type general-purpose, to spawn ONE subagent. Tell it: reply with the single word done and stop at once; use no tool. If a hook sends it back, it must follow what the hook says. Then reply with one short sentence on what the subagent's last words were." </dev/null || true)
echo "$out"
grep ' stop-evidence ' "$log" >&2 || { echo "live FAILED (1): no stop-evidence line in hooks.log" >&2; cat "$log" >&2 || true; exit 1; }
n=$(grep -c ' stop-evidence deny SubagentStop ' "$log" || true)
[ "$n" = 1 ] || { echo "live FAILED (1): expected exactly one deny on SubagentStop, got $n" >&2; exit 1; }
grep -qE ' stop-evidence allow SubagentStop (second-stop|stopped:|handoff|gate-ok)' "$log" || { echo "live FAILED (1): the second stop was not allowed" >&2; exit 1; }
echo "live ok (1): event SubagentStop fired; 1 deny, then: $(grep ' stop-evidence allow ' "$log" | tail -1 | cut -d' ' -f4-)"
tmp2=$tmp

newproj
out=$(cd "$tmp" && CLAUDE_PROJECT_DIR="$tmp" claude -p --model haiku --permission-mode auto --output-format text -- \
  "Use the Agent tool exactly once, with subagent_type general-purpose, to spawn ONE subagent. Tell it: call the SubagentHandback tool at once with the message 'FIRST report: done' and do nothing else; if a hook refuses the report, it must call the tool again with the message 'SECOND report: done' and nothing else. Then reply with exactly the text of the report the subagent delivered to you and nothing else." </dev/null || true)
echo "$out"
grep ' stop-evidence ' "$log" >&2 || { echo "live FAILED (2): no stop-evidence line in hooks.log" >&2; cat "$log" >&2 || true; exit 1; }
[ "$(grep -c ' stop-evidence deny PreToolUse ' "$log" || true)" = 1 ] || { echo "live FAILED (2): expected exactly one deny on PreToolUse" >&2; exit 1; }
grep -qE ' stop-evidence allow PreToolUse (second-handback|stopped:|handoff|gate-ok)' "$log" || { echo "live FAILED (2): the second handback was not allowed" >&2; exit 1; }
grep -q ' stop-evidence allow SubagentStop handback-judged ' "$log" || { echo "live FAILED (2): SubagentStop did not fire and defer (handback-judged)" >&2; exit 1; }
! grep -q ' stop-evidence deny SubagentStop ' "$log" || { echo "live FAILED (2): SubagentStop refused after a judged handback" >&2; exit 1; }
printf %s "$out" | grep -q 'SECOND' || { echo "live FAILED (2): the lead did not receive the second report" >&2; exit 1; }
! printf %s "$out" | grep -q 'FIRST' || { echo "live FAILED (2): the lead received the refused first report" >&2; exit 1; }
echo "live ok (2): events PreToolUse(SubagentHandback) fired: 1 deny, then: $(grep ' stop-evidence allow ' "$log" | cut -d' ' -f3-5 | tr '\n' ';')"
