#!/bin/sh
# Live test of `cache` + `cache-check` with the REAL claude, once, in a temp project (two cache-check haiku calls and one subagent run). Costs tokens: only with LIVE=1.
# Installs the kit into the temp project, runs `cache 1h --plan api` (both keys), then `cache-check`: the main line is measured by the live claude -p call; the
# subagent line needs a subagent transcript written after the change, so one small subagent task runs first. The temp project is the only thing written.
set -eu
[ "${LIVE:-}" = 1 ] || { echo skipped; exit 0; }
root=$(cd "$(dirname "$0")/../.." && pwd)
tmp=$(cd "$(mktemp -d)" && pwd -P)
trap 'rm -rf "$tmp" "${kit_base:-}"' EXIT
. "$root/test/live/_env.sh"; kit_home
case "$tmp" in "$HOME"/.claude*|"") echo "live FAILED: refusing to run in $tmp" >&2; exit 1 ;; esac
# the user's own settings must be byte-identical afterwards (claude needs its login, so HOME stays; only the temp project is ever written by us)
mine() { cksum "$real_home/.claude/settings.json" "$real_home/.claude/settings.local.json" 2>/dev/null || echo none; }
before=$(mine)
cd "$tmp"
git init -q -b main && git read-tree --empty
node "$root/bin/z0-harness.mjs" install -t claude-code -y --directory "$tmp" >/dev/null
node "$root/bin/z0-harness.mjs" cache 1h --plan api --directory "$tmp"
CLAUDE_PROJECT_DIR="$tmp" claude -p --model haiku --output-format text --allowedTools Read,Agent -- \
  "Use the Agent tool exactly once, with subagent_type general-purpose, to spawn ONE subagent that reads README-none.txt if it exists and answers in one word. Then reply: done." </dev/null >/dev/null || true
node "$root/bin/z0-harness.mjs" cache-check --directory "$tmp" || { echo "live FAILED: cache-check" >&2; exit 1; }
# the same project with FORCE_PROMPT_CACHING_5M planted in its settings.json: the live call (outside the project) still writes 1 h, so only the override check can fail it
cp .claude/settings.json "$tmp/settings.keep"
node -e 'const f=".claude/settings.json",fs=require("fs"),s=JSON.parse(fs.readFileSync(f));s.env={FORCE_PROMPT_CACHING_5M:"1"};fs.writeFileSync(f,JSON.stringify(s,null,2)+"\n")'
if out=$(node "$root/bin/z0-harness.mjs" cache-check --directory "$tmp"); then printf '%s\n' "$out"; echo "live FAILED: cache-check passed with FORCE_PROMPT_CACHING_5M planted" >&2; exit 1; fi
printf '%s\n' "$out"
printf %s "$out" | grep -q '^FAILED: override: FORCE_PROMPT_CACHING_5M (set in .claude/settings.json)' || { echo "live FAILED: the failure does not name the override" >&2; exit 1; }
cp "$tmp/settings.keep" .claude/settings.json
node "$root/bin/z0-harness.mjs" uninstall --directory "$tmp" >/dev/null
if grep -qs CacheTtl "$tmp/.claude/settings.local.json"; then echo "live FAILED: keys not restored" >&2; exit 1; fi
[ "$(mine)" = "$before" ] || { echo "live FAILED: the user's settings changed" >&2; exit 1; }
echo "live ok"
