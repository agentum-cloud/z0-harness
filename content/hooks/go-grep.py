# Fail-open hooks catch every error on purpose and the code is tested by its own --test: style rules are off for this file.
# ruff: noqa
# ruff: noqa: PGH004, RUF105
# fmt: off
"""go-grep: PreToolUse hook (matcher Bash) of the go profile, friction. In a Go project, an agent finds a Go symbol with gopls (references, call
hierarchy, implementations), not with grep: grep also finds comments, strings and homonyms, and costs the tokens of every hit.

Refused (deny JSON with the command to use) only when ALL of these hold, for one simple command of the line:
- the program is grep, egrep, fgrep, rg or `git grep` (tokenized like no-skip.py: pipes, `&&`, `;`, quotes, wrappers such as `env`, `time`, `xargs`);
- the project has a go.mod or a _z0-docs/profile.json at its root;
- there is ONE pattern and it is a Go identifier query: a name with a lower-case letter followed by an upper-case one (`HandleRequest`,
  `wantsHyper`, `ErrNotFound`), alone or as `\\bName\\b`, `^Name`, `Name(`, `Name\\(`, or after `func ` (with or without a receiver);
- no -v, -i, -f, -c, -q; no second pattern;
- and it searches MANY GO FILES by an explicit choice: a recursive grep / rg / git grep whose every file filter is Go (`--include=*.go`,
  `-t go`, `-g '*.go'`, `-- '*.go'`), or two or more file arguments that end in `.go` (a glob such as `internal/*/*.go` counts).
Everything else is allowed on purpose, because a false refusal is worse than a miss: a word that is not CamelCase (`TODO`, `error`, `Server`),
a literal with a space or punctuation, a recursion with no Go filter (`grep -rn Foo .` may be after a document), a filter that also names
another kind of file, one named file (`grep -n Foo server.go`), a pipe that filters text (no file arguments, no -r), `ag`, `ack`, `find -exec
grep`, `xargs grep` of a list, `awk`/`sed` searches, a command inside `sh -c` or `$(..)`. It stops the habit of an honest agent; it is not a sandbox.
Any error allows the call and logs `error`; a command over 65536 characters, or one that does not parse, is allowed. Python 3.12+, stdlib only.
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
import re  # noqa: E402

try:  # the tokenizer of no-skip.py reads Bash commands; without it nothing can be judged and every call is allowed
    _ns = _load("no-skip")
except (Exception, SystemExit):  # _load exits on failure (one stderr line)
    _ns = None

HOOK = "go-grep"
MAX_LEN = 65536
GREPS = ("grep", "egrep", "fgrep", "rg")
GREP_VAL = set("eABCmfdD")                 # grep short options that take a value
RG_VAL = set("egtTABCmjMEfrd")             # rg short options that take a value (rg -r is a replacement, not a recursion)
NAME = r"[A-Za-z_][A-Za-z0-9_]*"
QUERY = re.compile(r"^(?:\\b|\^)?(?:func\s+(?:\([^)]*\)\s*)?)?(%s)(?:\\\(|\()?(?:\\b|\$)?$" % NAME)
HUMP = re.compile(r"[a-z0-9][A-Z]")
GOGLOB = re.compile(r"^(?:\*\*/)?\*\.go$")
REASON = ("go-grep: `%s` looks for a Go symbol with grep over Go files. Ask gopls instead: the LSP tool (references, incoming calls, implementations), "
          "or `gopls references -d file:line:col` / `gopls call_hierarchy file:line:col` from the module root (never -mod=mod). "
          "Grep stays open for text: a literal with a space, a word that is not CamelCase, or files of another kind (--include=*.md).")


def symbol(p):
    """The identifier of a pattern that asks for a Go symbol, or None."""
    m = QUERY.match(p)
    if not m:
        return None
    name = m.group(1)
    if len(name) >= 4 and HUMP.search(name):
        return name
    return None


def is_go_filter(v):
    return bool(GOGLOB.match(v))


def parse_grep(prog, args):
    """(patterns, files, go_filters, other_filters, recursive, blocked) of a grep / rg command line."""
    pats, files, go_f, other_f = [], [], [], []
    rec, blocked, i, val = prog == "rg", False, 0, (RG_VAL if prog == "rg" else GREP_VAL)
    only_files = False
    while i < len(args):
        a = args[i]
        i += 1
        if only_files or a == "-" or not a.startswith("-"):
            (files if pats else pats).append(a)
            continue
        if a == "--":
            only_files = True
            continue
        if a.startswith("--"):
            k, eq, v = a.partition("=")
            if k in ("--include", "--glob", "--type", "--regexp", "--file", "--exclude", "--exclude-dir", "--max-count", "--context", "--after-context",
                     "--before-context", "--directories", "--devices", "--iglob", "--type-not", "--type-add", "--replace", "--max-depth") and not eq and i < len(args):
                v, i = args[i], i + 1
            if k == "--include" or k == "--glob":
                (go_f if is_go_filter(v) else other_f).append(v)
            elif k == "--type":
                (go_f if v == "go" else other_f).append(v)
            elif k == "--regexp":
                pats.append(v)
            elif k in ("--file", "--invert-match", "--ignore-case", "--count", "--quiet", "--silent", "--files-with-matches", "--files", "--smart-case"):
                blocked = blocked or k != "--files-with-matches" and k != "--smart-case"
            elif k in ("--recursive", "--dereference-recursive"):
                rec = True
            continue
        j = 1
        while j < len(a):
            c = a[j]
            if c in val:
                v, j = a[j + 1:], len(a)
                if not v:
                    v, i = (args[i], i + 1) if i < len(args) else ("", i)
                if c == "e":
                    pats.append(v)
                elif c == "g" and prog == "rg":
                    (go_f if is_go_filter(v) else other_f).append(v)
                elif c == "t" and prog == "rg":
                    (go_f if v == "go" else other_f).append(v)
                elif c in "fT":
                    blocked = True
                break
            if c in "vicqL" or (c == "f"):
                blocked = True
            elif c in "rR" and prog != "rg":
                rec = True
            j += 1
    return pats, files, go_f, other_f, rec, blocked


def parse_git_grep(args):
    """The same for `git grep` args (after `grep`): always recursive over the tracked files; the pathspecs after `--` are the file filters."""
    pats, go_f, other_f, blocked, i, post = [], [], [], False, 0, False
    while i < len(args):
        a = args[i]
        i += 1
        if post:
            (go_f if is_go_filter(a) else other_f).append(a)
        elif a == "--":
            post = True
        elif a == "-e" and i < len(args):
            pats.append(args[i])
            i += 1
        elif a.startswith("-") and a != "-":
            if a.startswith("--"):
                blocked = blocked or a in ("--invert-match", "--ignore-case", "--count", "--quiet", "--file", "--and", "--or", "--not", "--all-match")
                if a in ("--max-depth", "--context", "--after-context", "--before-context", "--max-count") and i < len(args):
                    i += 1
            else:
                for k, c in enumerate(a[1:]):
                    if c in "vicqf":
                        blocked = True
                    if c in "ABCm" and k == len(a) - 2 and i < len(args):
                        i += 1
        elif not pats:
            pats.append(a)
        elif is_go_filter(a):
            go_f.append(a)  # `git grep Foo '*.go'` (a pathspec); a revision is not a filter
    return pats, [], go_f, other_f, True, blocked


def judge(words):
    """The symbol being searched when this simple command is a refused grep, else None."""
    _, prog, args = _ns.resolve(words)
    if prog == "git":
        k = 0
        while k < len(args) and args[k].startswith("-"):  # git's global options; -C and -c take a value
            k += 2 if args[k] in ("-C", "-c", "--git-dir", "--work-tree", "--namespace") else 1
        if k >= len(args) or args[k] != "grep":
            return None
        pats, files, go_f, other_f, rec, blocked = parse_git_grep(args[k + 1:])
    elif prog in GREPS:
        pats, files, go_f, other_f, rec, blocked = parse_grep(prog, args)
        if prog == "rg" and (args[:1] == ["--files"] or "--files" in args):
            return None
    else:
        return None
    if blocked or len(pats) != 1:
        return None
    name = symbol(pats[0])
    if not name:
        return None
    if prog != "git":
        gofiles = [f for f in files if f.endswith(".go")]
        if rec:
            if not go_f or other_f:
                return None
            return name
        # no recursion: two or more Go files named, or a glob of Go files; stdin filters and single files are allowed
        if files and len(gofiles) == len(files) and (len(files) >= 2 or any(c in files[0] for c in "*?[")):
            return name
        return None
    return name if go_f and not other_f else None


def has_go(proj):
    return any(os.path.isfile(os.path.join(proj, *p)) for p in (("go.mod",), (DOCS, "profile.json")))


def analyze(cmd):
    for words, _redirs, _subs in _ns.tokenize(cmd):
        name = judge(words)
        if name:
            return name
    return None


def decide(inp, cfg):
    ti = inp.get("tool_input")
    cmd = ti.get("command") if isinstance(ti, dict) else None
    if inp.get("tool_name") != "Bash" or not isinstance(cmd, str):
        return "allow", "not-bash", ""
    if _ns is None:
        return "allow", "no-tokenizer", ""
    if len(cmd) > MAX_LEN:
        return "allow", "too-long", ""
    if not has_go(_hook.project_dir()):
        return "allow", "not-go", ""
    try:
        name = analyze(cmd)
    except ValueError:
        return "allow", "unparsed", ""
    return ("deny", "symbol " + name, REASON % name) if name else ("allow", "ok", "")


def _test():
    import json
    import subprocess
    import tempfile

    me = os.path.abspath(__file__)
    assert _ns is not None, "no-skip.py is missing next to this hook"
    def J(c):
        try:
            return analyze(c)
        except ValueError:
            return None
    deny = [
        "grep -rn HandleRequest --include=*.go .", "grep -rn --include '*.go' HandleRequest internal", "grep -rnw wantsHyper --include=*.go .",
        "grep -R -e ErrNotFound --include=*.go .", "grep -rn 'func NewServer' --include=*.go .", "grep -rn 'func (s *Server) handleConn' --include=*.go .",
        "grep -rn '\\bHandleRequest\\(' --include=*.go .", "grep -rn 'HandleRequest(' --include=*.go .", "grep -rnE '^wantsHyper' --include=*.go .",
        "rg HandleRequest -t go", "rg -tgo HandleRequest", "rg HandleRequest --type go", "rg HandleRequest --type=go src", "rg HandleRequest -g '*.go'", "rg -n -g '**/*.go' ErrNotFound",
        "git grep -n HandleRequest -- '*.go'", "git grep -n HandleRequest '*.go'", "git grep -e ErrNotFound -- '*.go'", "git -C sub grep HandleRequest -- '*.go'",
        "grep -n HandleRequest a.go b.go", "grep -n HandleRequest internal/*/*.go", "grep -n HandleRequest *.go", "cd x && grep -rn HandleRequest --include=*.go . | head",
        "env LC_ALL=C grep -rn HandleRequest --include=*.go .", "time grep -rn HandleRequest --include=*.go .", "echo x; grep -rn HandleRequest --include=\"*.go\" .",
        "grep -rn --include=*.go -A3 HandleRequest .", "grep -rnA3 HandleRequest --include=*.go .", "/usr/bin/grep -rn HandleRequest --include=*.go .",
        "grep -rn Name_HandleRequest --include=*.go .", "grep -n HandleRequest -- -a.go -b.go", "git grep -nA 3 HandleRequest -- '*.go'", "grep -rln HandleRequest --include=*.go .",
    ]
    allow = [
        "grep -n HandleRequest a.go notes.txt", "git grep -nA 3 HandleRequest -- '*.md'",
        "grep -rn TODO --include=*.go .", "grep -rn error --include=*.go .", "grep -rn Server --include=*.go .", "grep -rn 'does not start' --include=*.go .",
        "grep -rn HandleRequest .", "grep -rn HandleRequest internal", "grep -rn HandleRequest --include=*.md .", "grep -rn HandleRequest --include=*.go --include=*.md .",
        "grep -rn HandleRequest --include=*.go --include=*.txt .", "grep -n HandleRequest server.go", "grep HandleRequest a.go", "cat x | grep HandleRequest", "ps ax | grep wantsHyper",
        "grep -rn HandleRequest --include=*.md . | wc -l >/dev/null || grep -i HandleRequest x", "grep -rniE HandleRequest --include=*.go .", "grep -rn -i HandleRequest --include=*.go .",
        "grep -rnv HandleRequest --include=*.go .", "grep -rcn HandleRequest --include=*.go .", "grep -rq HandleRequest --include=*.go .",
        "grep -rn -e HandleRequest -e wantsHyper --include=*.go .", "grep -rn -f pats --include=*.go .", "grep -rn 'Handle.*Request' --include=*.go .", "grep -rn 'HandleRequest foo' --include=*.go .",
        "grep -rn 'pkg.HandleRequest' --include=*.go .", "grep -rn Abc --include=*.go .", "grep -rn aB --include=*.go .", "grep -rn JSONDecode --include=*.go .",
        "rg HandleRequest", "rg HandleRequest -t md", "rg HandleRequest -t go -t md", "rg HandleRequest -g '*.md'", "rg HandleRequest -g '*.go' -g '*.md'", "rg HandleRequest -g '!*.go'",
        "rg -i HandleRequest -t go", "rg -v HandleRequest -t go", "rg --files -t go", "rg -r Foo HandleRequest -t md", "rg 'HandleRequest' docs/x.md",
        "git grep -n HandleRequest", "git grep -n HandleRequest -- docs", "git grep -n HandleRequest -- '*.md'", "git grep -n HandleRequest -- '*.go' '*.md'", "git grep -n HandleRequest HEAD",
        "git log --grep HandleRequest -- '*.go'", "git diff -- '*.go'", "git commit -m 'grep -rn HandleRequest --include=*.go .'", "echo grep -rn HandleRequest --include=*.go .",
        "ag HandleRequest --go", "ack --go HandleRequest", "find . -name '*.go' -exec grep -n HandleRequest {} +", "xargs grep HandleRequest < list", "awk '/HandleRequest/' a.go b.go",
        "sed -n '/HandleRequest/p' a.go b.go", "sh -c 'grep -rn HandleRequest --include=*.go .'", "grep -rn 'unclosed HandleRequest --include=*.go .", "", "ls", "grep", "grep -", "rg", "git", "git grep",
        "grep -rn HandleRequest --include", "grep -e", "rg -t", "rg -g", "git grep -e",
    ]
    bad = [c for c in deny if not J(c)] + [c for c in allow if J(c)]
    assert not bad, bad
    assert symbol("HandleRequest") == "HandleRequest" and symbol("Idem") is None and symbol("abc") is None and symbol("") is None
    assert is_go_filter("*.go") and is_go_filter("**/*.go") and not is_go_filter("*.gox") and not is_go_filter("x.go") and not is_go_filter("!*.go")

    with tempfile.TemporaryDirectory() as d:
        goproj = os.path.join(d, "g")
        plain = os.path.join(d, "p")
        for p in (goproj, plain, os.path.join(d, "h")):
            os.makedirs(p)
        open(os.path.join(goproj, "go.mod"), "w").write("module m\n")
        os.makedirs(os.path.join(d, "h", DOCS))
        open(os.path.join(d, "h", DOCS, "profile.json"), "w").write("{}")
        logp = os.path.join(goproj, ".z0-harness", "state", "hooks.log")
        cmd = "grep -rn HandleRequest --include=*.go ."

        def run(proj, raw, env=None):
            if not isinstance(raw, str):
                raw = json.dumps(raw)
            e = dict(os.environ, CLAUDE_PROJECT_DIR=proj)
            r = subprocess.run([sys.executable, "-B", me], input=raw, capture_output=True, text=True, env=e, timeout=20)
            assert r.returncode == 0 and r.stderr == "", (r.returncode, r.stderr)
            return ("deny" if r.stdout.strip() else "allow"), r.stdout

        bash = lambda c: {"tool_name": "Bash", "tool_input": {"command": c}}
        dec, out = run(goproj, bash(cmd))
        o = json.loads(out)["hookSpecificOutput"]
        assert dec == "deny" and o["permissionDecision"] == "deny" and "HandleRequest" in o["permissionDecisionReason"] and "gopls" in o["permissionDecisionReason"], out
        assert run(os.path.join(d, "h"), bash(cmd))[0] == "deny", "_z0-docs/profile.json counts as a go project"
        assert run(plain, bash(cmd))[0] == "allow", "not a go project"
        assert run(goproj, bash("grep -rn TODO --include=*.go ."))[0] == "allow"
        assert run(goproj, {"tool_name": "Read", "tool_input": {"file_path": "x"}})[0] == "allow"
        assert run(goproj, bash(cmd + " #" + "x" * 70000))[0] == "allow"
        # without no-skip.py next to it the hook allows everything and says so in the log
        alone = os.path.join(d, "alone")
        os.makedirs(alone)
        for n in ("go-grep.py", "_hook.py"):
            open(os.path.join(alone, n), "w").write(open(os.path.join(os.path.dirname(me), n)).read())
        r = subprocess.run([sys.executable, "-I", "-B", os.path.join(alone, "go-grep.py")], input=json.dumps(bash(cmd)), capture_output=True, text=True,
                           env=dict(os.environ, CLAUDE_PROJECT_DIR=goproj), timeout=20)
        assert r.returncode == 0 and r.stdout == "" and "Traceback" not in r.stderr, (r.stdout, r.stderr)
        assert open(logp).read().splitlines()[-1].endswith("allow Bash no-tokenizer"), open(logp).read()
        lines = open(logp).read().splitlines()
        assert [x.split(" ", 4)[2] for x in lines] == ["deny", "allow", "allow", "allow", "allow"], lines
        # fail open: garbage, wrong shapes; one `error` line each, no traceback
        for raw in ("not json{", "[]", "null", json.dumps({"tool_name": "Bash"}), json.dumps({"tool_name": "Bash", "tool_input": None}),
                    json.dumps({"tool_name": "Bash", "tool_input": {"command": 5}}), json.dumps({"tool_name": "Bash", "tool_input": {"command": ["grep"]}})):
            assert run(goproj, raw)[0] == "allow", raw
        # a go.mod that is a FIFO or a directory never blocks the hook (isfile does not open it)
        fifo = os.path.join(d, "f")
        os.makedirs(fifo)
        os.mkfifo(os.path.join(fifo, "go.mod"))
        assert run(fifo, bash(cmd))[0] == "allow"
        # output of a refusal never carries control characters from the command (the name is [A-Za-z0-9_] only)
        evil = "grep -rn 'HandleRequest\x1b[31m' --include=*.go ."
        assert run(goproj, bash(evil))[0] == "allow"

    def setup(proj):
        open(os.path.join(proj, "go.mod"), "w").write("module m\n")
        return json.dumps(bash(cmd))

    def check(proj, stdout):
        assert json.loads(stdout)["hookSpecificOutput"]["permissionDecision"] == "deny", stdout

    _hook.planted_selftest("go-grep", setup, check)
    print("go-grep ok")


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:
        _test()
    else:
        _hook.run(HOOK, decide)
