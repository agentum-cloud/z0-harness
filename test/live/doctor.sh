#!/bin/sh
# Live test of `doctor`: a real install in a temp project (temp HOME, shared venv made by the installer), then ONE real `claude -p --model haiku` call made by doctor itself.
# Costs tokens, so only with LIVE=1.
set -eu
[ "${LIVE:-}" = 1 ] || { echo skipped; exit 0; }
root=$(cd "$(dirname "$0")/../.." && pwd)
trap 'rm -rf "${kit_base:-}"' EXIT
. "$root/test/live/_env.sh"; kit_home
out=$(node "$root/bin/z0-harness.mjs" doctor --directory "$kit_base/repo") || { echo "$out" >&2; echo "live FAILED: doctor exited non-zero" >&2; exit 1; }
echo "$out"
echo "$out" | grep -q '^ok    live call: one claude -p --model haiku run in a temp project; read-narrow refused' || { echo "live FAILED: no ok live-call line" >&2; exit 1; }
! echo "$out" | grep -q '^\(FAILED\|warn\)' || { echo "live FAILED: a FAILED or warn line" >&2; exit 1; }
echo "live ok: doctor made one real haiku call and read-narrow refused the long read"
