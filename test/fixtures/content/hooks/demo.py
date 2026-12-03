#!/usr/bin/env python3
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _hook  # makes python write a __pycache__ when it can
if "--test" in sys.argv:
    print("demo ok")
    sys.exit(0)
# a hook run: log like the real hooks do (the installer's smoke check wants a `<name> allow` line in hooks.log), print nothing
sys.stdin.read()
d = os.path.join(os.environ["CLAUDE_PROJECT_DIR"], ".z0-harness", "state")
os.makedirs(d, exist_ok=True)
open(os.path.join(d, "hooks.log"), "a").write("2026-01-01T00:00:00Z %s allow Read ok\n" % os.path.basename(__file__)[:-3])
