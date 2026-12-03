# Fail-open hooks catch every error on purpose and the code is tested by its own --test: style rules are off for this file.
# ruff: noqa
# ruff: noqa: PGH004, RUF105
# fmt: off
"""read-by-diff: PreToolUse hook for Read and Bash. On a story branch, a file the story CHANGED (a committed diff against the `base:`
of its brief) is not read whole: the call is refused with the git command that shows the change, and Read is allowed with an offset
and limit that touch a changed range. Friction, not a sandbox: it stops the habit, not a determined agent. Fails OPEN: any doubt or
error allows (an `error` line in hooks.log). Python 3.12+, stdlib only.

Decisions (each one is tested; the log note is the first word)
- no-story    the file's work tree is not on a branch matching `story_branch` (config, default story/{id}), the main worktree is not a
              plain layout, _z0-docs/stories/<id>/brief.md of the MAIN worktree has no `base: <7-40 hex>` line, git fails (unknown base,
              dubious ownership, missing object in a partial clone), or the file is outside the work tree.
- exempt      HANDOFF*.md anywhere, and everything under _z0-docs/, .claude/, .z0-harness/: the process files are read whole.
- unchanged   the file has no committed diff against the base: not affected (the 120-line cap of read-narrow still applies).
- added       the story added the file (its diff is the whole file): read it whole. Also a RENAMED file (diff without renames: it is an
              added file at its new name). deleted / binary / mode-only: nothing to read by diff, allowed.
- hunk-ok     a range (Read offset+limit, `head -n N`, `tail -n N`, `sed -n 'a,bp'`) that touches a changed range of the new file
              (`@@ -a,b +c,d @@` of the diff with no context lines; a pure deletion counts as the two lines around it), each
              widened by `read_context` lines (config, default 40) on both sides. A read that stays inside the changed ranges is never
              "whole": a one-line file, or a file the story rewrote, is its own diff.
- peek        any range of at most 10 lines, anywhere (to find the line to edit).
- base-not-ancestor  `base:` is a commit but not an ancestor of the story branch: the diff against it would show what the default
              branch changed, so nothing is refused.
- deny        the whole file (no range, or a range covering all of it) unless the changed ranges are all of it, or a range of more than
              10 lines that is farther than `read_context` lines from every changed range.
Documented limits: uncommitted edits are not known (a file with only uncommitted changes is allowed; committed hunks are used even if
the file has moved on); a merge of the default branch into the story makes its changes count as changed against the base, exactly as
`git diff <base>...story/<id>` shows them; `awk`, `nl`, `git show`, pipes and the like pass.
Git safety: only `rev-parse` and `diff-tree` (objects, never the work tree) in a clean environment that cannot reach a transport or run
a program named by the repository. Nothing is opened except regular files (O_NOFOLLOW, O_NONBLOCK, fstat).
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
DOCS = _hook.DOCS

import json  # noqa: E402
import re  # noqa: E402
import shlex  # noqa: E402
import stat  # noqa: E402
import subprocess  # noqa: E402

TIMEOUT = 10  # seconds per git call
CAP = 1 << 20  # bytes of git output read; more means "allow"
MAX_BYTES = 5 * 1024 * 1024  # a work-tree file over this is never counted
ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*")  # a story id; fullmatch only
BASE = re.compile(r"^base: ([0-9a-fA-F]{7,40})[ \t]*\r?$", re.M)
HUNK = re.compile(r"^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@")
META = set("|;&<>$(){}*?!`\\\n\r")
EXEMPT_DIRS = (DOCS, ".claude", ".z0-harness", ".git")


def git(args, cwd):
    """(exit code, stdout text) of a git command that cannot run a program named by the repository: a fresh environment (no inherited
    GIT_*, no user or system config), core.fsmonitor and core.hooksPath off, no lazy fetch (a missing object in a partial clone must
    not start core.sshCommand or an uploadpack), every transport refused, no replace refs, literal pathspecs, and an index that does not
    exist: with a missing blob git would otherwise read the up-to-date WORK TREE file instead of the object. Callers use only
    rev-parse and diff-tree with --no-ext-diff --no-textconv. Raises on a timeout, a missing git, or output over CAP: the caller allows."""
    import threading
    env = {"PATH": os.environ.get("PATH") or "/usr/bin:/bin", "LC_ALL": "C", "GIT_CONFIG_GLOBAL": "/dev/null",
           "GIT_CONFIG_SYSTEM": "/dev/null", "GIT_CONFIG_NOSYSTEM": "1", "GIT_TERMINAL_PROMPT": "0", "GIT_OPTIONAL_LOCKS": "0",
           "GIT_NO_LAZY_FETCH": "1", "GIT_NO_REPLACE_OBJECTS": "1", "GIT_ALLOW_PROTOCOL": "z0-harness-none", "GIT_LITERAL_PATHSPECS": "1",
           "GIT_INDEX_FILE": "/z0-harness-none-index"}
    p = subprocess.Popen(["git", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "protocol.allow=never"] + list(args),
                         cwd=cwd, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, start_new_session=True)

    def kill():  # the whole group: a child that kept the pipe open must not keep the read waiting
        try:
            os.killpg(p.pid, 9)
        except OSError:
            pass
    fired = []
    timer = threading.Timer(TIMEOUT, lambda: (fired.append(1), kill()))  # a blocked read cannot time out by itself: killing ends it
    timer.start()
    try:
        out = p.stdout.read(CAP + 1)
        if len(out) > CAP:
            raise RuntimeError("git output over %d bytes" % CAP)
        rc = p.wait()
        if fired:
            raise RuntimeError("git timed out after %d s" % TIMEOUT)
    finally:
        timer.cancel()
        if p.poll() is None:
            kill()
        p.stdout.close()
        p.wait()
    return rc, out.decode("utf-8", "replace")


def read_small(path, limit):
    """Bytes of a regular file of at most `limit` bytes, else None. Never follows a final link, never blocks on a FIFO."""
    fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0))
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            return None
        raw = os.read(fd, limit + 1)
        return raw if len(raw) <= limit else None
    finally:
        os.close(fd)


def count_lines(path):
    """Lines of a regular file, or None (not regular, over MAX_BYTES, unreadable)."""
    try:
        fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0))
    except OSError:
        return None
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode) or os.fstat(fd).st_size > MAX_BYTES:
            return None
        n, last = 0, b"\n"
        while True:
            c = os.read(fd, 65536)
            if not c:
                return n + (0 if last == b"\n" else 1)
            n += c.count(b"\n")
            last = c[-1:]
    except OSError:
        return None
    finally:
        os.close(fd)


def story_pattern():
    """Regex of the story branch: `story_branch` of <project>/.z0-harness/config.json (one `{id}`), else `story/{id}`."""
    v = "story/{id}"
    try:
        x = json.loads(read_small(os.path.join(_hook.project_dir(), ".z0-harness", "config.json"), 65536).decode("utf-8")).get("story_branch")
        if isinstance(x, str) and x.count("{id}") == 1 and len(x) <= 200 and not _hook._CTRL.search(x):
            v = x
    except Exception:
        pass
    pre, post = v.split("{id}")
    return re.compile(re.escape(pre) + "(" + ID.pattern + ")" + re.escape(post))


def main_worktree(cwd):
    """The main worktree of the repository around cwd when its layout is plainly normal, else None (v0.1: the common git dir is named
    `.git`, is not bare, has an index file, and its work tree is its parent, seen from the main checkout and from every linked worktree;
    bare, submodule, --separate-git-dir, core.worktree elsewhere, any failed probe: None). Same rule as content/git/pre-push."""
    rc, out = git(["rev-parse", "--path-format=absolute", "--git-common-dir"], cwd)
    d = out.rstrip("\n")
    if rc or not os.path.isabs(d) or os.path.basename(d) != ".git":
        return None
    top = os.path.dirname(d)
    if git(["--git-dir=" + d, "rev-parse", "--is-bare-repository"], top)[1].strip() != "false" or not os.path.isfile(os.path.join(d, "index")):
        return None
    same = lambda a, b: os.path.realpath(a.rstrip("\n")) == os.path.realpath(b)  # noqa: E731
    rc, t = git(["--git-dir=" + d, "rev-parse", "--show-toplevel"], top)
    if rc or not same(t, top):
        return None
    if same(git(["rev-parse", "--absolute-git-dir"], cwd)[1], d):  # the main checkout: the toplevel git finds must be the parent too
        rc, t = git(["rev-parse", "--show-toplevel"], cwd)
        if rc or not same(t, top):
            return None
    return top


def judge(path, start, end, cwd, ctx):
    """(decision, note, reason) for reading lines start..end (end None: to the end) of the file `path`."""
    try:
        real = os.path.realpath(path)
        if not stat.S_ISREG(os.stat(real).st_mode):
            return "allow", "missing-or-not-file", ""
    except OSError:
        return "allow", "missing-or-not-file", ""
    here = os.path.dirname(real)
    rc, out = git(["rev-parse", "--show-toplevel", "--symbolic-full-name", "HEAD"], here)
    f = out.split("\n")
    if rc or len(f) != 3:
        return "allow", "no-story", ""
    branch = f[1][len("refs/heads/"):]  # detached: "HEAD", which no story pattern matches
    m = story_pattern().fullmatch(branch)
    if not m:
        return "allow", "no-story", ""
    sid, top = m.group(1), os.path.realpath(f[0])
    rel = os.path.relpath(real, top)
    parts = rel.split(os.sep)
    if parts[0] == ".." or rel == ".":
        return "allow", "no-story outside the work tree", ""
    if parts[0] in EXEMPT_DIRS or (parts[-1].startswith("HANDOFF") and parts[-1].endswith(".md")):
        return "allow", "exempt " + rel, ""
    main = main_worktree(here)
    brief = None
    if main:
        try:
            brief = read_small(os.path.join(main, DOCS, "stories", sid, "brief.md"), 1 << 20)
        except OSError:
            pass
    b = BASE.search(brief.decode("utf-8", "replace")) if brief else None
    if not b:
        return "allow", "no-story no base for " + sid, ""
    base = b.group(1)
    rc = git(["merge-base", "--is-ancestor", base, "HEAD"], top)[0]
    if rc == 1:
        return "allow", "base-not-ancestor " + base, ""
    if rc:
        return "allow", "no-story git failed for base " + base, ""
    rc, out = git(["diff-tree", "-r", "-p", "--no-ext-diff", "--no-textconv", "--no-renames", "--no-color", "-U0", base, "HEAD", "--", rel], top)
    if rc:
        return "allow", "no-story git failed for base " + base, ""
    hunks = []
    for line in out.split("\n"):  # content lines start with + - space or backslash, so these markers are headers
        if line.startswith("new file mode"):
            return "allow", "added " + rel, ""
        if line.startswith(("deleted file mode", "Binary files", "GIT binary patch")):
            return "allow", ("deleted " if line.startswith("d") else "binary ") + rel, ""
        h = HUNK.match(line)
        if h:
            c, d = int(h.group(1)), 1 if h.group(2) is None else int(h.group(2))
            hunks.append((c, c + d - 1) if d else (max(c, 1), c + 1))  # a pure deletion: the two lines around the gap
    if not out.strip():
        return "allow", "unchanged " + rel, ""
    if not hunks:
        return "allow", "mode-only " + rel, ""
    if end is not None and end - start < 10:
        return "allow", "peek " + rel, ""
    total = count_lines(real)
    covers = start <= 1 and (end is None or (total is not None and end >= total))
    whole = covers and not (total is not None and any(s <= 1 and e >= total for s, e in hunks))  # the diff may BE the file
    if not whole and any(start <= e + ctx and (end is None or end >= s - ctx) for s, e in hunks):
        return "allow", "hunk-ok " + rel, ""
    ranges = ", ".join("%d-%d" % h if h[0] != h[1] else str(h[0]) for h in hunks[:8]) + (", ..." if len(hunks) > 8 else "")
    cmd = "git %sdiff %s...%s -- %s" % ("" if os.path.realpath(cwd) == top else "-C %s " % shlex.quote(top), base, shlex.quote(branch), shlex.quote(rel))
    what = "was changed by story %s: do not read it whole" % sid if whole else "lines %d-%s are more than %d lines from every changed range" % (start, end or "end", ctx)
    return ("deny", "changed " + rel,
            "read-by-diff: %s %s. Read the change by diff: `%s`, then Read with offset and limit around a changed range "
            "(lines of the new file: %s; a read within %d lines of one, or of at most 10 lines, is allowed)."
            % (_hook._clean(rel), what, _hook._clean(cmd), ranges, ctx))


def bash_read(cmd, cwd):
    """(path, start, end) of a plain read of ONE file by cat, head, tail or `sed -n 'a,bp'` (end None: to the end), else None.
    Anything with a shell metacharacter, an unknown option or another shape is not looked at."""
    if not isinstance(cmd, str) or any(c in META for c in cmd):
        return None
    try:
        w = shlex.split(cmd)
    except ValueError:
        return None
    if not w or w[0] not in ("cat", "head", "tail", "sed"):
        return None
    prog, a, pos, n, quiet, i = w[0], w[1:], [], None, False, 0
    while i < len(a):
        x = a[i]
        if x == "--":
            pos += a[i + 1:]
            break
        if prog in ("head", "tail") and x in ("-n", "--lines") and i + 1 < len(a):
            n, i = a[i + 1], i + 1
        elif prog in ("head", "tail") and (x.startswith("--lines=") or re.match(r"^-n.", x) or re.match(r"^-\d+$", x)):
            n = x[8:] if x.startswith("--lines=") else x[2:] if x.startswith("-n") else x[1:]
        elif prog == "sed" and x in ("-n", "--quiet", "--silent"):
            quiet = True
        elif prog == "cat" and x.startswith("-") and x != "-":
            pass  # display options only
        elif x.startswith("-") and x != "-":
            return None
        else:
            pos.append(x)
        i += 1
    rng = None
    if prog == "sed":
        m = re.match(r"^(\d+)(?:,(\d+))?p$", pos[0]) if quiet and len(pos) == 2 else None
        if not m or int(m.group(1)) < 1:
            return None
        a1, b1 = int(m.group(1)), m.group(2)
        rng, pos = (a1, max(a1, int(b1 or a1))), pos[1:]
    if len(pos) != 1:
        return None
    path = os.path.join(cwd, pos[0])
    if prog == "head":
        n = "10" if n is None else n
        rng = (1, int(n)) if n.isdigit() and int(n) > 0 else (1, None) if re.match(r"^-\d+$", n) else None  # head -n -K: all but the last K
    elif prog == "tail":
        n = "10" if n is None else n
        total = count_lines(os.path.realpath(path)) if n.isdigit() else None
        rng = ((max(total - int(n) + 1, 1), total) if total and int(n) > 0 else None) if n.isdigit() else \
            (int(n[1:]), None) if re.match(r"^\+[1-9]\d*$", n) else None
    elif prog == "cat":
        rng = (1, None)
    return (path,) + rng if rng else None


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
    tool, ti = inp.get("tool_name"), inp["tool_input"]
    cwd = inp.get("cwd")
    cwd = cwd if isinstance(cwd, str) and cwd else _hook.project_dir()
    if tool == "Bash":
        r = bash_read(ti.get("command"), cwd)
        return judge(r[0], r[1], r[2], cwd, cfg["read_context"]) if r else ("allow", "not-read", "")
    path = ti.get("file_path")
    if tool != "Read" or not isinstance(path, str) or ti.get("pages"):
        return "allow", "not-read", ""
    off, lim = ti.get("offset"), ti.get("limit")
    off = 1 if off is None else to_int(off)
    lim = None if lim is None else to_int(lim)
    if off is None or lim == 0 or (ti.get("limit") is not None and lim is None):
        return "allow", "bad-range", ""
    start = max(off, 1)
    return judge(os.path.join(cwd, path), start, None if lim is None else start + lim - 1, cwd, cfg["read_context"])


def _test():
    import shutil
    import tempfile
    import time

    me = os.path.abspath(__file__)
    here = os.path.dirname(me)
    ENV = {"PATH": os.environ.get("PATH", ""), "HOME": "/nonexistent", "GIT_CONFIG_GLOBAL": "/dev/null", "GIT_CONFIG_NOSYSTEM": "1",
           "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@t.invalid", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@t.invalid"}

    def g(cwd, *a, **kw):
        r = subprocess.run(["git"] + list(a), cwd=cwd, env=ENV, capture_output=True, text=True, timeout=30)
        assert kw.get("fail") or r.returncode == 0, (a, r.stderr)
        return r.stdout.strip()

    def put(path, data):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        open(path, "wb").write(data if isinstance(data, bytes) else data.encode())

    def nl(n, tag="line"):
        return "".join("%s %d\n" % (tag, i) for i in range(1, n + 1))

    def fixture(root):
        """root/main (branch main, one base commit) and root/wt (branch story/9, one story commit); the brief of story 9 is in main."""
        main, wt = os.path.join(root, "main"), os.path.join(root, "wt")
        g(root, "init", "-q", "main")
        g(main, "symbolic-ref", "HEAD", "refs/heads/main")
        for name in ("big.txt", "same.txt", "mode.sh", "gone.txt", "bi*", "sub/deep.txt", "a b.txt", "ev\nil.txt", "HANDOFF.md",
                     "sub/HANDOFF-review.md", "_z0-docs/notes.md", ".claude/x.md", "a;b.txt"):
            put(os.path.join(main, name), nl(700 if name in ("big.txt", "same.txt", "mode.sh") else 60))
        put(os.path.join(main, "old.txt"), nl(300))
        for name, n in (("one.txt", 1), ("two.txt", 2), ("rew.txt", 60), ("rew2.txt", 60), ("tail.txt", 60)):
            put(os.path.join(main, name), nl(n, "v1"))
        put(os.path.join(main, "pic.bin"), b"\0base\n" + b"x" * 100)
        g(main, "add", "-A")
        g(main, "commit", "-qm", "base")
        base = g(main, "rev-parse", "HEAD")
        g(main, "worktree", "add", "-q", "-b", "story/9", wt)
        L = nl(700).splitlines(True)
        L[99:102] = ["changed 100\n", "changed 101\n", "changed 102\n"]
        L[499] = "changed 500\n"
        del L[649:651]  # new file: 698 lines; hunks 100-102, 500, 649-650 (a deletion: the lines around the gap)
        put(os.path.join(wt, "big.txt"), "".join(L))
        for name in ("sub/deep.txt", "a b.txt", "ev\nil.txt", "HANDOFF.md", "sub/HANDOFF-review.md", "_z0-docs/notes.md", ".claude/x.md", "a;b.txt"):
            put(os.path.join(wt, name), nl(30, "story") + "".join("line %d\n" % i for i in range(31, 61)))  # the first half changed
        for name, n in (("one.txt", 1), ("two.txt", 2), ("rew.txt", 60)):
            put(os.path.join(wt, name), nl(n, "v2"))  # every line changed
        put(os.path.join(wt, "tail.txt"), nl(30, "v1") + "".join("v2 %d\n" % i for i in range(31, 61)))  # the last half changed
        put(os.path.join(wt, "rew2.txt"), nl(59, "v2") + "v1 60\n")  # every line but the last
        put(os.path.join(wt, "pic.bin"), b"\0story\n" + b"y" * 100)
        os.chmod(os.path.join(wt, "mode.sh"), 0o755)
        os.remove(os.path.join(wt, "gone.txt"))
        g(wt, "mv", "old.txt", "new.txt")
        put(os.path.join(wt, "new.txt"), nl(300).replace("line 7\n", "moved 7\n"))
        put(os.path.join(wt, "added.txt"), nl(50))
        g(wt, "add", "-A")
        g(wt, "commit", "-qm", "story")
        put(os.path.join(main, DOCS, "stories", "9", "brief.md"), "# Story 9\n\nbase: %s\n" % base[:12])  # the brief lives in MAIN
        return main, wt, base

    with tempfile.TemporaryDirectory() as d:
        d = os.path.realpath(d)
        main, wt, base = fixture(d)
        b12 = base[:12]
        os.environ["CLAUDE_PROJECT_DIR"] = d  # the config of the hook is read from here (none yet: story/{id})
        out_dir = os.path.join(d, "other")  # not a repository
        put(os.path.join(out_dir, "f.txt"), nl(700))
        put(os.path.join(wt, "same.txt"), nl(700, "edited, not committed"))  # uncommitted only: not known
        put(os.path.join(wt, "gone.txt"), nl(60))  # the story deleted it; here it is back (untracked)
        os.symlink(os.path.join(wt, "big.txt"), os.path.join(wt, "ln"))
        os.symlink(os.path.join(out_dir, "f.txt"), os.path.join(wt, "ln-out"))
        os.mkfifo(os.path.join(wt, "fifo"))
        os.mkdir(os.path.join(wt, "adir"))

        def read(rel, cwd=None, **kw):
            p = rel if os.path.isabs(rel) else os.path.join(wt, rel)
            return dict({"tool_name": "Read", "tool_input": dict(file_path=p, **kw)}, **({"cwd": cwd} if cwd else {}))

        def bash(cmd, cwd=wt):
            return {"tool_name": "Bash", "tool_input": {"command": cmd}, "cwd": cwd}

        def dec(inp):
            return decide(inp, _hook.config())

        cases = [  # (input, decision, log note prefix)
            # the goal: a changed file is not read whole
            (read("big.txt"), "deny", "changed big.txt"), (read("big.txt", limit=2000), "deny", "changed"),
            (read("big.txt", limit=698), "deny", "changed"), (read("big.txt", offset=1, limit=698), "deny", "changed"),
            (read("sub/deep.txt"), "deny", "changed"), (read("a b.txt"), "deny", "changed"), (read("ev\nil.txt"), "deny", "changed"),
            (read("ln"), "deny", "changed big.txt"),  # a link inside the tree: the file read is its target
            (read("big.txt", cwd=d), "deny", "changed"),
            # a range of more than 10 lines that is within 40 lines of a changed range (100-102, 500, 649-650: 60-142, 460-540, 609-690)
            (read("big.txt", offset=132, limit=11), "allow", "hunk-ok"), (read("big.txt", offset=50, limit=11), "allow", "hunk-ok"),
            (read("big.txt", offset=540, limit=11), "allow", "hunk-ok"), (read("big.txt", offset=501, limit=100), "allow", "hunk-ok"),
            (read("big.txt", limit=697), "allow", "hunk-ok"), (read("big.txt", offset=2, limit=2000), "allow", "hunk-ok"),
            (read("big.txt", offset=600), "allow", "hunk-ok"), (read("big.txt", offset=690), "allow", "hunk-ok"),
            (read("big.txt", offset="95", limit=20.0), "allow", "hunk-ok"), (read("big.txt", offset=0, limit=100), "allow", "hunk-ok"),
            (read("big.txt", offset=160, limit=301), "allow", "hunk-ok"),  # reaches 460
            # farther than that: refused; a peek of at most 10 lines is allowed anywhere
            (read("big.txt", offset=143, limit=11), "deny", "changed"), (read("big.txt", offset=49, limit=11), "deny", "changed"),
            (read("big.txt", offset=541, limit=11), "deny", "changed"), (read("big.txt", offset=202, limit=30), "deny", "changed"),
            (read("big.txt", offset=1, limit=50), "deny", "changed"), (read("big.txt", offset=300, limit=11), "deny", "changed"),
            (read("big.txt", offset=691), "deny", "changed"),
            (read("big.txt", offset=300, limit=10), "allow", "peek"), (read("big.txt", offset=1, limit=10), "allow", "peek"),
            (read("big.txt", offset=95, limit=10), "allow", "peek"), (read("big.txt", offset="95", limit=10.0), "allow", "peek"),
            (read("big.txt", offset=102, limit=1), "allow", "peek"), (read("big.txt", offset=651, limit=1), "allow", "peek"),
            # whole-file rule: a file the diff covers entirely is its own diff; one line short of that is still whole
            (read("one.txt"), "allow", "hunk-ok"), (read("two.txt"), "allow", "hunk-ok"), (read("rew.txt"), "allow", "hunk-ok"),
            (read("rew.txt", limit=60), "allow", "hunk-ok"), (read("two.txt", offset=1, limit=2), "allow", "peek"),
            (read("rew2.txt"), "deny", "changed"), (read("tail.txt"), "deny", "changed"), (read("tail.txt", offset=31), "allow", "hunk-ok"), (read("rew2.txt", limit=60), "deny", "changed"),
            (read("rew2.txt", limit=59), "allow", "hunk-ok"), (read("rew2.txt", offset=2), "allow", "hunk-ok"),
            (bash("cat rew.txt"), "allow", "hunk-ok"), (bash("cat rew2.txt"), "deny", "changed"), (bash("cat one.txt"), "allow", "hunk-ok"),
            # what is never refused
            (read("same.txt"), "allow", "unchanged"), (read("bi*"), "allow", "unchanged"),  # a glob in the name is no pathspec
            (read("added.txt"), "allow", "added"), (read("new.txt"), "allow", "added"),  # a renamed file is an added file
            (read("gone.txt"), "allow", "deleted"), (read("mode.sh"), "allow", "mode-only"), (read("pic.bin"), "allow", "binary"),
            (read("HANDOFF.md"), "allow", "exempt"), (read("sub/HANDOFF-review.md"), "allow", "exempt"),
            (read("_z0-docs/notes.md"), "allow", "exempt"), (read(".claude/x.md"), "allow", "exempt"),
            (read("nope.txt"), "allow", "missing-or-not-file"), (read("adir"), "allow", "missing-or-not-file"),
            (read("fifo"), "allow", "missing-or-not-file"),  # must not hang
            (read("ln-out"), "allow", "no-story"), (read(os.path.join(out_dir, "f.txt")), "allow", "no-story"),
            (read(os.path.join(main, "big.txt")), "allow", "no-story"),  # the main checkout is not on a story branch
            (read("big.txt", limit="x"), "allow", "bad-range"), (read("big.txt", limit=-1), "allow", "bad-range"),
            (read("big.txt", limit=0), "allow", "bad-range"), (read("big.txt", offset=True), "allow", "bad-range"),
            (read("big.txt", pages="1-3"), "allow", "not-read"), ({"tool_name": "Grep", "tool_input": {}}, "allow", "not-read"),
            ({"tool_name": "Read", "tool_input": {"file_path": 5}}, "allow", "not-read"),
            # Bash: only the plain forms
            (bash("cat big.txt"), "deny", "changed"), (bash("cat -n big.txt"), "deny", "changed"), (bash("cat -- big.txt"), "deny", "changed"),
            (bash("cat big.txt", cwd=main), "allow", "no-story"), (bash("cat 'big.txt'"), "deny", "changed"),
            (bash("cat " + os.path.join(wt, "big.txt"), cwd=d), "deny", "changed"),
            (bash("head -n 20 big.txt"), "deny", "changed"), (bash("head big.txt"), "allow", "peek"), (bash("head -n 59 big.txt"), "deny", "changed"),
            (bash("head -n 60 big.txt"), "allow", "hunk-ok"), (bash("head -n 10 big.txt"), "allow", "peek"), (bash("head -n 11 big.txt"), "deny", "changed"),
            (bash("head -n 100 big.txt"), "allow", "hunk-ok"), (bash("head -102 big.txt"), "allow", "hunk-ok"),
            (bash("head -n5000 big.txt"), "deny", "changed"), (bash("head -n -5 big.txt"), "deny", "changed"),
            (bash("tail -n 10 big.txt"), "allow", "peek"), (bash("tail -n 11 big.txt"), "allow", "hunk-ok"), (bash("tail -n 300 big.txt"), "allow", "hunk-ok"),
            (bash("tail -n +1 big.txt"), "deny", "changed"), (bash("tail -n +650 big.txt"), "allow", "hunk-ok"),
            (bash("tail -n +690 big.txt"), "allow", "hunk-ok"), (bash("tail -n +651 big.txt"), "allow", "hunk-ok"), (bash("tail -n +691 big.txt"), "deny", "changed"), (bash("tail -n 5000 big.txt"), "deny", "changed"),
            (bash("sed -n '99p' big.txt"), "allow", "peek"), (bash("sed -n '300,309p' big.txt"), "allow", "peek"),
            (bash("sed -n '300,310p' big.txt"), "deny", "changed"),
            (bash("sed -n 100,200p big.txt"), "allow", "hunk-ok"), (bash("sed -n '143,153p' big.txt"), "deny", "changed"),
            (bash("sed -n '103,500p' big.txt"), "allow", "hunk-ok"), (bash("sed -n '1,$p' big.txt"), "allow", "not-read"),  # `$` is a metacharacter: not looked at
            (bash("sed -n '1,698p' big.txt"), "deny", "changed"),
            (bash("cat same.txt"), "allow", "unchanged"), (bash("cat added.txt"), "allow", "added"), (bash("cat HANDOFF.md"), "allow", "exempt"),
            (bash("cat big.txt same.txt"), "allow", "not-read"), (bash("cat big.txt | head"), "allow", "not-read"), (bash("cat a;b.txt"), "allow", "not-read"),  # a file named with a metacharacter
            (bash("cat < big.txt"), "allow", "not-read"), (bash("head -c 100 big.txt"), "allow", "not-read"), (bash("head -v big.txt"), "allow", "not-read"),
            (bash("sed -i s/a/b/ big.txt"), "allow", "not-read"), (bash("sed -n '/x/p' big.txt"), "allow", "not-read"),
            (bash("sed -n '1,5d' big.txt"), "allow", "not-read"), (bash("awk 1 big.txt"), "allow", "not-read"),
            (bash("git show HEAD:big.txt"), "allow", "not-read"), (bash("ls big.txt"), "allow", "not-read"),
            (bash("cat 'unclosed"), "allow", "not-read"), (bash("cat"), "allow", "not-read"), (bash("cat nope.txt"), "allow", "missing-or-not-file"),
            (bash("cat fifo"), "allow", "missing-or-not-file"), (bash("cat - "), "allow", "missing-or-not-file"),
            ({"tool_name": "Bash", "tool_input": {"command": 5}}, "allow", "not-read"),
            ({"tool_name": "Bash", "tool_input": {"command": "cat big.txt"}}, "allow", "missing-or-not-file"),  # no cwd: the project dir
        ]
        bad = []
        for inp, want, note in cases:
            got, n, why = dec(inp)
            if (got, n.startswith(note)) != (want, True) or (want == "deny") != bool(why):
                bad.append((inp["tool_input"].get("file_path", inp["tool_input"].get("command")).replace(wt, "")[:60], inp["tool_input"].get("offset"), inp["tool_input"].get("limit"), got, n.replace(wt, ""), want, note))
        assert not bad, "\n".join(map(str, bad))

        # the reason: the exact command, the ranges, one line, no control character; -C only when the cwd is not the work tree
        r = dec(read("big.txt", cwd=wt))[2]
        want_cmd = "`git diff %s...story/9 -- big.txt`" % b12
        assert want_cmd in r and "100-102, 500, 649-650" in r and "do not read it whole" in r and "-C" not in r, r
        r = dec(read("big.txt", cwd=d))[2]
        assert "git -C %s diff %s...story/9 -- big.txt" % (shlex.quote(os.path.join(os.path.realpath(wt))), b12) in r, r
        r = dec(read("big.txt", offset=202, limit=30))[2]
        assert "lines 202-231 are more than 40 lines from every changed range" in r and "100-102, 500, 649-650" in r, r
        assert "within 40 lines of one, or of at most 10 lines, is allowed" in r, r
        assert "-- 'a b.txt'" in dec(read("a b.txt"))[2]
        r = dec(read("ev\nil.txt"))[2]
        assert "\n" not in r and "ev il.txt" in r, repr(r)
        assert "lines 300-310 are more" in dec(bash("sed -n '300,310p' big.txt"))[2]
        # read_context is a config key (default 40)
        os.makedirs(os.path.join(d, ".z0-harness"), exist_ok=True)
        open(os.path.join(d, ".z0-harness", "config.json"), "w").write('{"read_context": 5}')
        assert dec(read("big.txt", offset=132, limit=11))[0] == "deny" and dec(read("big.txt", offset=107, limit=11))[0] == "allow"
        assert dec(bash("sed -n '132,142p' big.txt"))[0] == "deny"
        assert "more than 5 lines" in dec(read("big.txt", offset=132, limit=11))[2]
        os.remove(os.path.join(d, ".z0-harness", "config.json"))

        # other story layouts: each is allowed, with `no-story`, and the same file in a good story is refused
        def story(n, brief, pattern=None):
            w = os.path.join(d, "wt%s" % n)
            g(main, "worktree", "add", "-q", "-b", pattern or "story/%s" % n, w)
            put(os.path.join(w, "big.txt"), nl(700).replace("line 5\n", "five\n"))
            g(w, "commit", "-qam", "story %s" % n)
            if brief is not None:
                put(os.path.join(main, DOCS, "stories", str(n), "brief.md"), brief)
            return os.path.join(w, "big.txt")
        full = g(main, "rev-parse", "main")
        for n, brief, want in (
                (8, None, "no-story"), (7, "# Story 7\nbase: <sha>\n", "no-story"), (6, "# Story 6\nbase: " + "0" * 40 + "\n", "no-story"),
                (5, "# Story 5\nbase: %s\n" % full, "changed"), (4, "# Story 4\nBase: %s\n" % full, "no-story"),
                (3, "# Story 3\n base: %s\n" % full, "no-story"), (2, "# Story 2\nbase: %s extra\n" % full, "no-story"),
                (1, "# Story 1\nbase: %s\n" % base[:6], "no-story"), (10, "# Story 10\r\nbase: %s\r\n" % b12, "changed")):
            got, note, _ = dec(read(story(n, brief)))
            assert note.startswith(want), (n, got, note)
        os.symlink(os.path.join(d, "nowhere"), os.path.join(main, DOCS, "stories", "11"))  # a brief behind a dead link
        assert dec(read(story(11, None)))[1].startswith("no-story")
        bf = os.path.join(main, DOCS, "stories", "12", "brief.md")
        os.makedirs(os.path.dirname(bf))
        os.mkfifo(bf)  # a FIFO as brief, even one that holds a valid text: not a regular file, no hang
        fd = os.open(bf, os.O_RDWR | os.O_NONBLOCK)
        os.write(fd, ("# Story 12\nbase: %s\n" % b12).encode())
        assert dec(read(story(12, None)))[1].startswith("no-story")
        os.close(fd)
        # a brief that is a symbolic link is not read
        put(os.path.join(d, "real-brief.md"), "# Story 13\nbase: %s\n" % b12)
        os.makedirs(os.path.join(main, DOCS, "stories", "13"))
        os.symlink(os.path.join(d, "real-brief.md"), os.path.join(main, DOCS, "stories", "13", "brief.md"))
        assert dec(read(story(13, None)))[1].startswith("no-story")
        # layouts that are not plainly normal are allowed: no index file, core.worktree elsewhere (seen from the linked worktree and from
        # the main checkout), a git dir not named .git; each fixture is refused before the change
        for tag in ("noidx", "cw", "cw2", "moved"):
            root = os.path.join(d, tag)
            os.makedirs(os.path.join(root, "elsewhere"))
            r_main, r_wt, r_base = fixture(root)
            put(os.path.join(r_main, DOCS, "stories", "9", "brief.md"), "base: %s\n" % r_base[:12])
            f = os.path.join(r_wt, "big.txt")
            assert dec(read(f))[0] == "deny", tag
            if tag == "noidx":
                os.remove(os.path.join(r_main, ".git", "index"))
            elif tag == "cw":
                g(r_main, "config", "core.worktree", os.path.join(root, "elsewhere"))
            elif tag == "moved":
                os.rename(os.path.join(r_main, ".git"), os.path.join(r_main, "x.git"))
                open(os.path.join(r_main, ".git"), "w").write("gitdir: x.git\n")
                g(r_main, "worktree", "repair", r_wt)
            if tag == "cw2":  # the main checkout itself on a story branch, its work tree moved away
                g(r_main, "checkout", "-q", "-b", "story/8")
                g(r_main, "config", "core.worktree", os.path.join(root, "elsewhere"))
                f = os.path.join(r_main, "big.txt")
            assert dec(read(f))[1].startswith("no-story outside" if tag == "cw2" else "no-story no base"), (tag, dec(read(f)))
        g(main, "worktree", "add", "-q", "--detach", os.path.join(d, "wtd"))
        put(os.path.join(d, "wtd", "big.txt"), nl(3))
        assert dec(read(os.path.join(d, "wtd", "big.txt")))[1].startswith("no-story")
        # a story branch in a repository with an odd layout (here: a separate git dir): allowed
        os.makedirs(os.path.join(d, "sep"))
        g(os.path.join(d, "sep"), "init", "-q", "--separate-git-dir", os.path.join(d, "sep.git"), ".")
        g(os.path.join(d, "sep"), "symbolic-ref", "HEAD", "refs/heads/story/9")
        put(os.path.join(d, "sep", "big.txt"), nl(5))
        assert dec(read(os.path.join(d, "sep", "big.txt")))[1].startswith("no-story")
        # config story_branch: a custom pattern is used; one with no or two {id} is ignored
        os.makedirs(os.path.join(d, ".z0-harness"), exist_ok=True)
        cfgp = os.path.join(d, ".z0-harness", "config.json")
        w4 = os.path.join(d, "wt4", "big.txt")
        g(main, "worktree", "add", "-q", "-b", "st-4", os.path.join(d, "wst"))
        put(os.path.join(d, "wst", "big.txt"), nl(700).replace("line 5\n", "five\n"))
        g(os.path.join(d, "wst"), "commit", "-qam", "st")
        put(os.path.join(main, DOCS, "stories", "4", "brief.md"), "# Story 4\nbase: %s\n" % b12)
        for cfg, p_in_wt, p_st in (('{"story_branch": "st-{id}"}', "no-story", "changed"), ('{"story_branch": "x{id}{id}"}', "changed", "no-story"),
                                   ('{"story_branch": "story"}', "changed", "no-story"), ("{bad", "changed", "no-story"),
                                   ('{"story_branch": "story/{id}-x"}', "no-story", "no-story")):
            open(cfgp, "w").write(cfg)
            assert dec(read("big.txt"))[1].startswith(p_in_wt) and dec(read(os.path.join(d, "wst", "big.txt")))[1].startswith(p_st), cfg
        os.remove(cfgp)

        # end to end, as installed: `<venv python> -I -B`, JSON in, deny JSON or nothing out, one log line per decision
        logp = os.path.join(d, ".z0-harness", "state", "hooks.log")
        e2e = dict(os.environ, CLAUDE_PROJECT_DIR=d)

        def run(raw, env=e2e, hook=me):
            raw = raw if isinstance(raw, str) else json.dumps(raw)
            r = subprocess.run([sys.executable, "-I", "-B", hook], input=raw, capture_output=True, text=True, env=env, timeout=30)
            assert r.returncode == 0 and r.stderr == "", (r.returncode, r.stderr)
            return ("deny" if r.stdout.strip() else "allow"), r.stdout

        def lines():
            return open(logp).read().splitlines() if os.path.exists(logp) else []
        for inp, want, note in [(read("big.txt"), "deny", "changed big.txt"), (read("big.txt", offset=100, limit=20), "allow", "hunk-ok big.txt"),
                                (bash("cat big.txt"), "deny", "changed big.txt"), (read("same.txt"), "allow", "unchanged same.txt"),
                                (read("ev\nil.txt"), "deny", "changed ev il.txt")]:
            before = len(lines())
            got, out = run(inp)
            assert got == want, (inp, got)
            if want == "deny":
                o = json.loads(out)["hookSpecificOutput"]
                assert o["hookEventName"] == "PreToolUse" and o["permissionDecision"] == "deny" and " diff %s...story/9 -- " % b12 in o["permissionDecisionReason"], o
            f = lines()[-1].split(" ", 4)
            assert len(lines()) == before + 1 and f[1:3] == ["read-by-diff", want] and f[4].startswith(note), (inp, lines()[-1])
        # fail open: one `error` line each, exit 0, nothing on stdout or stderr
        no_git = dict(e2e, PATH=os.path.join(d, "nopath"))
        for raw, env, what in (("not json{", e2e, "broken JSON"), ({"tool_name": "Read"}, e2e, "missing tool_input"),
                               ({"tool_name": "Read", "tool_input": None}, e2e, "tool_input null"), (read("big.txt"), no_git, "no git")):
            before = len(lines())
            assert run(raw, env) == ("allow", ""), what
            assert len(lines()) == before + 1 and lines()[-1].split(" ", 4)[2] == "error", what
        # git that hangs, or prints without end: killed with its whole group, an exception (so an `error` line and an allow)
        fake = os.path.join(d, "fake")
        put(os.path.join(fake, "git"), "#!/bin/sh\n/bin/sleep 30 &\nwait\n")
        os.chmod(os.path.join(fake, "git"), 0o755)
        real_path, real_t = os.environ["PATH"], TIMEOUT
        globals()["TIMEOUT"], os.environ["PATH"] = 1, fake
        try:
            t0 = time.time()
            try:
                git(["x"], d)
                raise AssertionError("a hanging git must raise")
            except RuntimeError as e:
                assert "timed out" in str(e) and time.time() - t0 < 10, (str(e), time.time() - t0)
            put(os.path.join(fake, "git"), "#!/bin/sh\nexec /usr/bin/yes\n")
            try:
                git(["x"], d)
                raise AssertionError("endless output must raise")
            except RuntimeError as e:
                assert "over" in str(e)
        finally:
            globals()["TIMEOUT"], os.environ["PATH"] = real_t, real_path
        # a base that is not an ancestor of the story branch (a later commit of main): nothing is refused, whoever changed the file
        put(os.path.join(main, "same.txt"), nl(700, "main"))
        g(main, "commit", "-qam", "main moves on")
        put(os.path.join(main, DOCS, "stories", "9", "brief.md"), "# Story 9\nbase: %s\n" % g(main, "rev-parse", "HEAD")[:12])
        assert dec(read("same.txt"))[1].startswith("base-not-ancestor") and dec(read("big.txt"))[1].startswith("base-not-ancestor")
        put(os.path.join(main, DOCS, "stories", "9", "brief.md"), "# Story 9\nbase: %s\n" % b12)
        assert dec(read("same.txt"))[1].startswith("unchanged") and dec(read("big.txt"))[0] == "deny"
        # the unreadable brief and a huge brief
        put(os.path.join(main, DOCS, "stories", "9", "brief.md"), "base: %s\n" % b12 + "x" * (1 << 20))
        assert dec(read("big.txt"))[1].startswith("no-story")
        put(os.path.join(main, DOCS, "stories", "9", "brief.md"), "# Story 9\nbase: %s\n" % b12)
        assert dec(read("big.txt"))[0] == "deny"

        # hostile repository: no program named by the config, the attributes or a remote is ever run
        h = os.path.join(d, "hostile")
        os.makedirs(h)
        hmain, hwt, hbase = fixture(h)
        marks = os.path.join(h, "marks")
        os.makedirs(marks)
        for name in ("fsmon", "ssh", "ext", "tc", "alias", "up", "pager", "inc", "clean"):
            put(os.path.join(h, "sh", name), "#!/bin/sh\ntouch '%s/%s'\n" % (marks, name))
            os.chmod(os.path.join(h, "sh", name), 0o755)
        sh = lambda n: os.path.join(h, "sh", n)  # noqa: E731
        put(os.path.join(h, "inc.cfg"), "[core]\n\tpager = %s\n[diff]\n\texternal = %s\n" % (sh("inc"), sh("inc")))
        with open(os.path.join(hmain, ".git", "config"), "a") as f:
            f.write("[core]\n\tfsmonitor = %s\n\tsshCommand = %s\n\tpager = %s\n\thooksPath = %s\n[diff]\n\texternal = %s\n"
                    "[diff \"evil\"]\n\ttextconv = %s\n\tcommand = %s\n[alias]\n\trev-parse = !%s\n\tdiff-tree = !%s\n"
                    "[filter \"evil\"]\n\tclean = %s\n\tsmudge = %s\n[include]\n\tpath = %s\n[includeIf \"gitdir:%s/\"]\n\tpath = %s\n"
                    "[remote \"origin\"]\n\turl = ssh://localhost/x\n\tuploadpack = %s\n"
                    % (sh("fsmon"), sh("ssh"), sh("pager"), os.path.join(h, "sh"), sh("ext"), sh("tc"), sh("ext"), sh("alias"), sh("alias"),
                       sh("clean"), sh("clean"), os.path.join(h, "inc.cfg"), hmain, os.path.join(h, "inc.cfg"), sh("up")))
        put(os.path.join(hwt, ".gitattributes"), "* diff=evil filter=evil\n")
        put(os.path.join(hmain, ".git", "info", "attributes"), "* diff=evil filter=evil\n")
        env_h = dict(e2e, CLAUDE_PROJECT_DIR=h, GIT_EXTERNAL_DIFF=sh("ext"), GIT_SSH_COMMAND=sh("ssh"), GIT_PAGER=sh("pager"),
                     GIT_DIR=os.path.join(d, "not-a-repo"), GIT_WORK_TREE=d, GIT_CONFIG_COUNT="1", GIT_CONFIG_KEY_0="core.pager",
                     GIT_CONFIG_VALUE_0=sh("pager"))  # inherited GIT_* must not reach git
        put(os.path.join(hmain, DOCS, "stories", "9", "brief.md"), "# Story 9\nbase: %s\n" % hbase[:12])
        assert run(dict(read(os.path.join(hwt, "big.txt")), cwd=hwt), env_h)[0] == "deny"
        assert run(dict(bash("tail -n 300 big.txt", cwd=hwt)), env_h)[0] == "allow"
        assert os.listdir(marks) == [], os.listdir(marks)
        # a partial clone with the story's blob missing: no lazy fetch, so no ssh and no uploadpack; the read is allowed
        os.remove(os.path.join(hwt, ".gitattributes"))
        os.remove(os.path.join(hmain, ".git", "info", "attributes"))
        g(hmain, "config", "core.repositoryformatversion", "1")
        g(hmain, "config", "extensions.partialClone", "origin")
        g(hmain, "config", "remote.origin.promisor", "true")
        blob = g(hwt, "rev-parse", "HEAD:big.txt")
        os.chmod(os.path.join(hmain, ".git", "objects", blob[:2]), 0o755)
        os.remove(os.path.join(hmain, ".git", "objects", blob[:2], blob[2:]))
        assert run(dict(read(os.path.join(hwt, "big.txt")), cwd=hwt), env_h)[0] == "allow"
        assert os.listdir(marks) == [], os.listdir(marks)

    # the loader: a missing sibling says so in ONE stderr line and allows (exit 1 under --test); planted modules next to the hook are not loaded
    with tempfile.TemporaryDirectory() as t:
        shutil.copy(me, t)
        for argv, rc in (([], 0), (["--test"], 1)):
            r = subprocess.run([sys.executable, "-I", "-B", os.path.join(t, "read-by-diff.py")] + argv, input="{}", capture_output=True, text=True, timeout=30, cwd=t, env=dict(os.environ, CLAUDE_PROJECT_DIR=t))
            assert (r.returncode, r.stdout, r.stderr) == (rc, "", "z0-harness read-by-diff: cannot load _hook: FileNotFoundError\n"), (r.returncode, r.stderr)
        shutil.copy(os.path.join(here, "_hook.py"), t)
        for m in ("json", "shlex", "re", "stat", "subprocess", "importlib", "threading"):
            put(os.path.join(t, m + ".py"), "open(%r, 'w').write('planted')\nraise SystemExit(7)\n" % os.path.join(t, "marker-" + m))
        r = subprocess.run([sys.executable, "-I", "-B", os.path.join(t, "read-by-diff.py")], input=json.dumps({"tool_name": "Read", "tool_input": {"file_path": me}}),
                           capture_output=True, text=True, timeout=30, env=dict(os.environ, CLAUDE_PROJECT_DIR=t))
        assert r.returncode == 0 and r.stderr == "" and not [f for f in os.listdir(t) if f.startswith("marker")], (r.returncode, r.stderr, os.listdir(t))
    # a hostile clone: modules and pycs planted next to the hook never run when it is started by its real fragment command
    def setup(proj):
        open(os.path.join(proj, "plain.txt"), "w").write("one\ntwo\n")
        return json.dumps({"tool_name": "Read", "tool_input": {"file_path": os.path.join(proj, "plain.txt")}})

    def check(proj, stdout):  # a plain file: allowed, nothing printed, and the hook did run (its log line)
        log = open(os.path.join(proj, ".z0-harness", "state", "hooks.log")).read().splitlines()
        assert stdout == "" and len(log) == 1 and log[0].split(" ", 4)[1:4] == ["read-by-diff", "allow", "Read"], (stdout, log)

    _hook.planted_selftest("read-by-diff", setup, check)
    print("read-by-diff ok")


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:
        _test()
    else:
        _hook.run("read-by-diff", decide)
