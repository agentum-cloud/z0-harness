# Fail-open hooks catch every error on purpose and the code is tested by its own --test: style rules are off for this file.
# ruff: noqa
# ruff: noqa: PGH004, RUF105
# fmt: off
"""Shared helper of the z0-harness hooks. Python 3.12+, stdlib only.

Format checked against Claude Code's hooks reference, https://code.claude.com/docs/en/hooks
(sections "PreToolUse input" and "PreToolUse decision control"), 2026-11-30:
- stdin is one JSON object with tool_name and tool_input (Read: file_path, offset, limit; Bash: command);
- to refuse a call, print {"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny",
  "permissionDecisionReason": "..."}} and exit 0; exit 0 with no output means no decision.

Hooks here are friction, not a sandbox: any error fails open (exit 0) and is logged.
"""
import json
import os
import re
import stat
import sys
import tempfile
from datetime import datetime, timezone

DOCS = "_z0-docs"  # the folder of the process records: briefs, verdicts, handoffs, ledger (one constant)
DEFAULTS = {"read_limit": 120, "read_context": 40, "phase_exempt": ["Explore", "Plan"], "phase_calls": 40, "phase_context": 120000}
# stop-evidence (story 5): agent types a stop is never judged for (Claude Code's own read-only helpers)
DEFAULTS["stop_exempt"] = ["Explore", "Plan", "claude-code-guide", "statusline-setup", "fork", "web-fetch",
                           "codebase-memory", "codebase-memory-auditor", "codebase-memory-scout"]


def project_dir():
    return os.environ.get("CLAUDE_PROJECT_DIR") or os.getcwd()


def config():
    """Defaults, overridden by <project>/.z0-harness/config.json; a missing or invalid file gives the defaults."""
    cfg = dict(DEFAULTS)
    try:
        # a cloned repo may ship config.json as a symlink to /dev/zero or a FIFO: never follow, never block, read 64 KB at most
        fd = os.open(os.path.join(project_dir(), ".z0-harness", "config.json"),
                     os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0))
        try:
            if not stat.S_ISREG(os.fstat(fd).st_mode):
                return cfg
            raw = os.read(fd, 65537)
        finally:
            os.close(fd)
        if len(raw) > 65536:
            return cfg
        data = json.loads(raw.decode("utf-8"))
        for k in DEFAULTS:
            v = data.get(k)
            if isinstance(DEFAULTS[k], list):  # a list of short strings (an empty list is allowed: exempt nobody)
                if isinstance(v, list) and len(v) <= 50 and all(isinstance(x, str) and 0 < len(x) <= 64 for x in v):
                    cfg[k] = v
            elif isinstance(v, int) and not isinstance(v, bool) and v > 0:
                cfg[k] = v
    except Exception:
        pass
    return cfg


_CTRL = re.compile("[\x00-\x1f\x7f-\x9f\u2028\u2029]")


def _clean(x):
    return " ".join(_CTRL.sub(" ", str(x)).split())


def _state(sub=None):
    """Path of <project>/.z0-harness/state[/sub], created if missing; None when it must not be used: the project dir is
    missing, or a path part is a symlink / not a directory / leaves the project (a cloned repo must not make us write outside)."""
    base = project_dir()
    if not os.path.isdir(base):
        return None
    p = base
    for part in (".z0-harness", "state") + ((sub,) if sub else ()):
        p = os.path.join(p, part)
        try:
            os.mkdir(p)
        except FileExistsError:  # two hooks may race to create it; the lstat below still refuses a symlink
            pass
        if not stat.S_ISDIR(os.lstat(p).st_mode):  # lstat: a symlink is not a dir here
            return None
    root = os.path.realpath(base)
    return p if os.path.commonpath([root, os.path.realpath(p)]) == root else None


def _open_state(name, sub, flags):
    """fd of a regular file in the state dir (0600 when created), or None. O_NONBLOCK: a FIFO there must not block the open."""
    s = _state(sub)
    if s is None:
        return None
    fd = os.open(os.path.join(s, name), flags | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0), 0o600)
    if not stat.S_ISREG(os.fstat(fd).st_mode):
        os.close(fd)
        return None
    return fd


def safe_append(name, data, sub=None):
    """Append bytes to <state>[/sub]/name; returns the offset just after OUR bytes (the file size right after our write, not
    the size now: other hooks append in parallel and fstat would count their bytes too), None if skipped. Never raises."""
    try:
        fd = _open_state(name, sub, os.O_WRONLY | os.O_APPEND | os.O_CREAT)
        if fd is None:
            return None
        try:
            os.write(fd, data)  # one write: O_APPEND keeps concurrent lines whole
            return os.lseek(fd, 0, os.SEEK_CUR)  # an O_APPEND write leaves the offset at the end of our own bytes
        finally:
            os.close(fd)
    except Exception:
        return None


def safe_truncate(name, sub=None):
    """Empty an existing <state>[/sub]/name; True if done. Never raises."""
    try:
        fd = _open_state(name, sub, os.O_WRONLY)
        if fd is None:
            return False
        try:
            os.ftruncate(fd, 0)
            return True
        finally:
            os.close(fd)
    except Exception:
        return False


def log(hook, decision, tool, note=""):
    """Append `<utc iso> <hook> <allow|deny|error> <tool> <note>` to <project>/.z0-harness/state/hooks.log.
    Never raises. Skips silently when the project dir is missing, when `.z0-harness` or `state` is a symlink or leaves
    the project, or when hooks.log is a symlink (a cloned repo must not make the hook write outside the project).
    Control characters in every field are replaced by a space: one decision is exactly one line."""
    ts = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    line = "%s %s %s %s %s\n" % (ts, _clean(hook), _clean(decision), _clean(tool or "-") or "-", _clean(note))
    safe_append("hooks.log", line.encode("utf-8", "replace"))


def emit(reason):
    """Print the deny JSON; False if stdout is closed or broken."""
    try:
        print(json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse",
                                                 "permissionDecision": "deny",
                                                 "permissionDecisionReason": reason}}))
        sys.stdout.flush()
        return True
    except Exception:
        return False


def _exit0(ok=True):
    if not ok:
        os._exit(0)  # a normal exit would try to flush the broken stdout again and may end with code 120
    sys.exit(0)


def deny(reason):
    """Never raises: exit 0 whatever happens to stdout."""
    _exit0(emit(reason))


def allow():
    sys.exit(0)


def run(hook, decide):
    """Read stdin, call decide(input, config) -> (decision, note, reason), log it, then deny or allow.
    Any exception: log `error`, allow."""
    tool = "-"
    try:
        inp = json.load(sys.stdin)
        tool = inp.get("tool_name") or "-"
        decision, note, reason = decide(inp, config())
    except Exception as e:
        log(hook, "error", tool, "%s: %s" % (type(e).__name__, e))
        allow()
    log(hook, decision, tool, note)
    if decision == "deny" and not emit(reason):
        log(hook, "error", tool, "stdout closed")
        _exit0(False)
    allow()


# The one shape of every hook command in the fragments (story 16): -I drops the script's folder and the environment from the import path, -B writes
# no pyc, and an unusable pycache_prefix makes python READ no pyc either (a planted __pycache__/*.pyc of a clone would run, even under -I -B).
VENV_PY = '"$HOME/.local/share/z0-harness/venv-3.12/bin/python"'  # the kit's own Python 3.12, one venv per user (story 22): never the user's python3
HOOK_CMD = VENV_PY + ' -I -B -X pycache_prefix=/dev/null/z0-harness-none "${CLAUDE_PROJECT_DIR}/.z0-harness/hooks/%s.py"'
PLANTED = ("json", "shlex", "re", "datetime", "fractions", "tempfile", "stat", "sitecustomize", "usercustomize")


def planted_selftest(name, setup, check):
    """Self-test of hook `name` against a hostile clone, run through the REAL fragment command. A temp project gets the installed layout (the hook and
    its siblings in .z0-harness/hooks/) and, next to them, modules named like standard library ones (json, shlex, a `re/` package, sitecustomize ...)
    and a __pycache__/_hook|usage|no-skip.*.pyc of each kind (unchecked-hash, checked-hash with the true source hash, ordinary mtime) that each write a marker
    file when they run. The hook must still work (setup(proj) -> stdin text; check(proj, stdout) asserts the result) and no marker may appear. Two
    controls prove the plants are live: without -I a planted module runs, without the pycache_prefix the planted pyc runs.
    Also asserts that the fragment file next to the hook, when there is one, holds exactly HOOK_CMD for this hook."""
    import marshal
    import shlex
    import shutil
    import struct
    import subprocess
    import importlib.util as iu
    here = os.path.dirname(os.path.abspath(__file__))
    cmd = HOOK_CMD % name
    frag = os.path.join(here, name + ".fragment.json")
    if os.path.exists(frag):
        cmds = [h["command"] for g in json.load(open(frag))["hooks"].values() for x in g for h in x["hooks"]]
        assert cmds and all(c == cmd for c in cmds), cmds
    path = ' "${CLAUDE_PROJECT_DIR}/.z0-harness/hooks/%s.py"' % name
    weak_a, weak_b = VENV_PY + " -B" + path, VENV_PY + " -I -B" + path  # the controls: no isolation, and isolation without the pycache_prefix
    sh = lambda c: c.replace(VENV_PY, shlex.quote(sys.executable), 1)  # the interpreter under test, the rest of the command as shipped
    evil = lambda root, tag: "open(%r, 'w').close()\n" % os.path.join(root, "m", tag)

    def build(root, kind):
        hd = os.path.join(root, "p", ".z0-harness", "hooks")
        os.makedirs(hd)
        os.makedirs(os.path.join(root, "m"))
        for f in ("_hook.py", "usage.py", "no-skip.py", name + ".py"):
            if os.path.exists(os.path.join(here, f)):
                shutil.copy(os.path.join(here, f), hd)
        for m in PLANTED:
            if m == "re":
                os.mkdir(os.path.join(hd, "re"))
            open(os.path.join(hd, "re", "__init__.py") if m == "re" else os.path.join(hd, m + ".py"), "w").write(evil(root, m))
        if kind:
            os.mkdir(os.path.join(hd, "__pycache__"))
            for m in ("_hook", "usage", "no-skip"):
                p = os.path.join(hd, m + ".py")
                if not os.path.exists(p):
                    continue
                src, st = open(p, "rb").read(), os.stat(p)
                if kind == "mtime":
                    head = struct.pack("<II", int(st.st_mtime) & 0xFFFFFFFF, st.st_size & 0xFFFFFFFF)
                    flags = 0
                else:
                    head = iu.source_hash(src)  # the TRUE hash of the source: only the code is evil
                    flags = 1 if kind == "unchecked" else 3
                pyc = iu.MAGIC_NUMBER + struct.pack("<I", flags) + head + marshal.dumps(compile(evil(root, "pyc-" + m), m + ".py", "exec"))
                open(os.path.join(hd, "__pycache__", "%s.%s.pyc" % (m, sys.implementation.cache_tag)), "wb").write(pyc)
        return os.path.join(root, "p"), hd

    def go(root, kind, command):
        proj, hd = build(root, kind)
        env = {k: v for k, v in os.environ.items() if not k.startswith("PYTHON")}
        env["CLAUDE_PROJECT_DIR"] = proj
        stdin = setup(proj)
        r = subprocess.run(sh(command), shell=True, input=stdin, capture_output=True, text=True, timeout=60, env=env, cwd=proj)
        return r, sorted(os.listdir(os.path.join(root, "m"))), proj, hd

    for kind in (None, "unchecked", "checked", "mtime"):
        with tempfile.TemporaryDirectory() as root:
            r, marks, proj, hd = go(root, kind, cmd)
            assert r.returncode == 0 and r.stderr == "" and marks == [], (name, kind, r.returncode, r.stderr, marks)
            check(proj, r.stdout)
            assert kind or not os.path.exists(os.path.join(hd, "__pycache__")), "the hook wrote a __pycache__"
        if kind and sys.implementation.cache_tag:
            with tempfile.TemporaryDirectory() as root:  # control: -I -B alone still loads the planted pyc
                assert "pyc-_hook" in go(root, kind, weak_b)[1], (name, kind, "the planted pyc is not live")
    with tempfile.TemporaryDirectory() as root:  # control: without -I the folder of the script comes first and a planted module runs
        # which one runs first depends on the interpreter (on some builds importlib.util pulls in typing, which imports the planted `re/` and dies before
        # json is imported), so any plant counts; the shipped command above already asserts that NONE of them ran
        live = go(root, None, weak_a)[1]
        assert live and set(live) <= set(PLANTED), (name, "no planted module is live", live)
    # the hook must not put its own folder on sys.path: run it in-process (runpy, same flags) and look at sys.path once it has finished
    with tempfile.TemporaryDirectory() as root:
        proj, hd = build(root, None)
        code = ("import os, runpy, sys\np = sys.argv[1]\nsys.argv = [p]\ntry:\n    runpy.run_path(p, run_name='__main__')\nexcept SystemExit:\n    pass\n"
                "d = os.path.realpath(os.path.dirname(p))\nassert all(os.path.realpath(x or '.') != d for x in sys.path), sys.path\n")
        env = {k: v for k, v in os.environ.items() if not k.startswith("PYTHON")}
        env["CLAUDE_PROJECT_DIR"] = proj
        r = subprocess.run([sys.executable, "-I", "-B", "-X", "pycache_prefix=/dev/null/z0-harness-none", "-c", code, os.path.join(hd, name + ".py")],
                           input=setup(proj), capture_output=True, text=True, timeout=60, env=env, cwd=proj)
        assert r.returncode == 0 and r.stderr == "" and os.listdir(os.path.join(root, "m")) == [], (name, "the hooks folder is on sys.path", r.stderr)
    # a sibling that cannot be loaded: ONE stderr line, exit 0, no traceback (and exit 1 under --test, which is the installer's check)
    siblings = [f for f in ("_hook.py", "usage.py") if os.path.exists(os.path.join(here, f)) and (f == "_hook.py" or name == "ledger")]
    for f in siblings:
        for how in ("missing", "syntax", "directory", "unreadable"):
            if how == "unreadable" and hasattr(os, "geteuid") and os.geteuid() == 0:
                continue
            with tempfile.TemporaryDirectory() as root:
                proj, hd = build(root, None)
                p = os.path.join(hd, f)
                os.unlink(p)
                if how == "syntax":
                    open(p, "w").write("def (:\n")
                elif how == "directory":
                    os.mkdir(p)
                elif how == "unreadable":
                    open(p, "w").write("x = 1\n")
                    os.chmod(p, 0)
                env = {k: v for k, v in os.environ.items() if not k.startswith("PYTHON")}
                env["CLAUDE_PROJECT_DIR"] = proj
                stdin = "{}"
                r = subprocess.run(sh(cmd), shell=True, input=stdin, capture_output=True, text=True, timeout=60, env=env, cwd=proj)
                lines = r.stderr.splitlines()
                assert r.returncode == 0 and r.stdout == "" and len(lines) == 1 and "Traceback" not in r.stderr, (name, f, how, r.returncode, r.stderr)
                assert re.fullmatch(r"z0-harness %s: cannot load %s: \w+" % (re.escape(name), re.escape(f[:-3])), lines[0]), lines
                t = subprocess.run([sys.executable, "-I", "-B", os.path.join(hd, name + ".py"), "--test"], capture_output=True, text=True, timeout=60, env=env, cwd=proj)
                assert t.returncode == 1 and "Traceback" not in t.stderr, (name, f, how, "--test must fail", t.returncode, t.stderr)


def _test():
    import io
    import contextlib
    with tempfile.TemporaryDirectory() as d:
        os.environ["CLAUDE_PROJECT_DIR"] = d
        assert project_dir() == d
        assert config() == DEFAULTS and config() is not DEFAULTS, "missing config -> defaults"
        assert DEFAULTS["phase_calls"] == 40 and DEFAULTS["phase_context"] == 120000 and DEFAULTS["phase_exempt"] == ["Explore", "Plan"]
        os.makedirs(os.path.join(d, ".z0-harness"))
        cfgp = os.path.join(d, ".z0-harness", "config.json")
        for bad in ("{not json", "[]", '{"read_limit": "x"}', '{"read_limit": -3}', '{"read_limit": true}',
                    '{"read_limit": 0}', '{"phase_calls": 0}', '{"phase_context": -1}', '{"phase_exempt": "Explore"}',
                    '{"phase_exempt": [1]}', '{"phase_exempt": [""]}', '{"phase_exempt": ["' + "x" * 65 + '"]}',
                    '{"phase_exempt": ["a"' + ', "a"' * 50 + "]}"):
            open(cfgp, "w").write(bad)
            assert config() == DEFAULTS, bad  # read_limit 0 would deny every file: rejected
        open(cfgp, "w").write('{"read_limit": 40, "phase_calls": 3, "phase_exempt": ["Explore"]}')
        assert config()["read_limit"] == 40 and config()["phase_calls"] == 3 and config()["phase_exempt"] == ["Explore"]
        open(cfgp, "w").write('{"phase_exempt": [1], "phase_calls": 3}')  # one bad key must not drop the keys after it
        assert config()["phase_exempt"] == ["Explore", "Plan"] and config()["phase_calls"] == 3
        open(cfgp, "w").write('{"phase_exempt": []}')
        assert config()["phase_exempt"] == []  # an empty list is valid: exempt nobody
        del os.environ["CLAUDE_PROJECT_DIR"]
        assert project_dir() == os.getcwd()
        os.environ["CLAUDE_PROJECT_DIR"] = d
        # log: one line, folder created, newlines in the note flattened
        log("h", "allow", "Read", "a\nb")
        lines = open(os.path.join(d, ".z0-harness", "state", "hooks.log")).read().splitlines()
        assert len(lines) == 1 and lines[0].endswith(" h allow Read a b"), lines
        assert lines[0][4] == "-" and lines[0][10] == "T" and lines[0].split()[0].endswith("Z")
        # deny prints the documented JSON and exits 0; allow exits 0 silently
        out = io.StringIO()
        try:
            with contextlib.redirect_stdout(out):
                deny("why")
            raise AssertionError("deny must exit")
        except SystemExit as e:
            assert e.code == 0
        o = json.loads(out.getvalue())["hookSpecificOutput"]
        assert o == {"hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": "why"}
        try:
            allow()
        except SystemExit as e:
            assert e.code == 0
    # a log failure never breaks the hook: the project dir is a file, so the folder cannot be made
    with tempfile.NamedTemporaryFile() as f:
        os.environ["CLAUDE_PROJECT_DIR"] = f.name
        log("h", "allow", "Read", "x")
    import subprocess
    here = os.path.abspath(__file__)
    load = "import importlib.util as u; s = u.spec_from_file_location('_hook', %r); _hook = u.module_from_spec(s); s.loader.exec_module(_hook); " % here
    code = 'import sys; ' + load + "sys.stdout = None; _hook.deny('x')"
    r = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, timeout=20)
    assert r.returncode == 0 and r.stderr == "", (r.returncode, r.stderr)
    # fix 7: no project dir -> nothing is created, nothing raised
    with tempfile.TemporaryDirectory() as d:
        os.environ["CLAUDE_PROJECT_DIR"] = os.path.join(d, "nodir")
        log("h", "allow", "Read", "x")
        assert os.listdir(d) == []
    # fix 10: a clone must not make the hook write outside the project
    with tempfile.TemporaryDirectory() as d, tempfile.TemporaryDirectory() as out:
        proj = os.path.join(d, "p")
        os.mkdir(proj)
        os.environ["CLAUDE_PROJECT_DIR"] = proj
        victim = os.path.join(out, "victim")
        open(victim, "w").write("keep\n")
        os.symlink(out, os.path.join(proj, ".z0-harness"))  # symlinked .z0-harness
        log("h", "allow", "Read", "x")
        assert os.listdir(out) == ["victim"] and open(victim).read() == "keep\n"
        os.unlink(os.path.join(proj, ".z0-harness"))
        os.makedirs(os.path.join(proj, ".z0-harness"))
        os.symlink(out, os.path.join(proj, ".z0-harness", "state"))  # symlinked state
        log("h", "allow", "Read", "x")
        assert os.listdir(out) == ["victim"] and open(victim).read() == "keep\n"
        os.unlink(os.path.join(proj, ".z0-harness", "state"))
        os.mkdir(os.path.join(proj, ".z0-harness", "state"))
        os.symlink(victim, os.path.join(proj, ".z0-harness", "state", "hooks.log"))  # symlinked hooks.log
        log("h", "allow", "Read", "x")
        assert open(victim).read() == "keep\n"
        os.unlink(os.path.join(proj, ".z0-harness", "state", "hooks.log"))
        # control characters in every field: still one line, mode 0600
        log("h\nfake", "allow\r", "T\x1b[31m\u2028x\u2029", "n\n2026-01-01T00:00:00Z h deny Read injected\x00")
        lp = os.path.join(proj, ".z0-harness", "state", "hooks.log")
        got = open(lp).read()
        assert got.count("\n") == 1 and "\x1b" not in got and "\x00" not in got and got.endswith("injected\n"), repr(got)
        assert "\u2028" not in got and "\u2029" not in got, repr(got)  # U+2028/U+2029 show a fake line in an editor; pins the outcome (str.split in _clean removes them too)
        assert stat.S_IMODE(os.stat(lp).st_mode) == 0o600
    # round 2: config.json and hooks.log as FIFO / device / huge file: no hang, no memory eaten, defaults / no log
    def probe(proj, code):
        r = subprocess.run([sys.executable, "-c", "import sys; " + load + code],
                           capture_output=True, text=True, timeout=10, env=dict(os.environ, CLAUDE_PROJECT_DIR=proj))
        assert r.returncode == 0 and r.stderr == "", (r.returncode, r.stderr)
        return r.stdout.strip()

    with tempfile.TemporaryDirectory() as proj:
        zd = os.path.join(proj, ".z0-harness")
        os.makedirs(os.path.join(zd, "state"))
        cj = os.path.join(zd, "config.json")
        for target in ("/dev/zero", os.path.join(proj, "fifo")):
            if target != "/dev/zero":
                os.mkfifo(target)
            os.symlink(target, cj)
            assert probe(proj, "print(_hook.config()['read_limit'])") == "120", target
            os.unlink(cj)
        os.mkfifo(cj)  # a FIFO itself, not a symlink
        assert probe(proj, "print(_hook.config()['read_limit'])") == "120"
        os.unlink(cj)
        open(cj, "w").write(json.dumps({"read_limit": 40, "pad": "x" * 70000}))
        assert probe(proj, "print(_hook.config()['read_limit'])") == "120", "over 64 KB -> defaults"
        open(cj, "w").write('{"read_limit": 40}')
        assert probe(proj, "print(_hook.config()['read_limit'])") == "40", "a normal config still works"
        lp = os.path.join(zd, "state", "hooks.log")
        os.mkfifo(lp)  # no reader: the open must not block
        probe(proj, "_hook.log('h', 'allow', 'Read', 'x')")
        rd = os.open(lp, os.O_RDONLY | os.O_NONBLOCK)  # with a reader: the open succeeds, the fstat refuses
        probe(proj, "_hook.log('h', 'allow', 'Read', 'x')")
        try:
            assert os.read(rd, 100) == b"", "nothing may be written to a FIFO"
        except BlockingIOError:
            pass
        os.close(rd)
    # round 3: the read of config.json is bounded to 65537 bytes (a regular file of 200 KB of blanks after a valid object)
    with tempfile.TemporaryDirectory() as proj:
        os.makedirs(os.path.join(proj, ".z0-harness"))
        open(os.path.join(proj, ".z0-harness", "config.json"), "w").write('{"read_limit": 40}' + " " * 200000)
        os.environ["CLAUDE_PROJECT_DIR"] = proj
        sizes, real_read = [], os.read
        os.read = lambda fd, n: (sizes.append(n), real_read(fd, n))[1]
        try:
            assert config() == DEFAULTS
        finally:
            os.read = real_read
        assert sizes and max(sizes) <= 65537, sizes
    # round 3: two hooks race to create `state`: the loser's mkdir raises FileExistsError and its line must not be lost
    with tempfile.TemporaryDirectory() as proj:
        os.environ["CLAUDE_PROJECT_DIR"] = proj
        real_mkdir = os.mkdir

        def racing_mkdir(p, *a):
            real_mkdir(p, *a)  # the other hook got there first
            real_mkdir(p, *a)  # FileExistsError for us
        os.mkdir = racing_mkdir
        try:
            log("h", "allow", "Read", "raced")
        finally:
            os.mkdir = real_mkdir
        assert open(os.path.join(proj, ".z0-harness", "state", "hooks.log")).read().endswith(" h allow Read raced\n")
        # parallel appenders: the returned count is the position after OUR write, whatever others appended meanwhile
        fp = os.path.join(proj, ".z0-harness", "state", "calls", "foreign")
        real_write = os.write

        def write_then_foreign(fd, data):
            n = real_write(fd, data)
            ffd = os.open(fp, os.O_WRONLY | os.O_APPEND)
            real_write(ffd, b"FFF")  # another hook appends between our write and our read of the position
            os.close(ffd)
            return n
        os.write = write_then_foreign
        try:
            assert [safe_append("foreign", b"x", "calls") for _ in range(3)] == [1, 5, 9]  # 1; +3 foreign +1 own; ...
        finally:
            os.write = real_write
        os.remove(fp)
        for rnd in range(10):  # 40 real processes released together: the counts are exactly 1..40, each once
            tgt = "par%d" % rnd
            go_r, go_w = os.pipe()
            res_r, res_w = os.pipe()
            pids = []
            for _ in range(40):
                pid = os.fork()
                if pid == 0:
                    try:
                        os.close(go_w)  # else the children would hold the start signal open for each other
                        os.close(res_r)
                        os.read(go_r, 1)  # blocks until the parent closes go_w
                        os.write(res_w, b"%d\n" % safe_append(tgt, b"x", "calls"))
                    finally:
                        os._exit(0)
                pids.append(pid)
            os.close(go_r)
            os.close(res_w)
            os.close(go_w)
            got = b""
            while True:
                chunk = os.read(res_r, 4096)
                if not chunk:
                    break
                got += chunk
            os.close(res_r)
            for pid in pids:
                os.waitpid(pid, 0)
            assert sorted(int(x) for x in got.split()) == list(range(1, 41)), (rnd, sorted(got.split()))
        # safe_append: sub dir, size = bytes so far, symlinked sub dir or file is not written through, truncate empties
        assert safe_append("c", b"x", "calls") == 1 and safe_append("c", b"x", "calls") == 2
        assert safe_truncate("c", "calls") and safe_append("c", b"x", "calls") == 1
        assert not safe_truncate("nope", "calls") and not os.path.exists(os.path.join(proj, ".z0-harness", "state", "calls", "nope"))
        with tempfile.TemporaryDirectory() as out:
            real = os.path.join(proj, ".z0-harness", "state", "calls")
            os.rename(real, real + "-old")
            os.symlink(out, real)
            assert safe_append("c", b"x", "calls") is None and not safe_truncate("c", "calls") and os.listdir(out) == []
            os.unlink(real)
            os.mkdir(real)
            os.symlink(os.path.join(out, "v"), os.path.join(real, "c"))
            assert safe_append("c", b"x", "calls") is None and os.listdir(out) == []
            os.unlink(os.path.join(real, "c"))
            os.mkfifo(os.path.join(real, "c"))
            assert safe_append("c", b"x", "calls") is None and not safe_truncate("c", "calls")
    print("_hook ok")


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:
        _test()
    else:
        sys.exit("_hook.py is a helper; run with --test")
