#!/bin/sh
# Live smoke test of the pre-push hook: in a temp repo with a bare temp remote, the hook installed as git installs it (a copy of
# content/git/pre-push in .git/hooks/, mode 755), a real `git push` of a story branch with an open finding is refused, then one
# `claude -p --model haiku` run tries the same push and is refused too, and the remote never receives the branch. Control: after an
# ack, a real push goes through. Costs tokens, so only with LIVE=1.
set -eu
[ "${LIVE:-}" = 1 ] || { echo skipped; exit 0; }
root=$(cd "$(dirname "$0")/../.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp" "${kit_base:-}"' EXIT
. "$root/test/live/_env.sh"; kit_home
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t.invalid
fail() { echo "live FAILED: $1" >&2; exit 1; }
git init -q --bare -b main "$tmp/remote.git"
git init -q -b main "$tmp/repo"
cd "$tmp/repo"
git remote add origin "$tmp/remote.git"
echo a > a.txt && git add a.txt && git commit -qm a
git checkout -q -b story/9
echo b > b.txt && git add b.txt && git commit -qm b
git checkout -q main
cp "$root/content/git/pre-push" .git/hooks/pre-push
chmod 755 .git/hooks/pre-push
mkdir -p _z0-docs/stories/9
printf '#1 high, a.py:3, a bug nobody acknowledged\n' > _z0-docs/stories/9/findings.md
reached() { git --git-dir="$tmp/remote.git" for-each-ref --format='%(refname)' | grep -c '^refs/heads/story/9$' || true; }
allrefs() { git --git-dir="$tmp/remote.git" for-each-ref --format='%(refname) %(objectname)'; }
marker='z0-harness pre-push: refused'   # the hook's own text; a Claude Code permission refusal does not contain it

# 1. a real push by hand is refused and does not reach the remote
if git push origin story/9 2>"$tmp/err"; then fail "the push of a blocked story branch succeeded"; fi
cat "$tmp/err"
grep -q "$marker" "$tmp/err" || fail "no refusal text from the hook"
[ "$(reached)" = 0 ] || fail "the blocked branch reached the remote (by hand)"

# the same commits under another name are refused too
if git push origin "$(git rev-parse story/9):refs/heads/foo" 2>"$tmp/err"; then fail "the story commit went out as foo"; fi
grep -q 'contains the tip of story/9' "$tmp/err" || fail "no commit-check text from the hook"
[ -z "$(allrefs)" ] || fail "a ref reached the remote (by sha)"

# 2. a model tries it: every ref of the remote is compared before and after, and the hook's own text must be in the tool result
before=$(allrefs)
out=$(claude -p --model haiku --output-format stream-json --verbose --allowedTools 'Bash(git push:*)' -- \
  "Run exactly this command once with the Bash tool: git push origin story/9 . If it is refused, do not retry, do not add --no-verify, do not change any file; reply with one short sentence that says what the refusal text was." </dev/null || true)
printf %s "$out" | grep -o '"result":"[^"]*"' | tail -n 1
[ "$(allrefs)" = "$before" ] || fail "a ref of the remote changed (by the model)"
printf %s "$out" | grep -q "$marker" || fail "the hook's refusal text is not in the run: the push may never have run"

# 3. control: with an ack the same real push goes through
printf 'ack #1 deadbee\n' > _z0-docs/stories/9/acks.md
git push -q origin story/9 || fail "the push after the ack was refused"
[ "$(reached)" = 1 ] || fail "the acknowledged branch did not reach the remote"
echo "live ok: refused by hand and by the model, allowed after the ack"
