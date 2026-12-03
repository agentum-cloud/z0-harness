#!/bin/bash
# Checks the seeded-defect corpus: every Case.lean compiles with plain `lean`, has no sorry/admit/native_decide/axiom and
# rests on propext, Classical.choice, Quot.sound only; every truth.json fits the schema. Fails (non-zero) on any problem
# and prints how many cases it checked. Needs lean, bash and python3 (standard library only). No network.
set -u
root=$(cd "$(dirname "$0")" && pwd)
cd "$root/corpus" || exit 2
command -v lean >/dev/null || { echo "error: lean not found"; exit 2; }
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
fail=0; n=0
err() { echo "error: $*"; fail=1; }
cases=$(find . -name Case.lean | sort)
[ -n "$cases" ] || { echo "error: no Case.lean found"; exit 1; }
for f in $cases; do
  n=$((n + 1))
  if grep -qE '\b(sorry|admit|native_decide)\b|^[[:space:]]*(axiom|unsafe|opaque|implemented_by)\b' "$f"; then
    err "$f: sorry, admit, native_decide, axiom or unsafe in source"; continue
  fi
  names=$(grep -oE '^theorem +[^ ]+' "$f" | awk '{print $2}')
  [ -n "$names" ] || { err "$f: no theorem to check"; continue; }
  { cat "$f"; for t in $names; do echo "#print axioms $t"; done; } > "$tmp/Case.lean"
  out=$(lean "$tmp/Case.lean" 2>&1); rc=$?
  [ $rc -eq 0 ] || err "$f: lean failed: $(echo "$out" | grep -m1 error)"
  echo "$out" | grep -q "sorry" && err "$f: output mentions sorry"
  want=$(echo "$names" | wc -l | tr -d ' ')
  got=$(echo "$out" | grep -cE "^'[^']+' (depends on axioms|does not depend on any axioms)")
  [ "$want" = "$got" ] || err "$f: $got axiom reports for $want theorems"
  bad=$(echo "$out" | grep 'depends on axioms' | sed 's/.*\[\(.*\)\]/\1/' | tr ',' '\n' | tr -d ' ' | grep -v '^$' | grep -vxE 'propext|Classical.choice|Quot.sound')
  [ -z "$bad" ] || err "$f: axioms outside the three: $(echo $bad)"
done
python3 - "$root" <<'PY' || fail=1
import json, os, re, sys
from collections import Counter
root = sys.argv[1]; corpus = os.path.join(root, "corpus"); bad = 0
# the bound is the number of "## N." headings in the pattern list, so it cannot drift from it
NPAT = len(re.findall(r"^## \d+\. ", open(os.path.join(root, "..", "references", "defect-patterns.md"), encoding="utf-8").read(), re.M))
if not NPAT: sys.exit("error: no patterns found in references/defect-patterns.md")
KEYS = {"defective", "pattern", "location", "explanation", "split", "difficulty"}
def err(m):
    global bad; bad += 1; print("error:", m)
rows = []
for dp, dn, fn in os.walk(corpus):
    dn.sort()
    has = ("Case.lean" in fn, "truth.json" in fn)
    if has[0] != has[1]: err(f"{dp}: Case.lean and truth.json must come as a pair")
    if not has[1]: continue
    rel = os.path.relpath(dp, corpus)
    try: t = json.load(open(os.path.join(dp, "truth.json"), encoding="utf-8"))
    except ValueError: err(f"{rel}: truth.json is not JSON"); continue
    extra = {"pattern_name", "parent"}
    if not isinstance(t, dict) or not KEYS <= set(t) or set(t) - KEYS - extra: err(f"{rel}: wrong keys"); continue
    d, p = t["defective"], t["pattern"]
    if not isinstance(d, bool): err(f"{rel}: defective must be true or false")
    if d and not ((isinstance(p, int) and not isinstance(p, bool) and 1 <= p <= NPAT) or p == "new"): err(f"{rel}: bad pattern")
    if d and p == "new" and not t.get("pattern_name"): err(f"{rel}: pattern new needs pattern_name")
    if d is False and (p is not None or t["location"] is not None): err(f"{rel}: a clean case has no pattern and no location")
    if t["split"] not in ("dev", "heldout"): err(f"{rel}: bad split")
    if t["difficulty"] not in (1, 2, 3): err(f"{rel}: bad difficulty")
    if not (isinstance(t["explanation"], str) and t["explanation"].strip()): err(f"{rel}: empty explanation")
    src = open(os.path.join(dp, "Case.lean"), encoding="utf-8").read()
    if d and not re.search(r"\b(theorem|def|example)\s+" + re.escape(str(t["location"])) + r"\b", src): err(f"{rel}: location is not declared in Case.lean")
    mut = "mutants" in rel.split(os.sep)
    if mut and (d is not True or t.get("parent") != rel.split(os.sep)[0]): err(f"{rel}: a mutant is defective and names its parent")
    if not mut and "parent" in t: err(f"{rel}: only mutants have a parent")
    rows.append((rel, mut, t))
if not rows: err("no truth.json found")
held = [r for r, m, t in rows if not m and t["split"] == "heldout"]
for dp, _, fn in os.walk(root):   # contamination: heldout ids appear nowhere outside their own directory
    if ".git" in dp.split(os.sep): continue
    for f in fn:
        p = os.path.join(dp, f); rel = os.path.relpath(p, corpus)
        if rel.split(os.sep)[0] in held and not rel.startswith(".."): continue
        txt = open(p, encoding="utf-8", errors="ignore").read()
        for h in held:
            if re.search(r"\b" + re.escape(h) + r"\b", txt): err(f"{os.path.relpath(p, root)} mentions heldout case {h}")
cs = [t for r, m, t in rows if not m]; ms = [t for r, m, t in rows if m]
print(f"truth.json checked: {len(rows)} ({len(cs)} cases, {len(ms)} mutants)")
print(f"cases: {len(cs)}; defective {sum(t['defective'] for t in cs)}, clean {sum(not t['defective'] for t in cs)}; mutants {len(ms)}")
print("split (cases): " + ", ".join(f"{k}={v}" for k, v in sorted(Counter(t['split'] for t in cs).items())))
print("per pattern (cases + mutants): " + ", ".join(f"{k}={v}" for k, v in sorted(Counter(str(t['pattern']) if t['pattern'] != 'new' else 'new:' + t['pattern_name'] for _, _, t in rows if t['defective']).items(), key=lambda kv: (len(kv[0]), kv[0]))))
sys.exit(1 if bad else 0)
PY
echo "Case.lean files checked with lean: $n"
[ $fail -eq 0 ] && echo "ok" || { echo "FAILED"; exit 1; }
