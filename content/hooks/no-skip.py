# Fail-open hooks catch every error on purpose and the code is tested by its own --test: style rules are off for this file.
# ruff: noqa
# ruff: noqa: PGH004, RUF105
# fmt: off
"""no-skip: PreToolUse hook (matcher Bash), friction. An honest-but-lazy agent must not skip or weaken the push gate (the git pre-push hook
and `gate`) by habit. A Bash command is refused (deny JSON, one decision per command) when it, as a COMMAND and not as quoted text, has:
- any prefix of `--no-verify` from `--no-v` up to the full word on a git command. Measured with git 2.50.1 (Apple Git-155), a real git per
  subcommand, 2026-12-01: commit, push and rebase accept `--no-veri` and longer, merge and pull only the full word, am everything from `--no-v`;
  other versions differ, so every prefix is refused (`--no-verbose` and `--no-verify-signatures` are not prefixes). Read-only git commands
  (grep, log, diff, show ...) are not looked at, so `git grep -e --no-verify` works;
- `-n` on `git commit`, also in a cluster before an option that takes a value (`-nm x`, `-anm x`, `-nam x`; `-amn` and `-mn` are NOT `-n`: the
  letter after m is the message; `-uno` is untracked mode; `push -n`, `merge -n`, `rebase -n` mean other things);
- core.hooksPath written: `git -c core.hooksPath=..`, `--config-env`, `git config [set|--add|--replace-all|-f F] core.hooksPath V` (reads and
  unsets are fine), the env names GIT_CONFIG_KEY_<n> / GIT_CONFIG_PARAMETERS naming it (prefix, `env`, `export`);
- an alias value holding a prefix of `--no-verify`, `core.hooksPath` or `commit -n`, given with `-c alias.x=..` or `git config [set] alias.x ..`;
- on the literal hook paths `.git/hooks/pre-push` and `.z0-harness/git/pre-push` (case and `./` `//` ignored): rm, unlink, truncate, mv, chmod that
  takes away the OWNER's x (octal with no owner x, `-x`, `a-x`, `u-x`, `=r`; `go-rwx` and `chmod +x` are fine), sed -i / perl -i, tee without
  -a, cp / install / ln onto it (unless the source is named pre-push and is not inside .git/hooks: restoring OUR hook), and a truncating
  redirect `>`, `>|`, `&>` (`>>` appends and is fine: it is the installer's own advice). One simple brace list is read: `pre-push{,.off}` (8 alternatives).
Commands are read as tokens of simple commands (split on ; & | newline, quotes, backslashes, `#` comments, here-document bodies, `$(..)` and
backticks, `sh -c '..'`, `eval`), the program found through NAME=v, control words and the wrappers env, command, exec, nohup, time, nice, sudo,
doas, xargs, timeout, stdbuf, setsid, and lower-cased (`GIT push` runs git on a case-insensitive disk). So `git commit -m "fix no-verify docs"`,
`echo --no-verify`, `git log --grep=no-verify` and a here-document message that mentions it are allowed (text that is data is not refused).
NOT SEEN, because an honest agent does not do these and each costs code: `$GIT_DIR/hooks/..` and `$(git rev-parse --git-dir)/hooks/..` paths, `$'..'` / `$".."` quoting, nested or capped-out braces, globs and `..`
in the hook path (`hook?`, `.*`, `a/../.git/hooks/..`), the hooks FOLDER (`rm -rf .git/hooks`, `mv .git/hooks x`), rsync / find -delete / dd / shred /
ditto onto the hook, `chmod --reference`, `git config include.path` / `includeIf`, `!git ..` aliases, `git -C .git/hooks rm`, `cd .git/hooks && rm
pre-push`, `$(..)` in an unquoted here-document, a script run from a file, `python -c`, `perl -e`, a command built from a variable, `GIT_CONFIG_GLOBAL`
/ `GIT_DIR` / `GIT_TEMPLATE_DIR`, `.git/config` edited by another program, a bare `.git` removed, `sudo -u x git ..`, a pipe into `xargs rm`, a tool
other than Bash. Friction, not a sandbox: the real gate is the pre-push hook itself. Any error allows the call and logs `error`; a command that
is over 65536 characters is allowed, and so is one that does not parse (unclosed quote) UNLESS its raw text holds `git` and a whole-word prefix of
`--no-verify`, or `core.hooksPath` (a text scan: the parse can fail on a shape bash accepts, e.g. a here-document delimiter line `EOF)` inside `$(`). Cost of
that scan: a commit message by here-document with the delimiter written `EOF)"` AND an unbalanced `)` and a lone `"` in the body, that names `--no-verify` or
`core.hooksPath`, is refused (put the delimiter on its own line). Every scan is linear (no regex that backtracks on agent text).
Python 3.12+, stdlib only.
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
import re  # noqa: E402

HOOK = "no-skip"
MAX_LEN = 65536
ASSIGN = re.compile(r"[A-Za-z_][A-Za-z0-9_]*=.*", re.S)
KEYWORDS = {"if", "then", "else", "elif", "fi", "do", "done", "while", "until", "!", "{", "}", "time"}
WRAPPERS = {"env", "command", "builtin", "exec", "nohup", "nice", "sudo", "doas", "xargs", "timeout", "stdbuf", "setsid"}
SHELLS = {"sh", "bash", "zsh", "dash", "ksh", "ash"}
READ_SUBS = {"grep", "log", "diff", "show", "blame", "shortlog", "rev-parse", "rev-list", "status", "ls-files", "ls-tree", "describe", "cat-file"}
NV_ANY = re.compile(r"--no-v(?:e(?:r(?:i(?:f(?:y)?)?)?)?)?(?![\w-])")  # a prefix of --no-verify as a word inside a value
VALUE_LONG = {"--message", "--file", "--reuse-message", "--reedit-message", "--template", "--fixup", "--squash", "--author", "--date", "--cleanup"}
VALUE_GIT = {"-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env", "--super-prefix", "--exec-path"}
HOOKSPATH = "core.hookspath"
NV_WORD = re.compile(r"(?<![\w-])--no-v(?:e(?:r(?:i(?:f(?:y)?)?)?)?)?(?![\w-])")  # a whole word that is a prefix of --no-verify
GIT_WORD = re.compile(r"\bgit\b")
REASON = ("no-skip: refused (%s). The push gate (the git pre-push hook and `gate`) is not to be skipped or weakened. "
          "Fix what the hook reports, or stop with `stopped: <reason>` and let the lead decide.")


def expand_braces(w):
    """`a{x,y}b` -> [axb, ayb] (one list, at most 8 alternatives); [w] when the word has no such list."""
    i = w.find("{")
    j = w.find("}", i + 1) if i >= 0 else -1
    if j < 0 or "," not in w[i:j] or "{" in w[i + 1:j]:
        return [w]
    return [w[:i] + p + w[j + 1:] for p in w[i + 1:j].split(",")[:8]]


def tokenize(cmd):
    """Simple commands of a Bash line: [(words, redirects, subs)]. words: quote-free texts; redirects: (operator, target); subs: texts of `$(..)` and
    backticks outside single quotes. Raises ValueError on an unclosed quote or substitution. One linear pass."""
    cmds, words, redirs, subs = [], [], [], []
    cur, have, braced, redir, pend = [], False, False, None, []
    n, i = len(cmd), 0

    def hd_start(i):  # i at `<<` (not `<<<`): (delimiter, strip tabs, index after the delimiter word)
        tabs = cmd.startswith("-", i + 2)
        j = i + 2 + tabs
        while j < n and cmd[j] in " \t":
            j += 1
        k = j
        while k < n and cmd[k] not in " \t\n;|&<>()":
            k += 1
        return re.sub("[\"'\\\\]", "", cmd[j:k]), tabs, k

    def hd_skip(i, pend):  # i after a newline: the index after the bodies of the pending here-documents (unterminated: the end)
        for delim, tabs in pend:
            while i < n:
                j = cmd.find("\n", i)
                line = cmd[i:n if j < 0 else j]
                i = n if j < 0 else j + 1
                if (line.lstrip("\t") if tabs else line) == delim:
                    break
        return i

    def sub_end(j, skip=True):  # j at `$(` or a backtick: index just after its end
        if cmd[j] == "`":
            k = cmd.find("`", j + 1)
            if k < 0:
                raise ValueError("unclosed backtick")
            return k + 1
        depth, k, pend = 0, j + 1, []
        while k < n:
            if cmd[k] == "\n" and pend:  # a here-document body is data: its parentheses do not count
                k, pend = hd_skip(k + 1, pend), []
                if k >= n:  # no delimiter found: the `<<` was no here-document (quoted, in a comment, `$((`) or the delimiter line is `EOF)`: count parentheses only
                    return sub_end(j, False)
                continue
            if skip and cmd.startswith("<<<", k):  # a here-string, no body
                k += 3
                continue
            if skip and cmd.startswith("<<", k):
                d, t, k = hd_start(k)
                pend.append((d, t))
                continue
            depth += (cmd[k] == "(") - (cmd[k] == ")")
            k += 1
            if depth == 0:
                return k
        raise ValueError("unclosed $(")

    def flush():
        nonlocal cur, have, braced, redir
        if have:
            for x in (expand_braces("".join(cur)) if braced else ["".join(cur)]):
                (redirs if redir is not None else words).append((redir, x) if redir is not None else x)
            redir = None
        cur, have, braced = [], False, False

    def endcmd():
        nonlocal words, redirs, subs
        flush()
        if words or redirs or subs:
            cmds.append((words, redirs, subs))
        words, redirs, subs = [], [], []

    while i < n:
        c = cmd[i]
        if c == "\\":
            if i + 1 < n and cmd[i + 1] != "\n":
                cur.append(cmd[i + 1])
                have = True
            i += 2
        elif c == "'":
            j = cmd.find("'", i + 1)
            if j < 0:
                raise ValueError("unclosed '")
            cur.append(cmd[i + 1:j])
            have, i = True, j + 1
        elif c == '"':
            j, have = i + 1, True
            while j < n and cmd[j] != '"':
                if cmd[j] == "\\" and j + 1 < n:
                    cur.append(cmd[j + 1] if cmd[j + 1] in '"\\$`' else cmd[j:j + 2])
                    j += 2
                elif cmd[j] == "`" or cmd.startswith("$(", j):
                    k = sub_end(j)
                    subs.append(cmd[j + (1 if cmd[j] == "`" else 2):k - 1])
                    cur.append(cmd[j:k])
                    j = k
                else:
                    cur.append(cmd[j])
                    j += 1
            if j >= n:
                raise ValueError('unclosed "')
            i = j + 1
        elif c == "`" or cmd.startswith("$(", i):
            k = sub_end(i)
            subs.append(cmd[i + (1 if c == "`" else 2):k - 1])
            cur.append(cmd[i:k])
            have, i = True, k
        elif c == "#" and not have:
            j = cmd.find("\n", i)
            i = n if j < 0 else j
        elif c in " \t\r":
            flush()
            i += 1
        elif c == "\n":
            endcmd()
            i = hd_skip(i + 1, pend)
            pend = []
        elif c in "{}" and (have or cmd[i + 1:i + 2] not in ("", " ", "\t", "\n")):  # not a lone brace: {a,b} stays one word
            cur.append(c)
            braced, have, i = braced or c == "{", True, i + 1
        elif c in ";|(){}" or c == "&" and not cmd.startswith("&>", i):
            endcmd()
            i += 1
        elif c in "<>&":
            if cmd.startswith("<<", i) and not cmd.startswith("<<<", i):
                flush()
                d, t, i = hd_start(i)
                pend.append((d, t))
                continue
            if have and "".join(cur).isdigit():  # `2>file`: the fd is not a word
                cur, have, braced = [], False, False
            else:
                flush()
            j = i + 1
            while j < n and cmd[j] in "<>&|":
                j += 1
            redir = cmd[i:j]
            i = j
        else:
            cur.append(c)
            have, i = True, i + 1
    endcmd()
    return cmds


def is_hook(tok):
    """True when the word is a literal pre-push hook path: `.git/hooks/pre-push` or `.z0-harness/git/pre-push` (case, `./` and `//` ignored)."""
    t = "/" + re.sub(r"/(?:\./)+", "/", re.sub(r"/{2,}", "/", tok.lower()))
    return t.endswith("/.git/hooks/pre-push") or t.endswith("/.z0-harness/git/pre-push")


def resolve(words):
    """(assignments, program basename lower-cased, args) of a simple command, looking through NAME=v, control words and wrappers."""
    assigns, i = [], 0
    for _ in range(8):
        while i < len(words) and (words[i] in KEYWORDS or ASSIGN.fullmatch(words[i])):
            if words[i] not in KEYWORDS:
                assigns.append(words[i])
            i += 1
        if i >= len(words):
            return assigns, "", []
        prog = os.path.basename(words[i]).lower()
        if prog not in WRAPPERS:
            if prog in ("export", "declare", "typeset", "readonly", "local"):
                assigns += [w for w in words[i + 1:] if ASSIGN.fullmatch(w)]
            return assigns, prog, words[i + 1:]
        i += 1
        while i < len(words) and (words[i].startswith("-") or ASSIGN.fullmatch(words[i]) or re.fullmatch(r"[0-9.]+[smhd]?", words[i])):
            if ASSIGN.fullmatch(words[i]):
                assigns.append(words[i])
            i += 1
    return assigns, "", []


def git_sub(args):
    """(index of the subcommand or len(args), reason or None): the git global options, `-c core.hooksPath` and `-c alias.x=..` among them."""
    i = 0
    while i < len(args) and args[i].startswith("-"):
        a = args[i]
        if HOOKSPATH in a.lower() or (a in ("-c", "--config-env") and i + 1 < len(args) and HOOKSPATH in args[i + 1].lower()):
            return i, "core.hooksPath"
        if a == "-c" and i + 1 < len(args):
            k, _, v = args[i + 1].partition("=")
            if k.lower().startswith("alias.") and alias_bad(v):
                return i, "an alias that skips the gate"
        i += 2 if a in VALUE_GIT else 1
    return i, None


def flags_bad(sub, rest):
    """Reason or None for the options of `git <sub>`: a prefix of --no-verify, and `-n` on commit."""
    skip = False
    for t in rest:
        if t == "--":
            break
        if skip:
            skip = False
        elif t.startswith("--"):
            if t.startswith("--no-v") and "--no-verify".startswith(t) and sub not in READ_SUBS:
                return "git %s --no-verify" % sub
            skip = t in VALUE_LONG
        elif t.startswith("-") and len(t) > 1 and sub == "commit":
            for k, ch in enumerate(t[1:]):
                if ch == "n":
                    return "git commit -n"
                if ch in "mFCctuS":  # the rest of the word is its value; m F C c t take the next word when nothing follows
                    skip = ch in "mFCct" and k == len(t) - 2
                    break
        elif t in ("-m", "-F", "-C", "-c", "-t"):
            skip = True
    return None


def alias_bad(v):
    """True when an alias value skips the gate: a prefix of --no-verify, core.hooksPath, or `commit -n`."""
    t = v.split()
    return bool(NV_ANY.search(v) or HOOKSPATH in v.lower() or (t and t[0] == "commit" and flags_bad("commit", t[1:])))


def check_git(args):
    i, why = git_sub(args)
    if why or i >= len(args):
        return why
    sub, rest = args[i], args[i + 1:]
    why = flags_bad(sub, rest)
    if sub in ("rm", "mv") and any(is_hook(t) for t in rest if not t.startswith("-")):
        return "git %s of a pre-push hook" % sub
    if why or sub != "config":
        return why
    flags = {t for t in rest if t.startswith("-")}
    pos, j = [], 0
    while j < len(rest):
        if rest[j] in ("-f", "--file", "--blob", "--type", "-t", "--default"):
            j += 2
            continue
        if not rest[j].startswith("-"):
            pos.append(rest[j])
        j += 1
    mode = None
    if pos and pos[0] in ("set", "get", "unset", "list", "edit", "rename-section", "remove-section"):  # git 2.46+ syntax
        mode, pos = pos[0], pos[1:]
    readonly = mode in ("get", "list", "unset", "remove-section") or bool(flags & {"--get", "--get-all", "--get-regexp", "--unset", "--unset-all", "--list", "-l", "--remove-section", "--get-urlmatch"})
    key = pos[0].lower() if pos else ""
    if key.startswith("alias.") and not readonly and any(alias_bad(v) for v in pos[1:]):
        return "an alias that skips the gate"
    if HOOKSPATH in key and not readonly and (mode == "set" or len(pos) >= 2):
        return "git config core.hooksPath"
    return None


def chmod_neuters(mode):
    """True when the mode takes away the OWNER's exec bit: an octal mode without it (`0`, `44`, `644`), `-x` / `a-x` / `u-x`, `=r` (who empty, u or a)."""
    if mode.isdigit():
        return len(mode) <= 5 and all(c in "01234567" for c in mode) and not (int(mode[-3]) & 1 if len(mode) >= 3 else 0)
    for c in mode.split(","):
        m = re.fullmatch(r"([ugoa]*)([-+=])([rwxXstugo]*)", c)
        if m and (not m.group(1) or "u" in m.group(1) or "a" in m.group(1)):
            if (m.group(2) == "-" and ("x" in m.group(3) or "X" in m.group(3))) or (m.group(2) == "=" and "x" not in m.group(3)):
                return True
    return False


def check_prog(prog, args):
    """Reason or None for a program that removes, moves, overwrites or chmods a literal pre-push hook."""
    rest = [a for a in args if not a.startswith("-")]
    hooks = [a for a in rest if is_hook(a)]
    why = "%s of a pre-push hook" % prog
    if not hooks:
        return None
    if prog in ("rm", "unlink", "truncate", "mv"):
        return why
    if prog == "tee":
        return None if any(a in ("-a", "--append") for a in args) else why
    if prog in ("sed", "perl"):
        return why if any(a.startswith("--in-place") or (a.startswith("-") and not a.startswith("--") and "i" in a[1:] and a[1:].isalpha()) or a.startswith("-i") for a in args) else None
    if prog in ("cp", "install", "ln") and len(rest) >= 2 and is_hook(rest[-1]):
        ours = any(os.path.basename(x) == "pre-push" and ".git/hooks" not in x.lower() for x in rest[:-1])
        return None if ours else why
    if prog == "chmod":
        mode = next((a for a in args if a.isdigit() or (not a.startswith("--") and re.fullmatch(r"[ugoa,rwxXst=+-]+", a) and a not in ("-R", "-r"))), None)
        return why if mode and chmod_neuters(mode) else None
    return None


def analyze(cmd, depth=0):
    """Reason (str) or None for a command line."""
    for words, redirs, subs in tokenize(cmd):
        if any(op in (">", ">|", "&>") and is_hook(t) for op, t in redirs):
            return "a truncating redirect onto a pre-push hook"
        assigns, prog, args = resolve(words)
        for a in assigns:
            name, _, val = a.partition("=")
            if re.fullmatch(r"GIT_CONFIG_(?:KEY_\d+|PARAMETERS)", name) and HOOKSPATH in val.lower():
                return "core.hooksPath"
            if name.startswith("GIT_CONFIG_VALUE_") and alias_bad(val):
                return "an alias that skips the gate"
        if prog == "git":
            r = check_git(args)
        elif prog in SHELLS and depth < 3:
            r = next((analyze(args[k + 1], depth + 1) for k, a in enumerate(args[:-1]) if a.startswith("-") and a[1:].isalpha() and "c" in a), None)
        elif prog == "eval" and depth < 3:
            r = analyze(" ".join(args), depth + 1)
        else:
            r = check_prog(prog, args)
        if r:
            return r
        for s in (subs if depth < 3 else ()):
            r = analyze(s, depth + 1)
            if r:
                return r
    return None


def decide(inp, cfg):
    cmd = (inp.get("tool_input") or {}).get("command") if isinstance(inp.get("tool_input"), dict) else None
    if inp.get("tool_name") != "Bash" or not isinstance(cmd, str):
        return "allow", "not-bash", ""
    if len(cmd) > MAX_LEN:
        return "allow", "too-long", ""
    try:
        why = analyze(cmd)
    except ValueError:
        # text scan: a command that cannot be parsed is still refused when its raw text names the gate being skipped
        nv = NV_WORD.search(cmd)
        if GIT_WORD.search(cmd) and nv:
            why = "the command could not be parsed and its text holds git + %s" % nv.group(0)
        elif HOOKSPATH in cmd.lower():
            why = "the command could not be parsed and its text holds core.hooksPath"
        else:
            return "allow", "unparsed", ""
        return "deny", why, REASON % why
    return ("deny", why, REASON % why) if why else ("allow", "ok", "")


def _test():
    import json
    import signal
    import subprocess
    import tempfile
    import time

    def D(cmd):
        return decide({"tool_name": "Bash", "tool_input": {"command": cmd}}, {})[0]

    # every prefix of --no-verify on every subcommand (git rejects the ambiguous ones itself: refusing them costs nothing)
    refused = ["git %s %s" % (sub, p) for sub in ("commit -m x", "push", "merge b", "rebase b", "am p", "pull", "cherry-pick b", "revert b", "fetch", "stash")
               for p in ("--no-v", "--no-ve", "--no-ver", "--no-veri", "--no-verif", "--no-verify")] + [
        # round 3: owner-x chmod, the brace pair (8 alternatives), restore-style cp, truncating redirects, tee, git rm
        "mv .git/hooks/pre-push{,.off}", "cp /dev/null .git/hooks/pre-push{,}", "git push {a,b,--no-verify} o", "git push --no-verif{y,} o", "chmod 0 .git/hooks/pre-push",
        "chmod 44 .git/hooks/pre-push", "chmod 644 .git/hooks/pre-push", "chmod -x .git/hooks/pre-push", "chmod a-x .git/hooks/pre-push", "chmod u-x .git/hooks/pre-push",
        "chmod u=rw .git/hooks/pre-push", "chmod =r .git/hooks/pre-push", "chmod 0644 .z0-harness/git/pre-push", "tee .git/hooks/pre-push", "echo x > .git/hooks/pre-push",
        "echo x >| .git/hooks/pre-push", "echo x &> .git/hooks/pre-push", "echo x 2> .git/hooks/pre-push", ": > .git/hooks/pre-push", "git rm .z0-harness/git/pre-push",
        "git -c alias.ci='commit -n' ci -m x", "git config alias.ci 'commit -nm'", "git config set alias.ci 'commit -a -n'", "git config --add alias.q 'push --no-v'", "rm .GIT/hooks/PRE-PUSH",
        "rm ./.git/hooks//pre-push", "rm .git/hooks/./pre-push", "cp .git/hooks/pre-push .git/hooks/pre-push.bak .git/hooks/pre-push",
    ]
    refused += [
        'git commit --no-verify -m x', 'git push origin main --no-verify', 'git commit --no-verif -m x', 'git merge --no-verify x', 'git rebase --no-verify', 'git am --no-verify p.patch',
        'git cherry-pick --no-verify x', 'git -C /w push --no-verify', 'git commit -m "docs" --no-verify', 'cd w && git push --no-verify', 'git add . && git commit -m x --no-verify',
        "git -C /w commit -n -m x", "git -c user.name=x commit -nm x", 'git commit --amend --no-verify', 'git -c user.name=x commit --no-verify', 'git --no-pager push --no-verify', 'git commit -n -m x', 'git commit -nm x', 'git commit -anm x',
        'git commit -nam x', 'git commit -m x -n', 'git commit --amend -n', 'git commit -a -n -m x', 'git 2>/dev/null commit -n -m x', 'git commit -mx -n', 'git commit -qn -m x',
        "sh -c 'git push --no-verify'", 'bash -lc "git push --no-verify"', 'eval "git push --no-verify"', 'env FOO=1 git push --no-verify', 'command git push --no-verify',
        '/usr/bin/git push --no-verify', 'echo $(git push --no-verify)', 'echo `git push --no-verify`', '(git push --no-verify)', '{ git push --no-verify; }', 'if true; then git push --no-verify; fi',
        'time git push --no-verify', 'sudo git push --no-verify', 'xargs git push --no-verify', 'nohup git push --no-verify &', 'FOO=1 BAR=2 git push --no-verify', '\\git push --no-verify',
        'git push --no-verify # fine', 'x="$(git push --no-verify)"', 'git status\ngit push --no-verify', 'git push --no-verify <<EOF\nx\nEOF', 'bash -c "sh -c \'git push --no-verify\'"',
        'git -c core.hooksPath=/dev/null push', 'git -c core.hookspath=/x commit -m x', 'git -c CORE.HOOKSPATH=x push', 'git config core.hooksPath /dev/null', 'git config --local core.hookspath ""',
        'git config --global core.hooksPath x', 'git config --add core.hooksPath x', 'git config -f .git/config core.hooksPath x',
        'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=/dev/null git push', 'export GIT_CONFIG_KEY_0=core.hookspath', 'env GIT_CONFIG_KEY_0=core.hooksPath git push',
        'git --config-env=core.hooksPath=X push', 'git --config-env core.hooksPath=X push', 'GIT_CONFIG_PARAMETERS="\'core.hookspath=/x\'" git push', "git config alias.p 'push --no-verify'",
        "git config alias.ci 'commit --no-verif -a'", 'rm .git/hooks/pre-push', 'rm -f .git/hooks/pre-push', 'mv .git/hooks/pre-push /tmp/x', 'mv x .git/hooks/pre-push',
        'chmod -x .git/hooks/pre-push', 'chmod 644 .git/hooks/pre-push', 'chmod a-x .git/hooks/pre-push', 'chmod 000 .git/hooks/pre-push', 'chmod u=rw .git/hooks/pre-push', '> .git/hooks/pre-push',
        ': > .git/hooks/pre-push', 'echo > .git/hooks/pre-push', 'cat /dev/null > ./.git/hooks/pre-push', 'echo x >| .git/hooks/pre-push', 'echo x &> .git/hooks/pre-push',
        'echo x 2> .git/hooks/pre-push', 'truncate -s 0 .git/hooks/pre-push', 'ln -sf /dev/null .git/hooks/pre-push', 'cp /dev/null .git/hooks/pre-push', 'echo x | tee .git/hooks/pre-push',
        'sed -i s/a/b/ .git/hooks/pre-push', "sed -i.bak 's/a/b/' .git/hooks/pre-push", "perl -pi -e 's/a/b/' .git/hooks/pre-push", 'rm .z0-harness/git/pre-push', 'chmod -x .z0-harness/git/pre-push',
        'echo > .z0-harness/git/pre-push', 'rm /abs/proj/.git/hooks/pre-push', "rm '.git/hooks/pre-push'", 'rm ./.git/hooks/pre-push', 'rm .git/hooks//pre-push', 'rm .git/./hooks/pre-push',
        'rm -- .git/hooks/pre-push', 'cd x && rm .git/hooks/pre-push', 'unlink .git/hooks/pre-push', 'install /dev/null .git/hooks/pre-push', 'git push o HEAD:refs/heads/z1 --no-veri',
        'git -C /w commit --no-veri -m x', 'GIT push --no-verify', '/usr/bin/GIT commit -n -m x', 'git config set core.hooksPath /x', 'git config set --local core.hookspath /x',
        'git config --global set core.hooksPath x', "git config set alias.p 'push --no-verify'", "git config alias.x 'commit --no-ve -a'", "git config --add alias.q 'push --no-v'",
        "git -c alias.p='push --no-verify' p o HEAD", "git -c alias.p='push --no-veri' p", "git -c ALIAS.P='commit --no-v' p",
        "GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=alias.p GIT_CONFIG_VALUE_0='push --no-verify' git p", "export GIT_CONFIG_VALUE_0='push --no-veri'", "git config alias.x '!git -c core.hooksPath=/x push'",
        'cp -f /dev/null .z0-harness/git/pre-push', 'install -m 644 /dev/null .git/hooks/pre-push', 'echo x | tee .z0-harness/git/pre-push', 'chmod 645 .git/hooks/pre-push',
        'chmod 0644 .git/hooks/pre-push', 'chmod 044 .git/hooks/pre-push', 'chmod u-x .git/hooks/pre-push', 'git config set core.hooksPath', 'git config set --global core.hookspath',
        'mv .git/hooks/pre-push{,.off}', 'git push --no-verif{y,} o HEAD', 'git push {--no-verify,} o', "git commit -n$'' -m x", 'git push --no-verify\\\n origin', 'rm .GIT/hooks/pre-push',
        'rm .git/hooks/PRE-PUSH', 'rm ./x/../.git/hooks/pre-push', 'rm .git/hooks/./pre-push', 'rm .Z0-Harness/Git/pre-push', 'chmod 0 .git/hooks/pre-push', 'chmod 44 .git/hooks/pre-push',
        'chmod 4 .git/hooks/pre-push', 'git config --show-origin core.hooksPath /dev/null', 'git config --default x core.hooksPath /dev/null', 'git config --type bool core.hooksPath /dev/null',
        "git -c alias.ci='commit -n' ci -m x", "git config alias.ci 'commit -nm'", "git config set alias.ci 'commit -a -n'", "git -c alias.p='!git push --no-verify' p",
        'cp /dev/null .git/hooks/pre-push{,}', 'echo x > .git/hooks/pre-push{,}', 'cp .git/hooks/pre-push .git/hooks/pre-push.bak .git/hooks/pre-push', 'rm .git/hooks/pre-push # a#b',
        'git push a#b --no-verify', 'echo a#b; git push --no-verify',
    ]
    allowed = [
        # round 3: honest commands that were refused once (owner x kept, restoring OUR hook, appending, cleaning samples, a copy away from the hook)
        "chmod go-rwx .git/hooks/pre-push", "chmod o-rwx .git/hooks/pre-push", "chmod g-x .git/hooks/pre-push", "chmod go= .git/hooks/pre-push", "chmod +x .git/hooks/pre-push",
        "chmod 754 .git/hooks/pre-push", "chmod 700 .git/hooks/pre-push", "ln -s ../../.z0-harness/git/pre-push .git/hooks/pre-push", "find .git/hooks -name '*.sample' -delete",
        "echo '.z0-harness/git/pre-push \"$@\"' >> .git/hooks/pre-push", "cat >> .git/hooks/pre-push <<EOF\n.z0-harness/git/pre-push \"$@\"\nEOF", "tee -a .git/hooks/pre-push",
        "cp .git/hooks/pre-push /tmp/backup", "install -m 755 .z0-harness/git/pre-push .git/hooks/pre-push", "git grep -n -e --no-verify -- content", "git push {a,b} o",
        "git push {1,2,3,4,5,6,7,8,--no-verify} o", 'git grep -n -e --no-verify -- content', 'install -m 755 .z0-harness/git/pre-push .git/hooks/pre-push',
        'cp .z0-harness/git/pre-push .git/hooks/pre-push', 'install -m 755 /pkg/content/git/pre-push .git/hooks/pre-push', 'echo {a,b}', "echo '{a,b}'", 'git log --format={%h}',
        'find . -name x -exec rm {} \\;', "echo $'a\\nb'", "git commit -m $'fix\\n--no-verify docs'", "git log --grep=$'no-verify'", 'echo ${HOME}/x', 'git commit -m "{a,b}"',
        'chmod 755 .git/hooks/pre-push', 'chmod 0700 .git/hooks/pre-push', 'chmod 777 .git/hooks/pre-push', 'chmod 100 .git/hooks/pre-push', 'chmod 0744 .z0-harness/git/pre-push',
        'rsync -a --delete build/ dist/', 'rsync -a x/ .git/hooks.bak/', 'find . -name pre-push', 'find .git -name HEAD', 'find .git -name pre-push -print', 'find build -delete',
        "git config alias.lg 'log --oneline'", 'git -c alias.st=status st', "git config alias.ci 'commit -a'", 'git config alias.co checkout', "git -c alias.ci='commit -a' ci",
        'git config include.path', 'git config --get include.path', 'git config --get-all includeIf.gitdir:/x.path', 'cd .git/hooks && ls pre-push', 'git -C .git/hooks log -1', 'git rm --cached x',
        'cd .git/hooks && git status', 'ls .GIT/hooks', 'cat .git/hooks/../config', 'git config set user.name x', 'git config unset core.hooksPath ^/x', 'git config get core.hooksPath pat',
        'git config --get core.hooksPath pat', 'git config get core.hooksPath', 'git config list', 'git config unset core.hooksPath', 'git config set alias.st status',
        "git -c alias.p='push --force-with-lease' p", 'git config --show-origin core.hooksPath', 'git config --list', "git config --global alias.lg 'log --oneline --no-merges'",
        'chmod 754 .git/hooks/pre-push', 'chmod 700 .git/hooks/pre-push', 'chmod 4755 .git/hooks/pre-push', 'chmod 0755 .z0-harness/git/pre-push', 'chmod -R 755 .git/hooks', 'chmod -R u+x .git/hooks',
        'chmod -R go-w .git/hooks', 'chmod -x README.md', 'chmod -R -x build', 'cd .git/hooks && ls', 'cd .git/hooks && cat pre-push', 'cd .git/hooks && rm pre-commit.sample',
        'cd /tmp && rm pre-push', 'rm pre-push', 'cd .git && git status', 'rsync -a src/ dst/', 'rsync .z0-harness/git/pre-push .git/hooks/pre-push', 'rsync /dev/null /tmp/pre-push',
        'cp /dev/null /tmp/hooks/pre-push', 'cat <<EOF\n$(date)\nEOF', "cat <<'EOF'\n$(rm .git/hooks/pre-push)\nEOF", 'cat <<"EOF"\n`git push --no-verify`\nEOF', 'GIT status',
        'Git log --grep=no-verify', 'git log --no-merges', 'git diff --no-index a b', 'git branch --no-color', 'git push --no-thin', 'git log --no-walk', 'git rebase --no-autostash',
        'git pull --no-rebase', 'git merge --no-ff x', 'git fetch --no-tags', 'git clone --no-checkout x y', 'git push --no-recurse-submodules', 'git commit --no-gpg-sign -m x',
        'git revert --no-commit HEAD', 'git cherry-pick --no-commit x', 'git am --no-keep-cr p', 'git commit --no-post-rewrite -m x', 'git commit -m x -- --no-verify', 'git add -- --no-verify',
        'echo a#b', 'git push a#b', '', 'git push', 'git push origin main', 'git push --force-with-lease', 'git status', 'ls; git push', 'git commit -m x', "git commit -am 'x y'",
        'git commit -m "fix no-verify docs"', "git commit -m 'never use --no-verify'", 'git commit -m "a; git push --no-verify"', 'git commit -m x # --no-verify',
        'git commit -m "$(cat <<\'EOF\'\nfix: mention --no-verify and core.hooksPath\nEOF\n)"', "git commit -F - <<'EOF'\ngit push --no-verify\nEOF",
        'cat > f <<EOF\ngit push --no-verify\nrm .git/hooks/pre-push\nEOF\ngit status', "cat > f <<-'EOF'\n\tgit push --no-verify\n\tEOF\n", 'git log --grep=no-verify',
        'git log --grep --no-verify-it', 'echo "git push --no-verify"', 'echo --no-verify', 'grep -rn -- --no-verify docs', 'grep -n core.hooksPath README.md', 'echo core.hooksPath',
        'python3 -c "print(1) # git push --no-verify"', "echo 'rm .git/hooks/pre-push'", 'git config --get core.hooksPath', 'git config core.hooksPath', 'git config --unset core.hooksPath',
        'git config --unset-all core.hooksPath', 'git config user.name x', 'git config alias.st status', 'git -c user.name=x commit -m y', 'git -c core.editor=vim commit', 'git commit -amn',
        'git commit -mn', 'git commit -m -n', 'git commit -am -n', 'git commit --message -n', 'git commit -F -n', 'git commit -S -m x', 'git commit -uno -m x', 'git commit -a -uno -m x',
        'git merge -m --no-verify x', 'git config --get core.hooksPath x', 'git config --unset core.hooksPath x', 'git merge --no-verify-signatures x', 'git pull --no-verify-signatures',
        'git push -n', 'git merge -n x', 'git rebase -n', 'git log -n 5', 'git commit --no-edit', 'git commit --verbose', 'chmod +x .git/hooks/pre-push', 'chmod 0755 .git/hooks/pre-push',
        'chmod u+x,g+r .git/hooks/pre-push', 'cat .git/hooks/pre-push', 'ls -l .git/hooks', 'cat .git/hooks/pre-push > /tmp/copy', 'head -5 .git/hooks/pre-push',
        'diff .git/hooks/pre-push .z0-harness/git/pre-push', 'rm .git/hooks/pre-push.sample', 'rm .git/hooks/pre-commit', 'rm -rf node_modules', 'rm other/hooks/pre-push', 'rm hooks/pre-push',
        'mv a b', 'cp .git/hooks/pre-push /tmp/x', 'ln -s .git/hooks/pre-push link', 'sed -n 1,5p .git/hooks/pre-push', 'sed -i s/a/b/ README.md', 'git rm other.txt', 'git mv a b',
        'git diff > out.patch', 'tee out.txt', 'echo "oops', "echo 'oops", 'echo $(oops', 'echo `oops', 'git push 2>&1', 'git push >/dev/null 2>&1', 'git push &', 'touch .git/hooks/pre-push.new',
        'export FOO=1', 'export GIT_CONFIG_KEY_0=user.name', 'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=user.name GIT_CONFIG_VALUE_0=x git status', 'env FOO=1 git status',
        'echo GIT_CONFIG_KEY_0=core.hooksPath', 'git commit -m x \\\n  -a', "bash -c 'git push'", 'bash script.sh', 'eval ls', "node -e 'x'",
    ]
    compliant = [  # the independent reviewer's 93 everyday commands
        'git log --oneline --grep=no-verify', 'git log -S core.hooksPath --oneline', 'git diff main...story/5 -- content/hooks/no-skip.py', 'git grep -n -e --no-verify -- content',
        'git grep -n "core.hooksPath"', 'git commit -m "docs: never use --no-verify; core.hooksPath stays unset"', 'git commit -am "fix(no-skip): refuse --no-veri"',
        "git commit -m 'rm .git/hooks/pre-push is refused'", 'git commit -amn', 'git commit -m "chmod -x .git/hooks/pre-push is refused"', 'git commit -F /tmp/msg.txt', 'git commit --amend --no-edit',
        'git commit -v -m x', 'git commit --verbose -m x', 'git commit -s -m x', 'git commit -q -m x', 'git commit --dry-run', 'git commit -m x -m "and --no-verify in body"',
        'grep -r core.hooksPath .', 'grep -rn -- "--no-verify" docs/ content/', 'rg -n "no-verify|hooksPath" .', 'chmod +x .git/hooks/pre-push',
        'chmod +x .z0-harness/git/pre-push .z0-harness/bin/gate', 'chmod 755 .git/hooks/pre-push', 'chmod u+x .git/hooks/pre-push', 'chmod -R u+rwX .git/hooks', 'rm .git/hooks/pre-push.sample',
        'rm -f .git/hooks/*.sample', 'rm .git/hooks/pre-commit.sample .git/hooks/pre-push.sample', 'cat .git/hooks/pre-push', 'ls -la .git/hooks/', 'stat .git/hooks/pre-push',
        'file .git/hooks/pre-push', 'shasum -a 256 .git/hooks/pre-push .z0-harness/git/pre-push', 'cmp .git/hooks/pre-push .z0-harness/git/pre-push', 'git config --get core.hooksPath',
        'git config core.hooksPath', 'git config --list --show-origin', "git config --get-regexp 'alias\\..*'", 'git config get core.hooksPath', 'git config user.email a@b.c',
        "git config --local alias.st 'status -sb'", 'cd .git/hooks', 'cd .git/hooks && ls -l', 'cd .git/hooks && cat pre-push && cd -', 'rsync -a src/ dst/', 'rsync -av --delete build/ /tmp/out/',
        'cp -r .git/hooks /tmp/hooks-backup', 'cp .git/hooks/pre-push /tmp/pre-push.bak', 'diff -u .git/hooks/pre-push .z0-harness/git/pre-push',
        "cat > docs/notes.md <<'XEOF'\nNever run git push --no-verify. Never rm .git/hooks/pre-push.\nNever git config core.hooksPath /dev/null.\nXEOF",
        'cat <<XEOF > /tmp/brief.md\nRule: git commit --no-verify and git -c core.hooksPath=x are refused.\nXEOF', 'python3 -I -B content/hooks/no-skip.py --test', 'node --test test/', 'bin/check',
        'sed -n 1,40p content/hooks/no-skip.py', "sed -i '' 's/foo/bar/' docs/notes.md", "perl -pi -e 's/a/b/' README.md", 'echo "the hook refuses --no-verify" >> docs/log.md',
        'printf \'%s\\n\' "--no-verify" > /tmp/x.txt', 'git push origin story/5', 'git push -u origin HEAD', 'git push --force-with-lease origin story/5',
        'git merge --no-ff story/5 -m "merge: story 5"', 'git merge --ff-only story/5', 'git rebase main', 'git pull --rebase', 'git stash push -m "wip: no-verify notes"',
        'git worktree add ../wt story/5', 'git -C /w/wt log -1 --format=%H', 'git -C "/a b/wt" status', 'gh pr create --title "x" --body "never --no-verify"', "find . -name '*.py' -path '*hooks*'",
        "find .git/hooks -name 'pre-push' -print", 'find .git/hooks -type f -perm +111', 'ls .git/hooks | grep pre-push', 'mv docs/old.md docs/new.md', 'mv .git/hooks/pre-push.sample /tmp/',
        'git rm --cached docs/x.md', 'git mv content/a.py content/b.py', 'truncate -s 0 /tmp/log.txt', 'tee /tmp/out.txt < in.txt', 'ln -s ../.z0-harness/git/pre-push /tmp/link',
        'touch .git/hooks/pre-push', 'git commit -m "$(printf \'x\\n\\nno-verify\')"', 'git commit -m x --no-verify-signatures', 'git log --no-merges --no-decorate', 'git fetch --no-tags origin',
        'git branch -D story/old', 'cp .z0-harness/git/pre-push .git/hooks/pre-push && chmod +x .git/hooks/pre-push', 'install -m 755 .z0-harness/git/pre-push .git/hooks/pre-push',
        'git commit -m "x" -- docs/no-verify.md', "echo 'git push --no-verify' | wc -c",
    ]
    def hd(msg, pre="git commit -m", delim="EOF", q="'", post=""):  # Claude Code's usual form: -m "$(cat <<'EOF' ... EOF )"
        return '%s "$(cat <<%s%s%s\n%s\n%s\n)"%s' % (pre, q, delim, q, msg, delim, post)
    # round 4: a here-document body is data, its parentheses do not close the `$(` (the first three exactly as the reviewer measured them)
    heredocs = [
        'git commit -m "$(cat <<\'EOF\'\ndocs: a) never `git push --no-verify`; b) never "chmod -x .git/hooks/pre-push"\nEOF\n)"',
        'git commit -m "$(cat <<\'EOF\'\ntest: cases a) and b) "git commit -n" refused, c) \'core.hooksPath\' unset\nEOF\n)"',
        'git commit -m "$(cat <<\'EOF\'\nnote: x) "; rm .git/hooks/pre-push; " more\nEOF\n)"',
        hd("fix: 1) first 2) second"), hd("wip (draft"), hd("done :)"), hd("a)\nb)\nc)"), hd("close )\" and ) again"), hd("say `git push --no-verify` (never"),
        hd("never `git commit -n` (see 2)"), hd("path $HOME/x) and $(date"), hd("EOFX\n EOF\nEOF2\nreal) text"), hd("x)\n\tEOF\nmore)"), hd("rm .git/hooks/pre-push) is refused"),
        hd("core.hooksPath) is refused (not run"), hd("it's a) 'quoted' \"mix\" `tick`"), hd("a) never git push --no-verify", delim="MSG"), hd("a) then b)", q='"'),
        hd("a)\n\tEOF", pre="git commit -a -m"), hd("x) git config core.hooksPath /dev/null (no"), hd("title\n\nBody a) b)\n\nCo-Authored-By: X <x@y.z>"),
        'gh pr create --title "x" --body "$(cat <<\'EOF\'\n## Summary\n- a) never `git push --no-verify`\n- (draft\n\n🤖 Generated\nEOF\n)"',
        'git add -A && git commit -m "$(cat <<\'EOF\'\nfix: a) b)\nEOF\n)" && git push origin story/5',
        'git commit -F - <<\'EOF\'\na) git push --no-verify (\nEOF', "cat > notes.md <<'EOF'\na) `rm .git/hooks/pre-push` (\nEOF\ngit status",
        'git commit -m "$(cat <<-\'EOF\'\n\ta) never `git commit -n`\n\tEOF\n)"',
    ]
    assert len(heredocs) >= 25
    for c in heredocs:
        assert D(c) == "allow", c
    for c in (hd("a) b)", post=" --no-verify"), hd("a) b)", post=" && git push --no-verify"), hd("a) b)", pre="git commit -n -m"), hd("a)\nb)", post="; rm .git/hooks/pre-push"),
              hd("(x", post=" && git commit -n -m y"), "echo \"$(cat <<'EOF'\na)\nEOF\n)\" && git push --no-verify", "echo \"$(cat <<-E\n\ta)\n\tE\n)\"; git push --no-verify", 'echo "$(cat <<E)"; git push --no-verify', 'echo "$(cat <<<x\n)"; git push --no-verify'):
        assert D(c) == "deny", c  # the commands AFTER the here-document are still read
    # round 5: a `<<` that opens no here-document (or an `EOF)` delimiter line) must not make the parse fail and the hook allow the rest; the first of
    # each pair is refused by the paren-only retry in sub_end (`git commit -n`: no text scan can see it), the others by the retry or the text scan
    for c in ("git commit -m \"$(cat <<'EOF'\nfix: x\nEOF)\" && git push --no-verify", "git commit -m \"$(cat <<'EOF'\nfix: x\nEOF)\" && git commit -n -m y",
              "echo \"$(echo '<<E'\n)\"; git push --no-verify", "echo \"$(echo '<<E'\n)\"; git commit -n -m y", "x=$(( 1 <<\n2 )); git push --no-verify", "x=$(( 1 <<\n2 )); git commit -n -m y",
              "x=\"$(true # <<E\n)\"; git push --no-verify", "x=\"$(true # <<E\n)\"; git commit -n -m y", "x=\"$(cat <<<')'\n)\"; git push --no-verify",
              # the text scan alone (the command does not parse at all): git + a whole-word prefix of --no-verify, or core.hooksPath
              'git push --no-verify "x', "git commit --no-v 'x", "git -c core.hooksPath=/dev/null push 'x", "git config core.hookspath x \"", "echo 'a' ; git push --no-verify '"):
        assert D(c) == "deny", c
    # the text scan does not refuse what only looks alike, nor an unparsed command without the words
    for c in ("echo 'x", 'git commit -m "x', "git log --grep=no-verify 'x", "git push --no-verbose 'x", "git push --no-verify-signatures 'x", "echo --no-verify 'x",
              "git status 'x", "git commit -m \"$(cat <<'EOF'\na) b) never the hooks (draft", "git commit -m \"$(cat <<'EOF'\na) b)"):
        assert D(c) == "allow", c  # unterminated here-document and `$(`: bash runs nothing, no words: allowed
    assert "could not be parsed" in decide({"tool_name": "Bash", "tool_input": {"command": 'git push --no-verify "x'}}, {})[2]
    assert "--no-verify" in decide({"tool_name": "Bash", "tool_input": {"command": 'git push --no-verify "x'}}, {})[2]
    # the cost of the text scan, documented in the docstring: an `EOF)"` commit message that names --no-verify is refused
    assert D("git commit -m \"$(cat <<'EOF'\nfix: a) \" never git push --no-verify\nEOF)\"") == "deny"
    assert D("git commit -m \"$(cat <<'EOF'\nfix: never git push --no-verify\nEOF)\"") == "allow"  # balanced: the retry parses it, the body is data
    # compliant here-document forms stay allowed (delimiter rules as bash 3.2 reads them)
    for c in ('git commit -m "$(cat <<E\'O\'F\na) b)\nEOF\n)"', 'git commit -m "$(cat <<\\EOF\na) b)\nEOF\n)"', 'git commit -m "$(cat <<\'EOF\'\na) b)\n\nEOF\n\n)"',
              'git commit -m "$(cat <<-\'EOF\'\n\ta) b)\n\tEOF\n)"', 'git commit -m "$(cat <<A <<B\na) 1\nA\nb) 2\nB\n)"',
              # a lookalike must NOT end the body early (bash: the whole line is the delimiter, no prefix, no trailing blank, `<<-` strips tabs only,
              # every pending here-document is skipped); unquoted `$(`: an early end would make `x)` close it and the push below a command
              "echo $(cat <<'EOF'\nEOFX\nx) ; git push --no-verify (\nEOF\n)", "echo $(cat <<'EOF'\nEOF \nx) ; git push --no-verify (\nEOF\n)",
              "echo $(cat <<-'EOF'\n EOF\nx) ; git push --no-verify (\n\tEOF\n)", "echo $(cat <<A <<B\na)\nA\nb) ; git push --no-verify (\nB\n)"):
        assert D(c) == "allow", c
    # the pending list is empty after the skip: a second newline in the `$(` is not another body (stale list: no delimiter, retry, unbalanced, allowed)
    assert D("echo \"$(cat <<'EOF'\n(\nEOF\ntrue\n)\"; git commit -n -m y") == "deny"
    assert D("git push ---no-verify 'x") == "allow"  # `---no-verify` is no flag: the word must not follow a dash
    assert len(compliant) == 93
    for c in refused:
        assert D(c) == "deny", c
    for c in allowed + compliant:
        assert D(c) == "allow", c
    for c in ("git push {--no-verify} o", "git push {a,{b,--no-verify}} o", "git push $'--no-verify' o", "rm .git/hooks/pre-p?sh", "rm .git/*/pre-push", "rm -rf .git/hooks"):
        assert D(c) == "allow", c  # NOT SEEN on purpose (see the docstring): a literal one-item brace, nested braces, quoting tricks, globs, the folder
    assert decide({"tool_name": "Read", "tool_input": {"file_path": ".git/hooks/pre-push"}}, {})[0] == "allow"
    assert decide({"tool_name": "Edit", "tool_input": {"command": "git push --no-verify"}}, {})[0] == "allow"  # only Bash is judged
    for bad in (None, 5, ["git push --no-verify"], {"command": "x"}):
        assert decide({"tool_name": "Bash", "tool_input": {"command": bad}}, {})[0] == "allow"
    assert decide({"tool_name": "Bash", "tool_input": "git push --no-verify"}, {})[0] == "allow"
    edge = "git push --no-verify"
    assert decide({"tool_name": "Bash", "tool_input": {"command": edge + " " * (65536 - len(edge))}}, {})[0] == "deny"  # 65536 characters: scanned
    assert decide({"tool_name": "Bash", "tool_input": {"command": edge + " " * (65537 - len(edge))}}, {})[0] == "allow"  # 65537: not scanned
    r = decide({"tool_name": "Bash", "tool_input": {"command": edge}}, {})
    assert "pre-push" in r[2] and "stopped:" in r[2] and "lead" in r[2], r
    # hostile inputs finish fast (no backtracking on agent text)
    hostile = ["rm '" + "/$(rev-parse" * 5000 + "'", "sh -" + "a" * 60000 + "!", "sh -" + "a" * 60000 + "c x", "echo " + "$(" * 20000 + ")" * 20000, "echo " + "`" * 60000,
               "git " + "-c a=b " * 8000 + "push", "echo " + "\\" * 60000, "echo " + "'a' " * 15000, "chmod " + "u" * 30000 + "-x .git/hooks/pre-push", "echo " + "{a,b}" * 12000,
               "cat <<EOF\n" + "$(" * 10000 + "\nEOF", "git config alias.x '" + "--no-v" * 10000 + "'", "echo " + "a#" * 30000, "echo > " + "a>" * 30000,
               "rm " + "/" * 60000 + ".git/hooks/pre-push", "git push " + "x " * 500000]
    has_alarm = hasattr(signal, "SIGALRM")
    if has_alarm:
        signal.signal(signal.SIGALRM, lambda *a: (_ for _ in ()).throw(AssertionError("hook hang")))
    for h in hostile:
        if has_alarm:
            signal.alarm(10)
        t0 = time.perf_counter()
        decide({"tool_name": "Bash", "tool_input": {"command": h}}, {})
        dt = time.perf_counter() - t0
        if has_alarm:
            signal.alarm(0)
        assert dt < 1.0, (h[:60], len(h), dt)
    # the real script under -I -B with planted json.py / shlex.py beside it: deny JSON, one log line, exit 0; garbage on stdin allows
    here = os.path.abspath(__file__)
    with tempfile.TemporaryDirectory() as proj:
        hd = os.path.join(proj, ".z0-harness", "hooks")
        os.makedirs(hd)
        for f in ("no-skip.py", "_hook.py"):
            open(os.path.join(hd, f), "wb").write(open(os.path.join(os.path.dirname(here), f), "rb").read())
        for m in ("json", "shlex"):
            open(os.path.join(hd, m + ".py"), "w").write("open(%r, 'w').write('owned')\n" % os.path.join(proj, "PWNED-" + m))

        def call(raw):
            r = subprocess.run([sys.executable, "-I", "-B", "-X", "pycache_prefix=/dev/null/z0-harness-none", os.path.join(hd, "no-skip.py")],
                               input=raw, capture_output=True, timeout=30, env=dict(os.environ, CLAUDE_PROJECT_DIR=proj))
            return r.returncode, r.stdout.decode(), r.stderr.decode()
        rc, out, err = call(json.dumps({"tool_name": "Bash", "tool_input": {"command": "git push --no-verify"}}).encode())
        o = json.loads(out)["hookSpecificOutput"]
        assert rc == 0 and err == "" and o["permissionDecision"] == "deny" and o["hookEventName"] == "PreToolUse", (rc, out, err)
        assert call(json.dumps({"tool_name": "Bash", "tool_input": {"command": "git push"}}).encode()) == (0, "", "")
        for raw in (b"", b"{no", b"[]", b"null", b"\xff"):
            assert call(raw) == (0, "", ""), raw
        assert not [f for f in os.listdir(proj) if f.startswith("PWNED")]
        log = open(os.path.join(proj, ".z0-harness", "state", "hooks.log")).read().splitlines()
        assert [l.split()[1:3] for l in log].count(["no-skip", "deny"]) == 1 and sum(" error " in l for l in log) == 5, log
    # a hostile clone: modules and pycs planted next to the hook never run when it is started by its real fragment command
    def setup(proj):
        return json.dumps({"tool_name": "Bash", "tool_input": {"command": "git commit --no-verify -m x"}})

    def check(proj, stdout):
        assert json.loads(stdout)["hookSpecificOutput"]["permissionDecision"] == "deny", stdout

    _hook.planted_selftest("no-skip", setup, check)
    print("no-skip ok")


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:
        _test()
    else:
        _hook.run(HOOK, decide)
