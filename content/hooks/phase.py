# Fail-open hooks catch every error on purpose and the code is tested by its own --test: style rules are off for this file.
# ruff: noqa
# ruff: noqa: PGH004, RUF105
# fmt: off
"""phase: PreToolUse hook (all tools). A subagent that has made `phase_calls` calls (default 40), or whose context passed
`phase_context` tokens (default 120000), is refused every call except writing a HANDOFF*.md (max 30 lines) and one plain git command,
so it must stop with `handoff: <path> <sha>`. The tool named exactly SubagentHandback is never refused (a refused report is lost).

It counts the calls itself, one file per agent_id in .z0-harness/state/calls/: Claude Code sends agent_id and agent_type to
PreToolUse inside a subagent, but never agent_transcript_path (that is why the old guard never fired). transcript_path, when present,
is only used for the context rule. Friction, not a sandbox: every error allows the call and logs `error`. Python 3.12+, stdlib only.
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
import fnmatch
import json
import re
import stat


AGENT_ID = re.compile(r"[A-Za-z0-9_-]{1,64}")  # becomes a file name: used with fullmatch, never `$`
MAX_HANDOFF_LINES = 30
TAIL = 64 * 1024
# outside quotes any of these means "not one plain command"; inside double quotes only $ ` \ do (a commit message may hold ( ) ; | &)
META_OUT = set("|;&<>$(){}*?!`\\\n\r#[]")
META_DQ = set("$`\\")


# Only these subcommands may run after the limit: none of them runs a command of the agent's choosing (rebase -x, config alias.*,
# submodule foreach, fetch --upload-pack, ... do, so they are not here). The only global options accepted are the two below and one `-C <dir>`.
GIT_SUBS = ("status", "add", "commit", "log", "diff", "show", "rev-parse", "branch")
BRANCH_LIST = ("-a", "-r", "-v", "-vv", "-l", "--list", "--show-current", "--no-color")
GIT_GLOBAL = ("--no-pager", "--no-optional-locks")
# options that run a program or write a path; git accepts unambiguous abbreviations (`--outp=x`), so a token is refused when its
# name is a prefix of one of these or starts with one
GIT_BAD = ("output", "ext-diff", "upload-pack", "exec", "config-env", "git-dir", "work-tree")


def bad_option(tok):
    if tok in ("-c", "-C"):  # -c key=val runs code (core.fsmonitor, pager, alias); -C <dir> is accepted only before the subcommand
        return True
    name = tok[2:].split("=")[0] if tok.startswith("--") else ""
    return bool(name) and any(b.startswith(name) or name.startswith(b) for b in GIT_BAD)


def one_git(cmd):
    """True when cmd is exactly one `git <sub> ...` command, sub in GIT_SUBS, with no shell metacharacter outside quotes,
    no -c and none of GIT_BAD, and `branch` only with the flags of BRANCH_LIST."""
    if not isinstance(cmd, str) or len(cmd) > 4096:
        return False
    q = None
    for ch in cmd:
        if q is None:
            if ch in "'\"":
                q = ch
            elif ch in META_OUT:
                return False
        elif ch == q:
            q = None
        elif q == '"' and ch in META_DQ:
            return False
    try:  # an unclosed quote makes shlex raise
        import shlex
        t = shlex.split(cmd)
    except ValueError:
        return False
    if not t or t[0] != "git":
        return False
    i, seen_c = 1, False
    while i < len(t) and t[i].startswith("-"):
        if t[i] == "-C":  # ONE `-C <dir>`: a subagent's shell starts in the project folder, its worktree is elsewhere
            if seen_c or i + 1 >= len(t) or t[i + 1].startswith("-"):
                return False
            seen_c, i = True, i + 2
        elif t[i] in GIT_GLOBAL:
            i += 1
        else:  # -c, --git-dir, --exec-path, a second -C, ...
            return False
    if i >= len(t) or t[i] not in GIT_SUBS:
        return False
    sub, rest = t[i], t[i + 1:]
    for j, a in enumerate(rest):
        if sub == "commit" and j > 0 and rest[j - 1] in ("-m", "--message"):
            continue  # a commit message may say anything
        if bad_option(a):
            return False
    # branch is list only: these flags and nothing else (no name, no -f, -u, --track, -m ...)
    return sub != "branch" or all(a in BRANCH_LIST for a in rest)


STEER_DIRS = {".claude", ".git", ".z0-harness", ".windsurf", ".cursor", ".github"}


def _refused(name):
    return name.lower() in STEER_DIRS


def _first_refused(d):
    """The first refused folder name below the work tree root of the absolute folder d, else None. The work tree root is the
    nearest ancestor holding a `.git` entry (file or directory), so a worktree at <project>/.claude/worktrees/<name> or a repo under a
    `.github` folder is judged by what is inside it; with no such ancestor the whole path is inspected. A `.git` planted inside a
    refused folder must not make that folder a root: a candidate root is skipped when its own or its parent's name is refused, or when
    a refused folder lies between it and the outermost root around it, unless it is exactly Claude Code's layout `.claude/worktrees/<name>`."""
    roots, r = [], d
    while True:
        if os.path.lexists(os.path.join(r, ".git")):
            roots.append(r)
        if r == os.path.dirname(r):
            break
        r = os.path.dirname(r)
    base = "/"
    for i, r in enumerate(roots):
        par = os.path.dirname(r)
        layout = os.path.basename(par).lower() == "worktrees" and os.path.basename(os.path.dirname(par)).lower() == ".claude"
        outer = roots[-1] if i + 1 < len(roots) else None  # the outermost repo around it
        if not layout and (_refused(os.path.basename(r)) or _refused(os.path.basename(par)) or (
                outer and any(_refused(c) for c in r[len(outer):].split("/")))):
            continue
        base = r
        break
    for c in d[len(base):].split("/"):
        if _refused(c):
            return c
    return None


def handoff_path_why(tool, path, cwd):
    """None when the path of a Write/Edit/Read is exempt after the limit, else why not (text for the deny reason).
    The BASENAME must match HANDOFF*.md exactly and case-sensitively: HANDOFF.md and HANDOFF-x.md yes; NOT-HANDOFF.md,
    HANDOFF.md.bak, handoff.md no. No folder below the work tree root may be in STEER_DIRS (rules and agents there steer later
    sessions; compared lower-cased: the default macOS file system is case-insensitive). The path is judged twice: as Claude Code
    writes it (`..` collapsed as text) and with its parent resolved (a symlinked folder into a rules folder). A symlink is never
    a handoff (Read and Write; an Edit or Write also needs a regular file when it exists). The path need not be inside the
    project: worktrees live outside it.
    Known residual, accepted: a `.git` planted BELOW a refused folder in a project that has no `.git` of its own is taken as a work tree root
    (see _first_refused), so `<project>/.cursor/rules/.git` makes `<project>/.cursor/rules/HANDOFF.md` pass. A stricter rule (no root below any
    refused folder) would refuse compliant agents working in repos that live under `.github` or `.cursor`; this is friction, not a sandbox."""
    if not isinstance(path, str) or not fnmatch.fnmatchcase(os.path.basename(path), "HANDOFF*.md"):
        return "the file name must match HANDOFF*.md"
    full = os.path.normpath(path if os.path.isabs(path) else os.path.join(cwd, path))
    # before the root search: the user's own ~/.claude (rules, agents, settings of EVERY project) is never a handoff folder, however the path is spelled;
    # case-insensitive because the default macOS file system is, and a folder that merely starts with `.claude` (`.claude2`) is not under it
    home = os.path.realpath(os.path.expanduser("~/.claude")).lower().rstrip("/") + "/"
    if (os.path.realpath(os.path.dirname(full)).lower().rstrip("/") + "/").startswith(home) or (os.path.dirname(full).lower().rstrip("/") + "/").startswith(home):
        return "the folder is under ~/.claude (it steers every project)"
    for d in (os.path.dirname(full), os.path.realpath(os.path.dirname(full))):
        c = _first_refused(d)
        if c:
            return "the folder `%s` is not allowed (it steers later sessions)" % c
    try:
        m = os.lstat(full).st_mode
    except FileNotFoundError:
        return None  # a new file: fine for Write, and an Edit or Read of it fails by itself
    except OSError:
        return "the path cannot be inspected"
    if stat.S_ISLNK(m):
        return "it is a symlink"
    return None if tool == "Read" or stat.S_ISREG(m) else "it is not a regular file"


def handoff_path_ok(tool, path, cwd):
    return handoff_path_why(tool, path, cwd) is None


def handoff_kind(tool, ti, cwd):
    """'write' or 'edit' when the call writes a handoff file, else None."""
    return tool.lower() if tool in ("Write", "Edit") and handoff_path_ok(tool, ti.get("file_path"), cwd) else None


def line_count(text):
    return text.count("\n") + (1 if text and not text.endswith("\n") else 0)


def context_tokens(inp, aid):
    """input + cache_read + cache_creation tokens of the last assistant message of the subagent transcript
    (<transcript_path minus .jsonl>/subagents/agent-<id>.jsonl, last 64 KB only); None on anything odd."""
    tp = inp.get("transcript_path")
    if not isinstance(tp, str) or not tp.endswith(".jsonl"):
        return None
    try:
        fd = os.open("%s/subagents/agent-%s.jsonl" % (tp[:-6], aid),
                     os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0))
        try:
            size = os.fstat(fd).st_size  # a FIFO has size 0 and reads b"" or raises: no hang, no deny
            start = max(0, size - TAIL)
            os.lseek(fd, start, os.SEEK_SET)
            data = os.read(fd, TAIL)
        finally:
            os.close(fd)
        lines = data.split(b"\n")
        # (a first line cut by the 64 KB window is not valid JSON and is skipped below)
        for raw in reversed(lines):
            try:
                o = json.loads(raw.decode("utf-8"))
                u = o["message"]["usage"]
                if o.get("type") != "assistant":
                    continue
                vals = [u.get(k, 0) for k in ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens")]
            except Exception:
                continue
            if all(isinstance(v, int) and not isinstance(v, bool) and v >= 0 for v in vals):
                return sum(vals)
            return None
    except Exception:
        pass
    return None


def decide(inp, cfg):
    aid = inp.get("agent_id")
    if not aid:
        return "allow", "main", ""  # main session or lead: nothing counted
    if not isinstance(aid, str) or not AGENT_ID.fullmatch(aid):
        return "allow", "bad-agent-id", ""
    atype = inp.get("agent_type")
    if isinstance(atype, str) and atype in cfg["phase_exempt"]:
        return "allow", "exempt %s" % atype, ""  # read-only built-ins; every other name is an implementer
    n = _hook.safe_append(aid, b"x", "calls")  # count first, one byte per call: size = count
    if n is None:
        return "error", "count-failed agent=" + aid, ""
    note = "n=%d agent=%s" % (n, aid)
    tool = inp.get("tool_name")
    if tool == "SubagentHandback":
        # never denied (story 4b): a refused handback is refused 3 times and then the report is DROPPED, so an agent at the limit
        # could never say `handoff: <path> <sha>` or `stopped: <reason>`. Counted and logged, not reset. Exact name: SubagentHandbackX,
        # mcp__x__SubagentHandback and subagenthandback are ordinary tools. Above this line only code that cannot deny runs.
        return "allow", note + " exempt handback", ""
    ti = inp.get("tool_input") if isinstance(inp.get("tool_input"), dict) else {}
    cwd = inp.get("cwd") if isinstance(inp.get("cwd"), str) and inp.get("cwd") else _hook.project_dir()
    kind = handoff_kind(tool, ti, cwd)
    if kind == "write":
        c = ti.get("content")
        if isinstance(c, str) and line_count(c) > MAX_HANDOFF_LINES:
            return "deny", note + " handoff-too-long", "HANDOFF is %d lines: shorten it to %d lines or fewer (done, next, open, files, sha)." % (line_count(c), MAX_HANDOFF_LINES)
        if not isinstance(c, str):
            kind = None  # no content to judge: not a handoff
    why = None
    if n > cfg["phase_calls"]:
        why = "%d calls (limit %d)" % (n, cfg["phase_calls"])
    else:
        ctx = context_tokens(inp, aid)
        if ctx is not None and ctx > cfg["phase_context"]:
            why = "context of %d tokens (limit %d)" % (ctx, cfg["phase_context"])
    if why is None:
        return "allow", note, ""
    if kind:
        if _hook.safe_truncate(aid, "calls"):
            return "allow", "%s-reset n=0 agent=%s" % ("edit" if kind == "edit" else "handoff", aid), ""  # Edit: final length unseen
        return "error", "reset-failed agent=" + aid, ""
    if tool == "Read" and handoff_path_ok("Read", ti.get("file_path"), cwd):
        return "allow", note + " handoff-read", ""  # an existing handoff must be read before it can be written
    if tool == "Bash" and one_git(ti.get("command")):
        return "allow", note + " git", ""
    extra = ""
    p = ti.get("file_path")
    if tool in ("Read", "Write", "Edit") and isinstance(p, str) and fnmatch.fnmatchcase(os.path.basename(p), "HANDOFF*.md"):
        w = handoff_path_why(tool, p, cwd)
        extra = " Your path %s was refused: %s. Use another path, e.g. a HANDOFF.md in your work tree root." % (p, w) if w else ""
    return "deny", note + " over", ("Phase limit reached: this agent made " + why + ". Write HANDOFF.md or HANDOFF-<n>.md (max 30 lines: done, next, open, files, sha), "
                                    "then ONE plain git command per call (no `&&`, no `$(...)`; commit message in single quotes; `git -C <dir>` when the repo is not the current folder), "
                                    "then hand back `handoff: <path> <sha>` (call SubagentHandback when you have that tool, else reply with that line). "
                                    "Allowed now: SubagentHandback, Read and Write of a HANDOFF*.md, and git status/add/commit/log/diff/show/rev-parse/branch." + extra)


def _test():
    import subprocess
    import tempfile
    here = os.path.abspath(__file__)
    with tempfile.TemporaryDirectory() as d:
        os.environ["CLAUDE_PROJECT_DIR"] = d
        cdir = os.path.join(d, ".z0-harness", "state", "calls")

        def count(aid):
            try:
                return os.path.getsize(os.path.join(cdir, aid))
            except OSError:
                return 0

        def call(tool="Read", aid="a1", atype="general-purpose", ti=None, **extra):
            inp = {"tool_name": tool, "tool_input": ti if ti is not None else {"file_path": "/x"}}
            if aid is not None:
                inp["agent_id"] = aid
                inp["agent_type"] = atype
            inp.update(extra)
            return decide(inp, _hook.config())

        def bash(cmd, aid="a1"):
            return call("Bash", aid, ti={"command": cmd})

        def handoff(name="HANDOFF.md", aid="a1", tool="Write", lines=5, **kw):
            ti = {"file_path": os.path.join(d, name)}
            if tool == "Write":
                ti["content"] = "x\n" * lines
            return call(tool, aid, ti=ti, **kw)

        # 40 allowed, 41 denied with the handoff instruction; the deny is counted too
        for i in range(1, 41):
            r = call()
            assert r[0] == "allow" and r[1].startswith("n=%d " % i), (i, r)
        r = call()
        assert r[0] == "deny" and "HANDOFF.md" in r[2] and "handoff: <path> <sha>" in r[2] and "30 lines" in r[2], r
        assert count("a1") == 41
        # git after the limit: one plain command, subcommand from a short list; commit messages with parens or `;` pass
        for cmd in ("git status", "git status -s", "git add -A", "git add src/a.py", "git commit -m 'fix(hooks): a; b | c'",
                    'git commit -m "x (y)"', "git commit -m '--output x'", "git commit -a -m wip", "git log --oneline -n 5", "git log -S foo",
                    "git log --stat -- src", "git diff", "git diff --stat HEAD~1", "git diff --no-ext-diff", "git show HEAD", "git show HEAD:README.md",
                    "git rev-parse HEAD", "git rev-parse --short HEAD", "git branch", "git branch -a", "git branch -vv", "git branch -a -v", "git branch -r", "git branch --list", "git branch -l", "git branch --show-current", "git branch --no-color",
                    "git -C /abs/wt commit -m 'x'", "git -C 'dir with space' status", "git -C rel/dir log -n 3", "git -C \"/wt\" add -A", "git --no-pager -C /wt status",
                    "git -C /wt --no-pager log", "git -C log status",
                    "git --no-pager log", "git --no-optional-locks status", "git log -- 'src/[ab]*.go'"):
            assert bash(cmd)[0] == "allow", cmd
        for cmd in ("git -c core.fsmonitor=x status", "git status; ls", "git status | cat", "git status && ls", "ls", "git status > f",
                    "git status $(id)", 'git commit -m "$(id)"', 'git commit -m "`id`"', "git status\\\nls", "git commit -m 'unclosed",
                    "git log -c", "git --config-env=a=B status", "git --exec-path=/x status", "gitk", "env git status", "git status &",
                    "git status #x", "git st*", "git status\nls", "", None, ["git status"], "git", "git ",
                    # not git: a script the repo ships, a name that merely ends in git
                    "./git status", "legit status", "/usr/bin/git status", "GIT=1 git status", "git2 status",
                    # a glob outside quotes (it only expands to paths, but * ? [ ] stay refused: quote it, see the allowed list)
                    "git log -- src/[ab].go", "git log -- src/*.go", "git log -- src/a?.go", "git log -- src/]",
                    # subcommands that run a command of the agent's choosing, or are not on the list
                    "git rebase -x 'touch PWN' HEAD^", "git rebase -i HEAD~2", "git config alias.x '!sh -c id'", "git x",
                    "git config core.fsmonitor 'cmd'", "git config user.name x", "git submodule foreach 'id'", "git fetch --upload-pack='cmd' .",
                    "git fetch", "git push", "git pull", "git clone x", "git checkout .", "git reset --hard", "git stash", "git merge x",
                    "git cherry-pick x", "git bisect run id", "git filter-branch --tree-filter id", "git am x", "git apply x", "git clean -fd",
                    "git worktree add x", "git remote add o x", "git tag x", "git restore .", "git rm x", "git mv a b", "git grep x",
                    # output to a file, external diff, and the other options that run or write: also their abbreviations
                    "git diff --output=/tmp/x", "git diff --output /tmp/x", "git log --output=x", "git show --output=x", "git diff --outp=x",
                    "git diff --ext-diff", "git log -p --ext-diff", "git diff --ext-d", "git diff --exec-path=x", "git status --upload-pack=x",
                    "git log --git-dir=x", "git --git-dir=x status", "git --work-tree=x status", "git log --work-tree x", "git --exec-path status",
                    "git -C", "git -C /wt", "git -C /wt -C /x status", "git -C /wt status -C", "git -C -c status", "git -C --git-dir=x status", "git -C /a;ls status",
                    "git -C $HOME status", "git -C /wt -c core.fsmonitor=x status", "git -C /wt --git-dir=x log", "git -Cdir status", "git -C '' ", "git -C /wt rebase -x id",
                    "git status -C /wt", "git log -C", "git commit -C HEAD", "git commit -a -C HEAD", "git -C /wt branch -f main HEAD~1",  "git log --config-env=a=B", "git status --config-env a=B", "git --namespace=a status", "git -p status", "git --paginate log", "git --bare status",
                    "git status -c", "git commit -c HEAD", "git commit -m x -c HEAD", "git log -m --output=x",
                    # branch is list only
                    "git branch -D x", "git branch -d x", "git branch -m a b", "git branch -M a b", "git branch -c a b", "git branch -C a b",
                    "git branch --delete x", "git branch --move a b", "git branch --copy a b", "git branch -vd x", "git branch --edit-description", "git branch -f main HEAD~1", "git branch -f", "git branch --track", "git branch -u", "git branch -m", "git branch newb", "git branch -u origin/x",
                    "git branch --set-upstream-to=main", "git branch --track x y", "git branch --list 'feat*'", "git branch -a x", "git branch -fv",
                    "git branch --format=%(refname)", "git branch --contains HEAD", "git branch --unset-upstream", "git branch --force x y", "git branch -- x"):
            assert bash(cmd)[0] == "deny", cmd
        # a stuck agent: after the limit it may Read an existing handoff (Write needs a prior Read) and is told how to finish
        for name in ("HANDOFF.md", "HANDOFF-2.md", "sub/HANDOFF-x.md"):
            r = call("Read", "a1", ti={"file_path": os.path.join(d, name)})
            assert r[0] == "allow" and r[1].endswith(" handoff-read"), (name, r)
        for name in ("NOT-HANDOFF.md", "HANDOFF.md.bak", "handoff.md", "README.md"):
            assert call("Read", "a1", ti={"file_path": os.path.join(d, name)})[0] == "deny", name
        assert call("Read", "a1", ti={"file_path": 5})[0] == "deny" and call("Read", "a1", ti={})[0] == "deny"
        r = call()
        for word in ("HANDOFF.md", "HANDOFF-<n>.md", "30 lines", "ONE plain git command per call", "`&&`", "`$(...)`", "single quotes",
                     "`handoff: <path> <sha>`", "`git -C <dir>`"):
            assert word in r[2], (word, r[2])
        # the handoff exemption checks the path: never under .claude, .git or .z0-harness, never a symlink; outside the project is fine
        for p in ("/p/.claude/rules/HANDOFF.md", "/p/.claude/agents/HANDOFF.md", "/p/.git/HANDOFF.md", "/p/.z0-harness/HANDOFF.md",
                  ".claude/rules/HANDOFF.md", "x/../.git/HANDOFF.md", "/p/.claude/HANDOFF-2.md", ".git/HANDOFF.md",
                  "/p/.Claude/rules/HANDOFF.md", "/p/.CLAUDE/agents/HANDOFF.md", "/p/.GIT/HANDOFF.md", "/p/.Z0-Harness/HANDOFF.md",
                  "/p/.windsurf/rules/HANDOFF.md", "/p/.cursor/rules/HANDOFF.md", "/p/.github/instructions/HANDOFF.instructions.md",
                  "/p/.Windsurf/HANDOFF.md", "/p/.CURSOR/HANDOFF.md", "/p/.GitHub/HANDOFF.md"):
            for tool in ("Read", "Write", "Edit"):
                ti = {"file_path": p, "content": "x\n"}
                assert call(tool, "a1", ti=ti, cwd=d)[0] == "deny", (tool, p)
        assert call("Write", "a1", ti={"file_path": "HANDOFF.md", "content": "x\n"}, cwd="/p/.claude/rules")[0] == "deny"  # via the cwd
        assert call("Read", "a1", ti={"file_path": "../.git/HANDOFF.md"}, cwd="/p/x")[0] == "deny"
        os.makedirs(os.path.join(d, "p", ".claude", "rules"))  # a symlinked parent folder into a rules folder (existing, so realpath sees it)
        os.symlink(os.path.join(d, "p", ".claude", "rules"), os.path.join(d, "rl"))
        for tool in ("Read", "Write", "Edit"):
            assert call(tool, "a1", ti={"file_path": os.path.join(d, "rl", "HANDOFF.md"), "content": "x\n"})[0] == "deny", tool
            assert call(tool, "a1", ti={"file_path": "rl/HANDOFF.md", "content": "x\n"}, cwd=d)[0] == "deny", tool
        etc = os.path.join(d, "etc")
        open(etc, "w").write("secret\n")
        os.symlink(etc, os.path.join(d, "HANDOFF-pw.md"))
        for tool in ("Read", "Write", "Edit"):
            assert call(tool, "a1", ti={"file_path": os.path.join(d, "HANDOFF-pw.md"), "content": "x\n"})[0] == "deny", tool
        assert call("Read", "a1", ti={"file_path": "HANDOFF-pw.md"}, cwd=d)[0] == "deny"  # relative, resolved against cwd
        assert open(etc).read() == "secret\n"
        os.makedirs(os.path.join(d, "wt", "sub"))
        for p in ("wt/sub/HANDOFF.md", "wt/HANDOFF-2.md", "wt/sub/HANDOFF-new.md"):
            assert call("Read", "a1", ti={"file_path": os.path.join(d, p)})[0] == "allow", p  # also a file that does not exist
        assert call("Write", "a1", ti={"file_path": os.path.join(d, "wt/sub/HANDOFF.md"), "content": "x\n"})[0] == "allow"  # resets
        for _ in range(41):
            call("Read", "a1")
        assert call("Write", "a1", ti={"file_path": os.path.join(d, "wt/HANDOFF-2.md"), "content": "x\n"})[0] == "allow" and count("a1") == 0
        for _ in range(41):
            call("Read", "a1")
        # work tree root: only the folders BELOW the nearest ancestor holding a `.git` entry are judged (a Claude Code worktree lives in
        # <project>/.claude/worktrees/<name>); a `.git` planted inside a refused folder makes no root; `..` is collapsed as text AND resolved
        fx = os.path.join(d, "fx")

        def mk(*parts, **kw):
            p = os.path.join(fx, *parts)
            os.makedirs(p, exist_ok=True)
            if kw.get("git"):
                open(os.path.join(p, ".git"), "w").write("gitdir: x\n")
            return p
        seq = [0]

        def over_write(path, tool="Write", **kw):
            seq[0] += 1
            aid = "wt%d" % seq[0]
            for _ in range(41):
                call("Read", aid)
            return call(tool, aid, ti={"file_path": path, "content": "x\n"}, **kw)

        def allowed(path, tool="Write"):
            r = over_write(path, tool)
            assert r[0] == "allow" and "reset" in r[1], (path, r)

        def refused(path, folder, tool="Write", **kw):
            r = over_write(path, tool, **kw)
            assert r[0] == "deny" and ("`%s`" % folder) in r[2] and "refused" in r[2] and "work tree root" in r[2], (path, r)

        P = mk("P")
        mk("P", ".git")  # the project is a repo; a worktree of Claude Code inside it
        wtx = mk("P", ".claude", "worktrees", "x", git=True)
        mk("P", ".claude", "worktrees", "x", "sub")
        allowed(os.path.join(wtx, "HANDOFF.md"))
        allowed(os.path.join(wtx, "sub", "HANDOFF-2.md"))
        allowed(os.path.join(wtx, "HANDOFF.md"), "Edit")
        assert call("Read", "a1", ti={"file_path": os.path.join(wtx, "HANDOFF.md")})[0] == "allow"
        proj = mk("h", ".github", "work", "proj", git=True)  # a repo under a .github ancestor
        allowed(os.path.join(proj, "HANDOFF.md"))
        wt2 = mk("Q", ".claude", "worktrees", "y", git=True)  # layout accepted without a repo around it
        allowed(os.path.join(wt2, "HANDOFF.md"))
        rules = mk("P", ".claude", "rules")
        refused(os.path.join(rules, "HANDOFF.md"), ".claude")
        refused(os.path.join(P, ".claude", "agents", "HANDOFF.md"), ".claude")
        open(os.path.join(rules, ".git"), "w").write("gitdir: x\n")  # planted: does not make `.claude/rules` a root
        refused(os.path.join(rules, "HANDOFF.md"), ".claude")
        deep = mk("P", ".claude", "rules", "sub", git=True)  # planted deeper, a repo around it
        refused(os.path.join(deep, "HANDOFF.md"), ".claude")
        planted = mk("R", ".claude", "rules", git=True)  # planted, no repo around it
        refused(os.path.join(planted, "HANDOFF.md"), ".claude")
        refused(os.path.join(wtx, ".claude", "rules", "HANDOFF.md"), ".claude")  # inside a worktree
        refused(os.path.join(wtx, ".github", "HANDOFF.md"), ".github")
        refused(os.path.join(P, ".git", "HANDOFF.md"), ".git")
        refused(os.path.join(mk("noroot"), ".cursor", "rules", "HANDOFF.md"), ".cursor")  # no `.git` anywhere: whole path
        # `..` as Claude Code writes it (collapsed as text) and as the file system resolves it
        cc = mk("cc", ".claude")
        os.makedirs(os.path.join(fx, "cc", "side", "inner"))
        os.symlink(os.path.join(fx, "cc", "side"), os.path.join(cc, "sub"))
        refused(os.path.join(cc, "sub", "..", "HANDOFF.md"), ".claude")  # text: cc/.claude/HANDOFF.md; real: cc/HANDOFF.md
        refused(os.path.join(fx, "x", "..", ".claude", "HANDOFF.md"), ".claude")
        mk("cc2", ".claude")
        allowed(os.path.join(fx, "cc2", ".claude", "..", "HANDOFF.md"))
        refused(os.path.join(cc, "sub", "HANDOFF.md"), ".claude")  # the real folder is cc/side, the written path says .claude
        mk("P", ".cursor", "worktrees", "z", git=True)  # planted look-alike of the layout: only `.claude/worktrees/<name>` counts
        refused(os.path.join(P, ".cursor", "worktrees", "z", "HANDOFF.md"), ".cursor")
        mk("R2", ".claude", git=True)  # planted in the refused folder itself, no repo around it
        refused(os.path.join(fx, "R2", ".claude", "HANDOFF.md"), ".claude")
        # the reason names why for the other refusals too
        os.symlink(etc if False else os.path.join(d, "somewhere"), os.path.join(fx, "noroot", "HANDOFF-ln.md"))
        r = over_write(os.path.join(fx, "noroot", "HANDOFF-ln.md"))
        assert r[0] == "deny" and "symlink" in r[2] and "refused" in r[2], r
        r = over_write(os.path.join(fx, "noroot", "NOT-HANDOFF.md"))
        assert r[0] == "deny" and "refused" not in r[2], r  # not a handoff attempt: the plain text
        # below the limit a handoff write is just a call: allowed, counted, NOT a reset (the brief resets only over the limit)
        for _ in range(10):
            call("Read", "below")
        r = handoff(aid="below")
        assert r[0] == "allow" and "reset" not in r[1] and r[1].startswith("n=11 ") and count("below") == 11, r
        r = handoff(tool="Edit", aid="below")
        assert r[0] == "allow" and "reset" not in r[1] and count("below") == 12, r
        # the old bug (process.md #2): 40 calls, one accepted handoff, 200 more calls: call 241 must be denied
        a = "old-bug"
        for _ in range(40):
            assert call("Read", a)[0] == "allow"
        assert call("Read", a)[0] == "deny"
        r = handoff(aid=a)
        assert r[0] == "allow" and "handoff-reset" in r[1] and count(a) == 0, r
        decisions = [call("Read", a)[0] for _ in range(200)]
        assert decisions[:40] == ["allow"] * 40 and decisions[40:] == ["deny"] * 160, decisions
        assert count(a) == 200
        # HANDOFF-x.md and nested paths reset; look-alikes do not; case matters; Edit resets with its own note
        for name, ok in (("HANDOFF-x.md", True), ("sub/HANDOFF.md", True), ("HANDOFF.md.bak", False), ("NOT-HANDOFF.md", False),
                         ("handoff.md", False), ("HANDOFF.txt", False), ("HANDOFF", False), ("x/HANDOFF.md/", False)):
            a = "n" + str(len(name)) + name[-4:].replace(".", "").replace("/", "")
            for _ in range(41):
                call("Read", a)
            os.makedirs(os.path.join(d, "sub"), exist_ok=True)
            r = handoff(name, a)
            assert (r[0] == "allow" and count(a) == 0) == ok, (name, r)
        for _ in range(41):
            call("Read", "ed")
        r = handoff(tool="Edit", aid="ed")
        assert r[0] == "allow" and "edit-reset" in r[1] and count("ed") == 0, r
        # a Write with 31 lines is denied (reason: shorten) and does not reset; 30 lines is fine (with or without final newline)
        for _ in range(41):
            call("Read", "l31")
        r = handoff(aid="l31", lines=31)
        assert r[0] == "deny" and "shorten" in r[2] and count("l31") == 42, r
        assert handoff(aid="l31", lines=30)[0] == "allow" and count("l31") == 0
        for _ in range(41):
            call("Read", "l31")
        assert call("Write", "l31", ti={"file_path": os.path.join(d, "HANDOFF.md"), "content": "x\n" * 29 + "y"})[0] == "allow"
        assert call("Write", "l31", ti={"file_path": os.path.join(d, "HANDOFF.md"), "content": "x\n" * 30 + "y"})[0] == "deny"
        assert call("Write", "l31", ti={"file_path": os.path.join(d, "HANDOFF.md"), "content": "x" * 99999})[0] == "allow"  # one long line
        r = handoff(aid="l31", lines=31)  # the rule holds under the limit too
        assert r[0] == "deny", r
        # a HANDOFF*.md that is a directory or a symlink is not a handoff; a missing content is not one either
        for _ in range(41):
            call("Read", "dirs")
        os.mkdir(os.path.join(d, "HANDOFF-dir.md"))
        os.symlink(os.path.join(d, "somewhere"), os.path.join(d, "HANDOFF-link.md"))
        for name in ("HANDOFF-dir.md", "HANDOFF-link.md"):
            for tool in ("Write", "Edit"):
                assert handoff(name, "dirs", tool)[0] == "deny" and count("dirs") > 40, (name, tool)
        assert call("Write", "dirs", ti={"file_path": "HANDOFF-dir.md", "content": "x\n"}, cwd=d)[0] == "deny"  # relative: against cwd
        assert call("Write", "dirs", ti={"file_path": "HANDOFF-link.md", "content": "x\n"}, cwd=d)[0] == "deny"
        assert call("Write", "dirs", ti={"file_path": os.path.join(d, "HANDOFF.md")})[0] == "deny"
        assert call("Write", "dirs", ti={"file_path": os.path.join(d, "HANDOFF.md"), "content": 5})[0] == "deny"
        assert call("Write", "dirs", ti={"file_path": 7})[0] == "deny"
        assert call("Write", "dirs", ti="x")[0] == "deny"
        # a relative handoff path is judged against the input cwd
        assert handoff("HANDOFF.md", "dirs", cwd=d)[0] == "allow" and count("dirs") == 0
        # story 4b: the tool SubagentHandback is never denied, at the call limit or the context limit; it is counted, not reset; no other
        # tool is exempt, not even a name that contains or starts with it, nor a case variant
        for _ in range(41):
            call(aid="hb")
        assert call(aid="hb")[0] == "deny" and count("hb") == 42
        for ti in ({"message": "handoff: /wt/HANDOFF.md abc1234"}, {"message": "stopped: test"}, {}, None, {"message": 5}, "x", {"file_path": 5}):
            c0 = count("hb")
            r = call("SubagentHandback", "hb", ti=ti if ti is not None else {})
            assert r[0] == "allow" and r[1].startswith("n=%d " % (c0 + 1)) and "exempt" in r[1] and r[2] == "", (ti, r)
            assert count("hb") == c0 + 1  # counted, and a handback is no reset
        assert call("Read", "hb")[0] == "deny"  # still over the limit afterwards
        for t in ("SubagentHandbackX", "XSubagentHandback", "mcp__x__SubagentHandback", "mcp__SubagentHandback", "subagenthandback", "SUBAGENTHANDBACK",
                  "SubagentHandback ", " SubagentHandback", "SubagentHandback\n", "Subagent Handback", "SubagentHandback.py", "Handback", "Read", "Bash",
                  "Edit", "Write", "Agent", "SendMessage", "Task", "", None, 5, ["SubagentHandback"]):
            assert call(t, "hb", ti={"message": "stopped: x"})[0] == "deny", t
        # the context limit: a transcript of 130k tokens, the handback still goes through, Read does not
        os.makedirs(os.path.join(d, "hbt", "s", "subagents"))
        open(os.path.join(d, "hbt", "s", "subagents", "agent-hbc.jsonl"), "w").write(
            json.dumps({"type": "assistant", "message": {"usage": {"input_tokens": 1, "cache_read_input_tokens": 130000, "cache_creation_input_tokens": 0}}}) + "\n")
        hbp = os.path.join(d, "hbt", "s.jsonl")
        assert call("Read", "hbc", transcript_path=hbp)[0] == "deny"
        r = call("SubagentHandback", "hbc", ti={"message": "stopped: test"}, transcript_path=hbp)
        assert r[0] == "allow" and "exempt" in r[1] and count("hbc") == 2, r
        assert call("SubagentHandbackX", "hbc", transcript_path=hbp)[0] == "deny"
        # whatever goes wrong with the count, a handback is allowed: read-only state, a symlinked calls dir, a count file that is a FIFO
        with tempfile.TemporaryDirectory() as out:
            os.rename(cdir, cdir + "-hb")
            os.symlink(out, cdir)
            assert call("SubagentHandback", "hbe")[0] in ("allow", "error") and os.listdir(out) == []
            os.unlink(cdir)
            os.rename(cdir + "-hb", cdir)
        os.mkfifo(os.path.join(cdir, "hbf"))
        assert call("SubagentHandback", "hbf")[0] in ("allow", "error")
        os.unlink(os.path.join(cdir, "hbf"))
        # the exemption is for subagents' counted calls only: the lead has no agent_id and is never counted, as before
        assert call("SubagentHandback", None) == ("allow", "main", "")
        # roles: general-purpose and unknown names count; Explore and Plan do not; the list is configurable
        assert call(aid="gp", atype="general-purpose")[1].startswith("n=1 ") and call(aid="gp", atype="whatever")[1].startswith("n=2 ")
        assert call(aid="gp", atype=None)[1].startswith("n=3 ") and call(aid="gp", atype=7)[1].startswith("n=4 ")
        for t in ("Explore", "Plan"):
            for _ in range(60):
                assert call(aid="ex-" + t, atype=t)[0] == "allow"
            assert count("ex-" + t) == 0
        assert call(aid="ex", atype="explore")[1].startswith("n=1 "), "case-sensitive"
        os.makedirs(os.path.join(d, ".z0-harness"), exist_ok=True)
        cfgp = os.path.join(d, ".z0-harness", "config.json")
        open(cfgp, "w").write('{"phase_calls": 2, "phase_exempt": ["Reviewer"]}')
        assert [call(aid="cf")[0] for _ in range(3)] == ["allow", "allow", "deny"]
        assert call(aid="rv", atype="Reviewer")[1].startswith("exempt") and call(aid="rv2", atype="Plan")[1].startswith("n=1 ")
        os.remove(cfgp)
        # two agents, two counts
        for _ in range(41):
            call(aid="s1")
        assert call(aid="s1")[0] == "deny" and call(aid="s2")[1].startswith("n=1 ") and count("s2") == 1
        # main session: no agent_id (or empty/null) -> allow, nothing counted
        before = sorted(os.listdir(cdir))
        for _ in range(60):
            assert call(aid=None) == ("allow", "main", "")
        assert decide({"tool_name": "Read", "agent_id": "", "agent_type": "x"}, _hook.config()) == ("allow", "main", "")
        assert decide({"tool_name": "Read", "agent_id": None}, _hook.config()) == ("allow", "main", "")
        assert sorted(os.listdir(cdir)) == before
        # bad agent ids: never a file name
        for bad in ("../x", "a/b", "a b", "", "x" * 65, "a\n", "é", "..", ".", 5, ["a"], {"a": 1}, True):
            r = decide({"tool_name": "Read", "agent_id": bad, "agent_type": "general-purpose"}, _hook.config())
            assert r[0] == "allow" and r[1] in ("bad-agent-id", "main"), (bad, r)
        assert call(aid="x" * 64)[1].startswith("n=1 ") and call(aid="A_b-9")[1].startswith("n=1 ")
        assert sorted(os.listdir(cdir)) == sorted(before + ["x" * 64, "A_b-9"]), os.listdir(cdir)
        # context rule: last assistant usage in the subagent transcript, only the last 64 KB, never a deny on anything odd
        proj = os.path.join(d, "t")
        os.makedirs(os.path.join(proj, "sess", "subagents"))
        tp = os.path.join(proj, "sess.jsonl")
        tf = os.path.join(proj, "sess", "subagents", "agent-c1.jsonl")

        def usage(i, c, w):
            return json.dumps({"type": "assistant", "message": {"usage": {"input_tokens": i, "cache_read_input_tokens": c,
                                                                           "cache_creation_input_tokens": w, "output_tokens": 9999}}}) + "\n"
        user = json.dumps({"type": "user", "message": {"content": "x"}}) + "\n"
        open(tf, "w").write(usage(1, 1, 1) + usage(2, 100000, 30000) + user)
        r = call(aid="c1", transcript_path=tp)
        assert r[0] == "deny" and "130002 tokens" in r[2] and r[1].startswith("n=1 "), r
        assert call("Bash", "c1", ti={"command": "git status"}, transcript_path=tp)[0] == "allow"
        assert handoff(aid="c1", transcript_path=tp)[0] == "allow" and count("c1") == 0
        open(tf, "w").write(usage(2, 100000, 20000) + user)  # 120002 > 120000
        assert call(aid="c1", transcript_path=tp)[0] == "deny"
        open(tf, "w").write(usage(0, 100000, 20000) + user)  # 120000 is not over
        assert call(aid="c1", transcript_path=tp)[0] == "allow"
        open(tf, "w").write(usage(2, 100000, 30000) + "x" * 70000 + "\n" + user)  # the usage line is beyond the last 64 KB
        assert call(aid="c1", transcript_path=tp)[0] == "allow"
        open(tf, "w").write("y" * 80000 + "\n" + usage(2, 100000, 30000) + user)  # a cut first line is dropped, the rest read
        assert call(aid="c1", transcript_path=tp)[0] == "deny"
        for odd in ("garbage\n", "", "{}\n", '{"type":"assistant"}\n', '{"type":"assistant","message":{"usage":[]}}\n',
                    json.dumps({"type": "assistant", "message": {"usage": {"input_tokens": "999999"}}}) + "\n",  # a string, not an int
                    json.dumps({"type": "assistant", "message": {"usage": {"input_tokens": True, "cache_read_input_tokens": 10 ** 9}}}) + "\n",
                    json.dumps({"type": "assistant", "message": {"usage": {"input_tokens": -1, "cache_read_input_tokens": 10 ** 9}}}) + "\n",
                    '{"type":"user","message":{"usage":{"input_tokens":999999}}}\n', "\x00\xff\n"):
            open(tf, "w").write(odd)
            assert call(aid="c1", transcript_path=tp)[0] == "allow", odd
        open(tf, "wb").write(b"\xff\xfe" + usage(2, 100000, 30000).encode())
        assert call(aid="c1", transcript_path=tp)[0] == "allow", "bad utf-8"
        os.remove(tf)
        for tpx in (tp, None, 5, "", "/nonexistent/x.jsonl", os.path.join(proj, "sess"), tp + "x", proj + "/sess.jsonl/../sess.jsonl"):
            assert call(aid="c1", transcript_path=tpx)[0] == "allow", tpx
        os.mkfifo(tf)  # a FIFO as transcript: no hang, no deny
        assert call(aid="c1", transcript_path=tp)[0] == "allow"
        os.remove(tf)
        os.symlink("/dev/zero", tf)
        assert call(aid="c1", transcript_path=tp)[0] == "allow"
        os.remove(tf)
        # a symlinked calls dir or count file never writes through; one error line, allow
        with tempfile.TemporaryDirectory() as out:
            os.rename(cdir, cdir + "-old")
            os.symlink(out, cdir)
            assert call(aid="sl")[0] == "error" and os.listdir(out) == []
            os.unlink(cdir)
            os.mkdir(cdir)
            victim = os.path.join(out, "v")
            open(victim, "w").write("keep\n")
            os.symlink(victim, os.path.join(cdir, "sl"))
            assert call(aid="sl")[0] == "error" and open(victim).read() == "keep\n"
            os.unlink(os.path.join(cdir, "sl"))
            os.mkfifo(os.path.join(cdir, "sl"))  # no hang
            assert call(aid="sl")[0] == "error"
            os.unlink(os.path.join(cdir, "sl"))
            # a reset must not truncate through a symlink either
            for _ in range(41):
                call(aid="rs")
            os.rename(os.path.join(cdir, "rs"), os.path.join(out, "rs"))
            os.symlink(os.path.join(out, "rs"), os.path.join(cdir, "rs"))
            assert call("Read", "rs")[0] == "error" and os.path.getsize(os.path.join(out, "rs")) == 41
            r = handoff(aid="rs")
            assert r[0] == "error" and os.path.getsize(os.path.join(out, "rs")) == 41, r
        # a reset that cannot be done is an error line, the call is still allowed (not a deny, not a silent reset)
        for _ in range(41):
            call(aid="rf")
        real_trunc, _hook.safe_truncate = _hook.safe_truncate, lambda *a, **k: False
        try:
            r = handoff(aid="rf")
        finally:
            _hook.safe_truncate = real_trunc
        assert r[0] == "error" and r[1].startswith("reset-failed") and count("rf") == 42, r
        r = handoff(aid="rf")  # and the real truncate works again
        assert r[0] == "allow" and count("rf") == 0, r
        # end to end through the real entry point: deny JSON on stdout, rc 0, one log line per decision
        lp = os.path.join(d, ".z0-harness", "state", "hooks.log")

        def run(stdin):
            r = subprocess.run([sys.executable, here], input=stdin, capture_output=True, text=True, timeout=20,
                               env=dict(os.environ, CLAUDE_PROJECT_DIR=d))
            assert r.returncode == 0 and r.stderr == "", (r.returncode, r.stderr)
            return r.stdout

        for _ in range(41):
            call(aid="e2e")
        n0 = 0
        out = json.loads(run(json.dumps({"tool_name": "Read", "tool_input": {}, "agent_id": "e2e", "agent_type": "general-purpose"})))
        assert out["hookSpecificOutput"]["permissionDecision"] == "deny" and "HANDOFF.md" in out["hookSpecificOutput"]["permissionDecisionReason"]
        last = open(lp).read().splitlines()[-1]
        assert len(open(lp).read().splitlines()) == n0 + 1 and " phase deny Read n=42 agent=e2e over" in last, last
        hbo = run(json.dumps({"tool_name": "SubagentHandback", "tool_input": {"message": "stopped: x"}, "agent_id": "e2e", "agent_type": "general-purpose"}))
        last = open(lp).read().splitlines()[-1]
        assert hbo == "" and " phase allow SubagentHandback n=43 agent=e2e exempt handback" in last, (hbo, last)
        hbo = run(json.dumps({"tool_name": "mcp__x__SubagentHandback", "tool_input": {}, "agent_id": "e2e", "agent_type": "general-purpose"}))
        assert "deny" in hbo and " phase deny mcp__x__SubagentHandback n=44 " in open(lp).read().splitlines()[-1]
        assert run(json.dumps({"tool_name": "Read", "tool_input": {}})) == ""
        assert open(lp).read().splitlines()[-1].endswith(" phase allow Read main")
        # broken stdin: allow, one error line, no traceback
        for bad in ("", "not json{", "[]", '{"tool_name": 5, "agent_id": "zz"}', '{"agent_id": "zz", "tool_input": 5}'):
            n0 = len(open(lp).read().splitlines())
            assert run(bad) == "" and open(lp).read().splitlines()[-1].split(" ", 4)[2] in ("error", "allow"), bad
        n0 = len(open(lp).read().splitlines())
        assert run("not json{") == "" and len(open(lp).read().splitlines()) == n0 + 1 and " phase error " in open(lp).read().splitlines()[-1]
        # an `error` decision (the count cannot be written: calls/ is a symlink) goes through run() as an ALLOW with one `error` line, never a deny
        with tempfile.TemporaryDirectory() as out:
            os.rename(cdir, cdir + "-e2e")
            os.symlink(out, cdir)
            try:
                n0 = len(open(lp).read().splitlines())
                got = run(json.dumps({"tool_name": "Read", "tool_input": {}, "agent_id": "er1", "agent_type": "general-purpose"}))
                lines = open(lp).read().splitlines()
                assert got == "" and len(lines) == n0 + 1 and lines[-1].endswith(" phase error Read count-failed agent=er1"), (got, lines[-1])
                assert os.listdir(out) == []
            finally:
                os.unlink(cdir)
                os.rename(cdir + "-e2e", cdir)
    # the user's real ~/.claude: no handoff below it, by any spelling (case, `..`, a symlinked folder), and no false refusal beside it
    real_home = os.environ.get("HOME")
    with tempfile.TemporaryDirectory() as hd:
        hd = os.path.realpath(hd)
        try:
            os.environ["HOME"] = hd
            os.makedirs(os.path.join(hd, ".claude", "agents"))
            for d in (".claude2", "proj", "other"):
                os.makedirs(os.path.join(hd, d))
            os.symlink(os.path.join(hd, ".claude", "agents"), os.path.join(hd, "proj", "lnk"))
            os.symlink(os.path.join(hd, ".claude"), os.path.join(hd, "lc"))
            for p in (".claude/HANDOFF.md", ".claude/agents/HANDOFF.md", ".claude/new/deep/HANDOFF.md", ".CLAUDE/HANDOFF.md", ".Claude/agents/HANDOFF-2.md",
                      "proj/../.claude/HANDOFF.md", "proj/lnk/HANDOFF.md", "lc/HANDOFF.md", "lc/agents/HANDOFF.md", ".claude//agents/HANDOFF.md"):
                for tool in ("Write", "Edit", "Read"):
                    w = handoff_path_why(tool, os.path.join(hd, p), "/")
                    assert w and "~/.claude" in w, (tool, p, w)
            w = handoff_path_why("Write", ".claude/HANDOFF.md", hd)  # a relative path, resolved against the cwd
            assert w and "~/.claude" in w, w
            for p in ("HANDOFF.md", ".claude2/HANDOFF.md", "proj/HANDOFF.md", "other/HANDOFF.md", "proj/x/../HANDOFF.md"):
                assert handoff_path_why("Write", os.path.join(hd, p), "/") is None, p
        finally:
            if real_home is None:
                os.environ.pop("HOME", None)
            else:
                os.environ["HOME"] = real_home
    # a hostile clone: modules and pycs planted next to the hook never run when it is started by its real fragment command
    def check(proj, stdout):
        assert stdout == "" and open(os.path.join(proj, ".z0-harness", "state", "hooks.log")).read().splitlines()[-1].endswith(" phase allow Read main")

    _hook.planted_selftest("phase", lambda proj: json.dumps({"tool_name": "Read", "tool_input": {}}), check)
    print("phase ok")


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:
        _test()
    else:
        _hook.run("phase", decide)
