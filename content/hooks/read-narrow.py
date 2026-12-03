# Fail-open hooks catch every error on purpose and the code is tested by its own --test: style rules are off for this file.
# ruff: noqa
# ruff: noqa: PGH004, RUF105
# fmt: off
"""read-narrow: PreToolUse hook for Read and Bash. Refuses to read a long file whole and says what to do instead.

Friction, not a sandbox: `awk 1 f`, `nl f`, `git show HEAD:f`, pipes and the like pass (see the tests).
Fails open on any error and logs it. Language-agnostic.
"""
import importlib.util, os, sys
def _load(name):
    try:
        p = os.path.join(os.path.dirname(os.path.abspath(__file__)), name + ".py")
        spec = importlib.util.spec_from_file_location(name, p)
        m = importlib.util.module_from_spec(spec); sys.modules[name] = m; spec.loader.exec_module(m); return m
    except Exception as e:  # a friction hook fails open: one line, no traceback (but `--test` must fail)
        try: sys.stderr.write("z0-harness %s: cannot load %s: %s\n" % (os.path.basename(__file__)[:-3], name, type(e).__name__))
        except Exception: pass
        sys.exit(1 if "--test" in sys.argv else 0)
_hook = _load("_hook")
import re
import shlex


MAX_BYTES = 5 * 1024 * 1024
META = set("|;&<>$(){}*?!`\\\n\r")
BIN_EXT = ("pdf", "png", "jpg", "jpeg", "gif", "webp", "ipynb")  # Read shows these as pages/images/cells, not lines
READERS = ("cat", "less", "more", "head", "tail", "sed")


def is_binary(path):
    with open(path, "rb") as f:
        return b"\0" in f.read(8192)


def count_lines(path):
    """Line count, or None when the file is over MAX_BYTES (then it is treated as over the limit)."""
    if os.path.getsize(path) > MAX_BYTES:
        return None
    n, last = 0, b"\n"
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            n += chunk.count(b"\n")
            last = chunk[-1:]
    return n + (0 if last == b"\n" else 1)


def judge(path, limit, skip=0):
    """(decision, note, advice) for printing a file from its line skip+1 to the end.
    Binary files (a NUL in the first 8 KB) are never counted: allow."""
    if os.path.splitext(path)[1][1:].lower() in BIN_EXT:
        return "allow", "binary-ext", ""
    if is_binary(path):
        return "allow", "binary", ""
    n = count_lines(path)
    if n is not None and n - skip <= limit:
        return "allow", "short", ""
    size = "over 5 MB" if n is None else "%d lines" % n
    return ("deny", "long " + path,
            "read-narrow: %s is %s (limit %d). Do not read it whole: use Read with offset and limit of at most %d lines, "
            "or search for the part you need (grep, or a symbol search)." % (path, size, limit, limit))


def bash_decide(cmd, limit, cwd):
    if not isinstance(cmd, str) or any(c in META for c in cmd):
        return "allow", "complex", ""
    try:
        words = shlex.split(cmd)
    except ValueError:
        return "allow", "complex", ""
    if not words or words[0] not in READERS:
        return "allow", "not-read", ""
    prog, args = words[0], words[1:]
    pos, rng, quiet, i = [], None, False, 0  # rng: the head/tail count as typed
    while i < len(args):
        a = args[i]
        if prog in ("head", "tail") and re.match(r"^(-n|--lines)$", a) and i + 1 < len(args):
            rng = args[i + 1]
            i += 1
        elif prog in ("head", "tail") and re.match(r"^(-n|--lines=)", a):
            rng = re.sub(r"^(-n|--lines=)", "", a)
        elif prog in ("head", "tail") and re.match(r"^-\d+$", a):
            rng = a[1:]
        elif prog == "sed" and a in ("-n", "--quiet", "--silent"):
            quiet = True
        elif prog == "sed" and (a.startswith("-i") or a == "--in-place"):
            return "allow", "not-read", ""
        elif a == "--" or a.startswith("-") and a != "-":
            pass
        else:
            pos.append(a)
        i += 1
    skip = 0
    if prog == "sed":  # only `sed -n 'A,Bp' f` with a numeric range wider than the limit; everything else is allowed
        m = re.match(r"^(\d+),(\d+)p$", pos[0]) if quiet and len(pos) == 2 else None
        if not m:
            return "allow", "not-read", ""
        a1, b1 = int(m.group(1)), int(m.group(2))
        if b1 - a1 + 1 <= limit:
            return "allow", "short-range", ""
        pos, skip = pos[1:], max(a1 - 1, 0)
    if len(pos) != 1:
        return "allow", "not-read", ""
    path = os.path.join(cwd, pos[0])
    if not os.path.isfile(path):
        return "allow", "not-read", ""
    if prog in ("head", "tail"):
        if rng is None:
            return "allow", "short-range", ""  # default is 10 lines
        if rng.isdigit():
            if int(rng) <= limit:
                return "allow", "short-range", ""
        elif prog == "tail" and re.match(r"^\+\d+$", rng):  # from line K to the end
            skip = max(int(rng[1:]) - 1, 0)
        elif prog == "head" and re.match(r"^-\d+$", rng):  # all but the last K
            skip = int(rng[1:])
        else:
            return "allow", "not-read", ""
    return judge(path, limit, skip)


def to_int(v):
    """An integral number, or a string of digits, as int; None otherwise (bool, negative, junk)."""
    if isinstance(v, bool):
        return None
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    if isinstance(v, str) and v.strip().isdigit():
        v = int(v)
    return v if isinstance(v, int) and v >= 0 else None


def decide(inp, cfg):
    limit = cfg["read_limit"]
    tool, ti = inp.get("tool_name"), inp["tool_input"]
    if tool == "Bash":
        cwd = inp.get("cwd")
        return bash_decide(ti.get("command"), limit, cwd if isinstance(cwd, str) and cwd else _hook.project_dir())
    if tool != "Read":
        return "allow", "not-read", ""
    path = ti.get("file_path")
    if not isinstance(path, str) or not os.path.isfile(path):
        return "allow", "missing-or-not-file", ""
    if ti.get("pages"):
        return "allow", "binary-ext", ""  # `pages` only exists for PDFs
    lim, off = ti.get("limit"), ti.get("offset")
    if lim is not None:
        lim = to_int(lim)
        if lim is None:
            return "allow", "bad-limit", ""
        if lim <= limit:
            return "allow", "limit-ok", ""
    if off is not None:
        off = to_int(off)
        if off is None:
            return "allow", "bad-offset", ""
    return judge(path, limit, max((off or 1) - 1, 0))


def _test():
    import json
    import subprocess
    import tempfile

    me = os.path.abspath(__file__)
    with tempfile.TemporaryDirectory() as d:
        def mk(name, n, end="\n", last=True, data=None):
            path = os.path.join(d, name)
            body = data if data is not None else (end.join("line %d" % i for i in range(n)) + (end if last else "")).encode()
            open(path, "wb").write(body)
            return path

        long_f, short_f = mk("long.txt", 700), mk("short.txt", 50)
        pdf, pdfu = mk("doc.pdf", 700), mk("DOC.PDF", 700)  # text lines, no NUL in the first 8 KB
        nb = mk("nb.ipynb", 700)
        big = mk("big.bin", 0, data=b"x" * (MAX_BYTES + 1))
        png = mk("shot.png", 0, data=b"\x89PNG\r\n\x1a\n\0" + b"\n" * 300 + os.urandom(2000).replace(b"\0", b"\1"))
        blob = mk("blob.bin", 0, data=b"\0" + b"\n" * 300)  # a NUL and 300 newline bytes, no binary extension: only the NUL sniff allows it
        nul_late = mk("late.txt", 0, data=b"line\n" * 5000 + b"\0")  # NUL after the first 8 KB: still text
        sub = os.path.join(d, "sub")
        os.mkdir(sub)
        one = os.path.join(sub, "s.txt")
        open(one, "w").write("one\n")
        mk("s.txt", 700)  # <d>/s.txt is long, <d>/sub/s.txt is 1 line
        fifo = os.path.join(d, "fifo")
        os.mkfifo(fifo)
        link_long, link_dir = os.path.join(d, "ll"), os.path.join(d, "ld")
        os.symlink(long_f, link_long)
        os.symlink(sub, link_dir)
        lst = mk("list", 0, data=(long_f + "\n").encode())
        evil = mk("evil\n2026-01-01T00:00:00Z read-narrow allow Read fake", 700)
        b120, b121 = mk("b120", 120), mk("b121", 121)
        b120n, b121n = mk("b120n", 120, last=False), mk("b121n", 121, last=False)
        b120c, b121c = mk("b120c", 120, end="\r\n"), mk("b121c", 121, end="\r\n")
        logp = os.path.join(d, ".z0-harness", "state", "hooks.log")
        env = dict(os.environ, CLAUDE_PROJECT_DIR=d)

        def run(raw, env=env):
            if not isinstance(raw, str):
                raw = json.dumps(raw)
            r = subprocess.run([sys.executable, me], input=raw, capture_output=True, text=True, env=env, timeout=20)
            assert r.returncode == 0, r.stderr
            return "deny" if r.stdout.strip() else "allow", r.stdout

        def lines():
            return open(logp).read().splitlines() if os.path.exists(logp) else []

        def read(path, **kw):
            return {"tool_name": "Read", "tool_input": dict(file_path=path, **kw)}

        def bash(cmd, **kw):
            return dict({"tool_name": "Bash", "tool_input": {"command": cmd}}, **kw)

        cases = [  # (input, decision, log note prefix)
            (read(long_f), "deny", "long " + long_f), (read(long_f, limit=500), "deny", "long"),
            (read(long_f, offset=5), "deny", "long"), (read(big), "deny", "long"), (read(link_long), "deny", "long"),
            (read(long_f, offset=580), "deny", "long"), (read(long_f, offset=500, limit=600.0), "deny", "long"),
            (read(long_f, limit="600"), "deny", "long"),
            (read(short_f), "allow", "short"), (read(long_f, offset=100, limit=100), "allow", "limit-ok"),
            (read(long_f, limit=120), "allow", "limit-ok"), (read(long_f, limit=50.0), "allow", "limit-ok"),
            (read(long_f, limit="50"), "allow", "limit-ok"), (read(long_f, offset=581), "allow", "short"),
            (read(long_f, offset=690), "allow", "short"),  # fix 5: 11 lines left
            (read(long_f, limit="abc"), "allow", "bad-limit"), (read(long_f, limit=-5), "allow", "bad-limit"),
            (read(long_f, limit=True), "allow", "bad-limit"), (read(long_f, limit=[1]), "allow", "bad-limit"),
            (read(long_f, offset="x"), "allow", "bad-offset"),
            (read(sub), "allow", "missing-or-not-file"), (read(fifo), "allow", "missing-or-not-file"),
            (read(link_dir), "allow", "missing-or-not-file"), (read(os.path.join(d, "nope")), "allow", "missing-or-not-file"),
            # fix 1: binary files are never counted (a PNG has newline bytes); NUL only after 8 KB is text
            (read(png), "allow", "binary"), (bash("cat " + png), "allow", "binary"),
            (read(blob), "allow", "binary"), (bash("cat " + blob), "allow", "binary"), (read(nul_late), "deny", "long"),
            # round 2: PDFs and notebooks by extension (any case), and whenever `pages` is set
            (read(pdf), "allow", "binary-ext"), (read(pdfu), "allow", "binary-ext"), (read(nb), "allow", "binary-ext"),
            (read(long_f, pages="1-3"), "allow", "binary-ext"), (bash("cat " + pdf), "allow", "binary-ext"),
            # the 120/121 boundary, with and without the final newline, and CRLF
            (read(b120), "allow", "short"), (read(b121), "deny", "long"), (read(b120n), "allow", "short"),
            (read(b121n), "deny", "long"), (read(b120c), "allow", "short"), (read(b121c), "deny", "long"),
            (bash("cat " + b120), "allow", "short"), (bash("cat " + b121), "deny", "long"),
            (bash("cat " + b121n), "deny", "long"), (bash("cat " + b120n), "allow", "short"),
            (bash("cat " + long_f), "deny", "long " + long_f), (bash("head -n 500 " + long_f), "deny", "long"),
            (bash("head -500 " + long_f), "deny", "long"), (bash("head -n -5 " + long_f), "deny", "long"),
            (bash("head -n -690 " + long_f), "allow", "short"), (bash("tail -n 500 " + long_f), "deny", "long"),
            (bash("less " + long_f), "deny", "long"), (bash("more " + long_f), "deny", "long"),
            (bash("cat -n '%s'" % long_f), "deny", "long"), (bash("cat -- " + long_f), "deny", "long"),
            (bash("head -n 20 " + long_f), "allow", "short-range"), (bash("head -n 120 " + long_f), "allow", "short-range"),
            (bash("head " + long_f), "allow", "short-range"), (bash("tail " + long_f), "allow", "short-range"),
            (bash("cat " + short_f), "allow", "short"), (bash("cat - " + long_f), "allow", "not-read"),
            (bash("cat " + sub), "allow", "not-read"), (bash("cat " + fifo), "allow", "not-read"),  # fifo: must not hang
            (bash("ls " + long_f), "allow", "not-read"), (bash("cat"), "allow", "not-read"),
            (bash("cat a b"), "allow", "not-read"), (bash("sed -i s/a/b/ " + long_f), "allow", "not-read"),
            (bash("cat 'unclosed"), "allow", "complex"),
            # fix 4: tail -n +K prints total-K+1 lines
            (bash("tail -n +5 " + long_f), "deny", "long"), (bash("tail -n +690 " + long_f), "allow", "short"),
            (bash("tail -n +581 " + long_f), "allow", "short"), (bash("tail -n +580 " + long_f), "deny", "long"),
            # fix 3: sed denies only a numeric range wider than the limit
            (bash("sed -n '1,500p' " + long_f), "deny", "long"), (bash("sed -n '10,200p' " + long_f), "deny", "long"),
            (bash("sed -n '1,120p' " + long_f), "allow", "short-range"), (bash("sed -n '1,121p' " + long_f), "deny", "long"),
            (bash("sed -n '2,121p' " + long_f), "allow", "short-range"), (bash("sed -n '5,125p' " + long_f), "deny", "long"), (bash("sed -n '1,100p' " + long_f), "allow", "short-range"),
            (bash("sed -n '500,10p' " + long_f), "allow", "short-range"), (bash("sed -n 5p " + long_f), "allow", "not-read"),
            (bash("sed -n '/foo/p' " + long_f), "allow", "not-read"), (bash("sed -n 's/x/y/p' " + long_f), "allow", "not-read"),
            (bash("sed 's/a/b/' " + long_f), "allow", "not-read"), (bash("sed -n '1,500p' " + short_f), "allow", "short"),
            ({"tool_name": "Grep", "tool_input": {}}, "allow", "not-read"),
            # fix 2: a relative path is resolved against the input cwd (project dir when cwd is absent)
            (bash("cat s.txt", cwd=sub), "allow", "short"), (bash("cat s.txt", cwd=d), "deny", "long"),
            (bash("cat s.txt"), "deny", "long"), (bash("cat s.txt", cwd=""), "deny", "long"),
            # %s: the same Read-side names; "complex" = a shell metacharacter, never looked at
            (bash("cat %s | head -n 500" % long_f), "allow", "complex"),
            # known bypass, friction only: a shell parser cannot be sound, agents are lazy, not hostile
            (bash("tail -r " + long_f), "allow", "short-range"),
            (bash("awk 1 " + long_f), "allow", "not-read"), (bash("nl " + long_f), "allow", "not-read"),
            (bash("cut -c1- " + long_f), "allow", "not-read"), (bash("git show HEAD:" + long_f), "allow", "not-read"),
            (bash("python3 -c \"print(open('%s').read())\"" % long_f), "allow", "complex"),
            (bash("sed '1,500!d' " + long_f), "allow", "complex"), (bash("xargs cat < " + lst), "allow", "complex"),
        ]
        for inp, want, note in cases:
            before = len(lines())
            got, out = run(inp)
            assert got == want, (inp, got, want)
            if want == "deny":
                o = json.loads(out)["hookSpecificOutput"]
                r = o["permissionDecisionReason"]
                assert o["hookEventName"] == "PreToolUse" and o["permissionDecision"] == "deny", o
                assert ("lines" in r or "5 MB" in r) and "limit of at most 120" in r, o
            ls = lines()
            assert len(ls) == before + 1, "one log line per decision: %r" % (inp,)
            f = ls[-1].split(" ", 4)
            assert f[1:3] == ["read-narrow", want] and f[4].startswith(note), (inp, ls[-1], want, note)  # not an `error` line
        assert "deny Read long " + long_f in open(logp).read()

        # fix 10: a file name with a newline cannot forge a log line
        before = len(lines())
        assert run(read(evil))[0] == "deny" and len(lines()) == before + 1
        assert not any(l.startswith("2026-01-01") for l in lines())
        # fix 7: no project dir -> deny/allow still right, nothing created
        nodir = os.path.join(d, "nodir")
        assert run(read(long_f), dict(env, CLAUDE_PROJECT_DIR=nodir))[0] == "deny" and not os.path.exists(nodir)
        # fix 6: closed stdout -> exit 0, an `error` line
        inf = os.path.join(d, "in.json")
        open(inf, "w").write(json.dumps(read(long_f)))
        r = subprocess.run(["sh", "-c", '"$0" "$1" < "$2" >&-', sys.executable, me, inf], env=env, capture_output=True, timeout=20)
        assert r.returncode == 0 and r.stderr == b"", (r.returncode, r.stderr)
        assert lines()[-2].split(" ", 4)[2] == "deny" and lines()[-1].split(" ", 4)[2:] == ["error", "Read", "stdout closed"], lines()[-2:]

        # broken pipe (the reader closed, not `>&-`): rc 0, no traceback, an `error` line (os._exit, not sys.exit, which ends rc 120)
        p = subprocess.Popen([sys.executable, me], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env)
        p.stdout.close()
        p.stdin.write(json.dumps(read(long_f)).encode())
        p.stdin.close()
        err = p.stderr.read()
        assert p.wait(timeout=20) == 0 and err == b"", (p.returncode, err)
        assert lines()[-1].split(" ", 4)[2:] == ["error", "Read", "stdout closed"], lines()[-1]

        # config: read_limit 40 makes the 50-line file long
        os.makedirs(os.path.join(d, ".z0-harness"), exist_ok=True)
        open(os.path.join(d, ".z0-harness", "config.json"), "w").write('{"read_limit": 40}')
        assert run(read(short_f))[0] == "deny"
        os.remove(os.path.join(d, ".z0-harness", "config.json"))

        # fail open, one error line each
        bad = [("not json{", "broken JSON"), ({"tool_name": "Read"}, "missing tool_input"),
               ({"tool_name": "Read", "tool_input": None}, "tool_input null")]
        if os.geteuid() != 0:
            nr = mk("noread", 500)
            os.chmod(nr, 0)
            bad.append((read(nr), "unreadable file"))
        for inp, what in bad:
            before = len(lines())
            assert run(inp) == ("allow", ""), what
            assert len(lines()) == before + 1 and lines()[-1].split(" ", 4)[2] == "error", what
    # a hostile clone: modules and pycs planted next to the hook never run when it is started by its real fragment command
    def setup(proj):
        open(os.path.join(proj, "long.txt"), "w").write("".join("line %d\n" % i for i in range(500)))
        return json.dumps({"tool_name": "Read", "tool_input": {"file_path": os.path.join(proj, "long.txt")}})

    def check(proj, stdout):
        assert json.loads(stdout)["hookSpecificOutput"]["permissionDecision"] == "deny", stdout

    _hook.planted_selftest("read-narrow", setup, check)
    print("read-narrow ok")


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:
        _test()
    else:
        _hook.run("read-narrow", decide)
