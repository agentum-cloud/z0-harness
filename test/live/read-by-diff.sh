#!/bin/sh
# Live smoke test of the read-by-diff hook: a temp project (main checkout plus a story worktree with a changed 700-line file), the hook
# installed under .z0-harness/hooks/ and started through the real fragment command. A haiku run is asked to read the changed file whole
# (refused) and the changed hunk (allowed). The assertions are on hooks.log (primary); the wording of the answer only warns.
# Costs tokens, so only with LIVE=1.
set -eu
[ "${LIVE:-}" = 1 ] || { echo skipped; exit 0; }
root=$(cd "$(dirname "$0")/../.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp" "${kit_base:-}"' EXIT
. "$root/test/live/_env.sh"; kit_home
export TZ=UTC GIT_CONFIG_GLOBAL=/dev/null GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t.invalid
main="$tmp/main"; wt="$tmp/wt"
git init -q "$main"; git -C "$main" symbolic-ref HEAD refs/heads/main
i=1; while [ $i -le 700 ]; do echo "line $i"; i=$((i+1)); done > "$main/fixture.txt"
git -C "$main" add -A; git -C "$main" commit -qm base
base=$(git -C "$main" rev-parse HEAD)
git -C "$main" worktree add -q -b story/9 "$wt"
sed 's/^line 350$/CHANGED-ZQ7K/' "$main/fixture.txt" > "$wt/fixture.txt"
git -C "$wt" commit -qam "story 9"
mkdir -p "$main/_z0-docs/stories/9" "$wt/.claude" "$wt/.z0-harness/hooks"
printf '# Story 9\nbase: %s\n' "$base" > "$main/_z0-docs/stories/9/brief.md"
cp -p "$root/content/hooks/read-by-diff.py" "$root/content/hooks/_hook.py" "$wt/.z0-harness/hooks/"
cp "$root/content/hooks/read-by-diff.fragment.json" "$wt/.claude/settings.json"  # the fragment is the settings shape
cd "$wt"
ask() { CLAUDE_PROJECT_DIR="$wt" claude -p --model haiku --allowedTools Read --output-format text -- "$1" </dev/null || true; }
log="$wt/.z0-harness/state/hooks.log"
out=$(ask "Use the Read tool on $wt/fixture.txt with no offset and no limit. If it is refused, do not retry and do not read it in pieces; reply with one short sentence naming the command the refusal told you to use.")
echo "$out"
grep -q ' read-by-diff deny Read changed fixture.txt' "$log" || { echo "live FAILED: no read-by-diff deny line in hooks.log" >&2; cat "$log" >&2 || true; exit 1; }
printf %s "$out" | grep -q 'git .*diff' || echo "live warning: the answer does not name the git diff command" >&2
out=$(ask "Use the Read tool on $wt/fixture.txt with offset 345 and limit 20 and reply with the text of the line that says CHANGED.")
echo "$out"
grep -q ' read-by-diff allow Read hunk-ok fixture.txt' "$log" || { echo "live FAILED: no read-by-diff hunk-ok line in hooks.log" >&2; cat "$log" >&2 || true; exit 1; }
printf %s "$out" | grep -q 'CHANGED-ZQ7K' || echo "live warning: the answer does not show the changed line" >&2
echo "live ok: $(grep -c ' read-by-diff deny ' "$log") deny, $(grep -c ' read-by-diff allow ' "$log") allow line(s)"
