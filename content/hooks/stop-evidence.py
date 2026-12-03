# Fail-open hooks catch every error on purpose and the code is tested by its own --test: style rules are off for this file.
# ruff: noqa
# ruff: noqa: PGH004, RUF105
# fmt: off
"""stop-evidence: SubagentStop and PreToolUse(SubagentHandback) hook, a GATE. A subagent may not stop, or hand back its report, without
evidence; it is sent back ONCE per report.
TeammateIdle is NOT judged (decision of the lead, story 5): an idle teammate is not a final stop, a reminder would harass a teammate that
is simply waiting. If it is wired anyway the hook allows and logs `teammate-not-judged` (also with an agent_id and a real transcript).

Verified against Claude Code's hooks reference, https://code.claude.com/docs/en/hooks (sections SubagentStop, TeammateIdle, PreToolUse
"SubagentHandback calls", "Block the action when a hook fails"), 2026-12-01, Claude Code 2.1.333:
- SubagentStop input: stop_hook_active, agent_id, agent_type, agent_transcript_path (the subagent's own file), last_assistant_message,
  transcript_path (the MAIN session's). TeammateIdle: teammate_name, team_name, optional agent_id; no agent_type, no transcript path.
- To send the agent back from SubagentStop: print {"decision":"block","reason":"..."} and exit 0. From PreToolUse: the deny JSON
  (`_hook.emit`); Claude Code then tells the subagent, up to three times, that its report was not delivered.
- `onFailure`: the page says the field "has no effect" on Stop, SubagentStop, TaskCompleted and TeammateIdle hooks. The fragment still
  carries `"onFailure": "block"` on SubagentStop (harmless), but NOTHING here relies on it: any exception while judging is a block
  (once) too, see main(). A script that cannot start (a missing file, an import error before main()) exits non-zero and the stop goes
  ahead: not covered. Garbage on stdin is allowed with an `error` log line: without stop_hook_active the hook cannot know it is not looping.
- SubagentHandback (auto mode: Claude Code gives it to every subagent the Agent tool runs locally except forks). MEASURED 2026-12-01 with
  haiku subagents under `claude -p --permission-mode auto` (probe hooks logging every event with a clock): (a) the report reaches the lead
  BEFORE SubagentStop fires: a SubagentStop block came 0.13 s after the handback call, the lead had the report; (b) that block did NOT make
  the subagent continue: no second SubagentStop (stop_hook_active true) and no second report followed; (c) a PreToolUse hook with matcher
  `SubagentHandback` receives tool_name, agent_id, tool_input.message BEFORE delivery; denying made the subagent continue and call the tool
  again with a corrected message; the lead received ONE report, the second one. So for agents that hand back, the judgement is made at the
  PreToolUse event on the message; the SubagentStop event then defers (log `handback-judged`) because its last_assistant_message is only the
  closing text. The agent that is continued by SendMessage and stops again WITHOUT a handback is deferred too (not judged: a limit).
- The transcript "may lag the in-memory conversation", so the final message is taken from the handback `tool_input.message`, else
  last_assistant_message, else the transcript; the transcript is read only for tool calls made before it, and only its last 2 MB (older
  evidence is not seen: the agent is sent back once, a reminder).
- A Bash result over about 30 KB is stored by Claude Code as `<persisted-output> Output too large (..) ... Preview (first 2KB) ...`: the
  gate's last line is then never in the transcript. That is refused with its own reason (the paths inside are never opened: agent-controlled).
  content/bin/gate should cap its own output (story 7 file; not changed here).

A refusal must never be unrecoverable: when the once-only marker cannot be written or read (state folder read-only, `stops` a FIFO,
symlink or file, the marker file a FIFO, a symlink or write-only) the hook ALLOWS and logs `marker-unavailable`, at PreToolUse and at SubagentStop (a
PreToolUse deny that repeated would lose the report after the 3 denials the reference allows; a crash with no agent_id at PreToolUse allows too).

One reminder, not a trap: allowed without a check when stop_hook_active is true, or when a marker file
.z0-harness/state/stops/<agent_id> exists (same safe-open rules as phase.py) unless the transcript grew since the refusal and
stop_hook_active is false (the agent was continued by SendMessage and stops again: judged again; the marker holds the transcript size at
the refusal). At PreToolUse the marker is removed when it lets the second handback through, so each report is judged once. Exempt types:
config key `stop_exempt` (default Explore, Plan, claude-code-guide, statusline-setup, fork, web-fetch, codebase-memory*). An empty
agent_type on SubagentStop is one of Claude Code's own internal agents: allowed. Limit: when the session runs with `--agent X`, Claude
Code's internal agents carry agent_type X and ARE judged like X.

What counts (the LAST non-empty line of the final message, exactly; no backticks, no trailing text):
 z0-reviewer: its first non-empty line starts with PASS, FIX or BLOCK as the first word (upper case; markdown emphasis and
   trailing punctuation `*_#>:.,;` are stripped: `**PASS**`, `## PASS`, `PASS:`; `Verdict: PASS` and `PASSED` are not), or the last line
   is a valid (a) or (b) below (z0-reviewer.md tells it to hand off or stop that way).
 every other type, unknown ones too: one of
 (a) `stopped: <reason>`, at least 3 words (the reason is logged);
 (b) `handoff: <path> <sha>`: basename of <path> matches HANDOFF*.md, the transcript shows a Write/Edit/MultiEdit of that path, or a Bash
     command that writes it (`>`, `>>`, `tee`), that did not fail; sha is 7 to 40 hex;
 (c) `gate ok <sha>` (7 to 40 hex; `gate ok -`, the gate's word outside a git repository, is refused) AND the transcript shows a Bash
     tool_use whose command is exactly `cd <dir> && <gate>` or `<gate>`, optionally followed by ` 2>&1` (no `;`, pipe, other redirect), where
     <gate> resolves (realpath) to exactly $CLAUDE_PROJECT_DIR/.z0-harness/bin/gate (a fake gate elsewhere does not count; without
     CLAUDE_PROJECT_DIR (c) cannot be checked and is refused; a backslash-escaped space, `cd -- dir` and `cd dir&&gate` are fine) and <dir> is a
     plain path (no `$`, backtick, glob, brace or `~`), and the transcript shows no write onto any `.z0-harness/bin/gate` path (Write/Edit/
     MultiEdit, a redirect, tee, cp, mv, install, rsync, ln, dd, sed -i, rm: the pin cannot be beaten by overwriting the gate first), AND the
     tool_result of that call (same tool_use_id) ends with the line `gate ok <sha>`, same sha, AND after that result no Write/Edit/MultiEdit/
     NotebookEdit that succeeded (a HANDOFF*.md write excepted) and no Bash command that runs `git commit|merge|rebase|reset|checkout|
     cherry-pick|am|stash|switch|restore|revert|pull|apply|clean` (`stash list|show` and `restore --staged` without `--worktree` change no file and
     are not counted; found with no-skip.py's tokenizer: through `-C dir`, `sh -c`, `$(..)`;
     an `echo` or here-document that only mentions one does not count; a command that does not parse counts).
 Only a real tool_result counts. Not seen (friction, not a sandbox): a tree changed by a Bash command other than those git ones (sed -i, a
 script), by anything outside the Bash/Write/Edit tools, a gate run in a folder that is not the worktree, the sha not being HEAD (no git call here).
 A gate started with run_in_background can never satisfy (c): its tool result is only a start notice, not the gate's last line; the refusal says so.
No git call and no shell here. Python 3.12+, stdlib only.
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
import fnmatch  # noqa: E402
import json  # noqa: E402
import re  # noqa: E402
import stat  # noqa: E402

try:  # the tokenizer of no-skip.py reads Bash commands; without it (c) cannot be checked and is refused
    _ns = _load("no-skip")
except (Exception, SystemExit):  # _load exits on failure (one stderr line)
    _ns = None

HOOK = "stop-evidence"
AGENT_ID = re.compile(r"[A-Za-z0-9_-]{1,64}")  # becomes a file name: fullmatch, never `$`
TAIL = 2 * 1024 * 1024
HEX = r"[0-9a-fA-F]{7,40}"
STOPPED = re.compile(r"stopped: (.+)")
HANDOFF = re.compile(r"handoff: (\S+) (%s)" % HEX)
GATE_OK = re.compile(r"gate ok (%s)" % HEX)
_PLAIN = r"""(?:"[^"\n$`\\*?\[\]{}]+"|'[^'\n]+'|(?:\\ |[^\s;&|<>$`"'()\\*?\[\]{}~!#])+)"""
GATE_CMD = re.compile(r"(?:cd +(?:-- +)?(?P<d>%s) *&& *)?(?P<g>%s)(?: +2>&1)?" % (_PLAIN, _PLAIN))
WRITERS = ("Write", "Edit", "MultiEdit", "NotebookEdit")
MUT_SUBS = {"commit", "merge", "rebase", "reset", "checkout", "cherry-pick", "am", "stash", "switch", "restore", "revert", "pull", "apply", "clean"}
TOO_BIG = ("the gate output was too large to be captured (Claude Code keeps only a 2 KB preview of a Bash result over about 30 KB, so the "
           "`gate ok` line cannot be seen): run the gate so that it prints little, or hand off with `handoff:` / `stopped:`")


def read_tail(path):
    """(last TAIL bytes cut at a line start, file size) of a regular file; None when it is not one. Never follows a symlink, never blocks (FIFO)."""
    fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0))
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode):
            return None
        start = max(0, st.st_size - TAIL)
        os.lseek(fd, start, os.SEEK_SET)
        data = b""
        while len(data) < TAIL + 65536:
            chunk = os.read(fd, 1 << 20)
            if not chunk:
                break
            data += chunk
    finally:
        os.close(fd)
    if start > 0:
        data = data.partition(b"\n")[2]  # the first line is cut by the window
    return data, st.st_size


def _text_of(content):
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(b.get("text", "") for b in content if isinstance(b, dict) and b.get("type") == "text" and isinstance(b.get("text"), str))
    return ""


def parse(data):
    """(events, last_assistant) of a transcript. events: ordered ("use", {id,name,input}) and ("result", {id,text,err,big}) only from
    `assistant` / `user` entries (other entry types hold copies). last_assistant: {"text": str, "uses": [..]} of the last assistant entry."""
    events, last = [], None
    for raw in data.split(b"\n"):
        try:
            o = json.loads(raw.decode("utf-8", "replace"))
            t = o.get("type")
            c = o["message"]["content"]
        except Exception:
            continue
        if t not in ("assistant", "user") or not isinstance(c, list):
            continue
        uses = []
        for b in c:
            if not isinstance(b, dict):
                continue
            if t == "assistant" and b.get("type") == "tool_use" and isinstance(b.get("input"), dict):
                u = {"id": b.get("id"), "name": b.get("name"), "input": b["input"]}
                events.append(("use", u))
                uses.append(u)
            elif t == "user" and b.get("type") == "tool_result":
                text = _text_of(b.get("content"))
                events.append(("result", {"id": b.get("tool_use_id"), "text": text, "err": b.get("is_error") is True,
                                          "big": text.startswith("<persisted-output>")}))
        if t == "assistant":
            last = {"text": _text_of(c), "uses": uses}
    return events, last


def final_text(inp, last):
    """The agent's final message: the SubagentHandback report when that was its last call, else last_assistant_message, else the transcript."""
    if last:
        for u in last["uses"]:
            if u["name"] == "SubagentHandback" and isinstance(u["input"].get("message"), str):
                return u["input"]["message"]
    m = inp.get("last_assistant_message")
    if isinstance(m, str) and m.strip():
        return m
    return last["text"] if last else ""


def lines_of(text):
    return [l.strip() for l in text.splitlines() if l.strip()]


def mutates(cmd, depth=0):
    """True when a Bash command runs a git command of MUT_SUBS (tokenized like no-skip: through -C, sh -c, eval, $(..); a mention in an
    echo or a here-document does not count). A command that does not parse counts, and so does a missing tokenizer."""
    if _ns is None:
        return True
    try:
        cmds = _ns.tokenize(cmd)
    except ValueError:
        return True
    for words, _redirs, subs in cmds:
        _assigns, prog, args = _ns.resolve(words)
        if prog == "git":
            i, _ = _ns.git_sub(args)
            if i < len(args) and args[i] in MUT_SUBS:
                rest = args[i + 1:]
                if args[i] == "stash" and rest and rest[0] in ("list", "show"):
                    pass  # reads only
                elif args[i] == "restore" and ("--staged" in rest or "-S" in rest) and "--worktree" not in rest and "-W" not in rest:
                    pass  # the index only: no file changes
                else:
                    return True
        elif prog in _ns.SHELLS and depth < 4:
            for k, a in enumerate(args):
                if a.startswith("-") and not a.startswith("--") and "c" in a[1:] and a[1:].isalpha() and k + 1 < len(args):
                    if mutates(args[k + 1], depth + 1):
                        return True
                    break
        elif prog == "eval" and depth < 4 and mutates(" ".join(args), depth + 1):
            return True
        if depth < 4 and any(mutates(s, depth + 1) for s in subs):
            return True
    return False


def check_a(last):
    m = STOPPED.fullmatch(last)
    if not m:
        return None, "the last line is not `stopped: <reason>`"
    if len(m.group(1).split()) < 3:
        return None, "the reason after `stopped:` has fewer than 3 words"
    return m.group(1), None


def bash_writes(cmd, want):
    """True when a Bash command writes the file `want` (normalised path): a redirect `>`, `>>`, `>|` or `tee [-a]`."""
    if _ns is None or len(cmd) > 65536:
        return False
    try:
        cmds = _ns.tokenize(cmd)
    except ValueError:
        return False
    for words, redirs, _subs in cmds:
        for op, target in redirs:
            if ">" in op and os.path.normpath(target) == want:
                return True
        _a, prog, args = _ns.resolve(words)
        if prog == "tee" and any(not a.startswith("-") and os.path.normpath(a) == want for a in args):
            return True
    return False


def written(events, path):
    """True when a Write/Edit/MultiEdit of `path` (same normalised path, or a relative `path` that ends it), or a Bash write of it, was made and did not fail."""
    want = os.path.normpath(path)
    failed = {e[1]["id"] for e in events if e[0] == "result" and e[1]["err"]}
    for kind, e in events:
        if kind != "use" or e["id"] in failed:
            continue
        if e["name"] in ("Write", "Edit", "MultiEdit"):
            p = e["input"].get("file_path")
            if isinstance(p, str):
                got = os.path.normpath(p)
                if got == want or (not os.path.isabs(want) and got.endswith("/" + want)):
                    return True
        elif e["name"] == "Bash" and isinstance(e["input"].get("command"), str) and os.path.isabs(want) and bash_writes(e["input"]["command"], want):
            return True
    return False


def check_b(last, events):
    m = HANDOFF.fullmatch(last)
    if not m:
        return False, "the last line is not `handoff: <path> <sha>` (sha 7 to 40 hex)"
    if not fnmatch.fnmatchcase(os.path.basename(m.group(1)), "HANDOFF*.md"):
        return False, "the path of the handoff must have a name matching HANDOFF*.md"
    if not written(events, m.group(1)):
        return False, "the transcript shows no Write, Edit or Bash write of %s" % _hook._clean(m.group(1))[:200]
    return True, None


def _unq(tok):
    return tok[1:-1] if len(tok) >= 2 and tok[0] == tok[-1] and tok[0] in "\"'" else tok.replace("\\ ", " ")


def gate_cmd(cmd, project):
    """True when the Bash command is the project's gate: [cd <plain dir> && ]<gate>[ 2>&1], <gate> resolving to <project>/.z0-harness/bin/gate."""
    if len(cmd) > 4096:
        return False
    m = GATE_CMD.fullmatch(cmd.strip())
    if not m:
        return False
    g = _unq(m.group("g"))
    d = _unq(m.group("d")) if m.group("d") else "/"
    if not os.path.isabs(g) or d.startswith("~") or "\n" in g or "\n" in d:
        return False
    want = os.path.join(os.path.realpath(project), ".z0-harness", "bin", "gate")
    return os.path.realpath(g) == want


def touches_gate(events):
    """True when the transcript shows a WRITE onto a `.z0-harness/bin/gate` path (judged by the normalised path ending, so a relative path after a
    `cd` counts): Write/Edit/MultiEdit, a Bash redirect `>` `>>` `>|` `&>`, `tee`, `rm`/`unlink`/`truncate`, `sed -i` / `perl -i`, `dd of=`, and
    `cp`/`mv`/`install`/`rsync`/`ln`/`ditto` with the gate as the LAST argument (the destination). Reading it (sed -n, cp from it, dd if=,
    perl -n, ln -s from it, rsync from it) is fine. A command that does not parse ran nothing."""
    def hits(p):
        return isinstance(p, str) and os.path.normpath(p).endswith(".z0-harness/bin/gate")
    for kind, e in events:
        if kind != "use":
            continue
        if e["name"] in ("Write", "Edit", "MultiEdit") and hits(e["input"].get("file_path")):
            return True
        cmd = e["input"].get("command") if e["name"] == "Bash" else None
        if not isinstance(cmd, str) or ".z0-harness/bin/" not in cmd or _ns is None:
            continue
        try:
            cmds = _ns.tokenize(cmd)
        except ValueError:
            continue
        for words, redirs, _subs in cmds:
            if any(">" in op and hits(t) for op, t in redirs):
                return True
            _a, prog, args = _ns.resolve(words)
            rest = [a for a in args if not a.startswith("-")]
            if ((prog in ("tee", "rm", "unlink", "truncate") and any(hits(a) for a in rest))
                    or (prog in ("sed", "perl") and any(a.startswith("-") and not a.startswith("--") and "i" in a[1:] and a[1:].isalpha() or a.startswith("-i") or a.startswith("--in-place") for a in args)
                        and any(hits(a) for a in rest))
                    or (prog == "dd" and any(a.startswith("of=") and hits(a[3:]) for a in args))
                    or (prog in ("cp", "mv", "install", "rsync", "ln", "ditto") and rest and hits(rest[-1]))):
                return True
    return False


def check_c(last, events, project):
    if last == "gate ok -":
        return False, "`gate ok -` means the gate ran outside a git repository (a copy without .git?): run it from your worktree, whose sha it prints"
    m = GATE_OK.fullmatch(last)
    if not m:
        return False, "the last line is not `gate ok <sha>` (sha 7 to 40 hex)"
    if not project:
        return False, "CLAUDE_PROJECT_DIR is not set, so the path of the gate cannot be checked"
    if _ns is None:
        return False, "no-skip.py is missing next to this hook, so the commands after the gate cannot be checked"
    want = "gate ok " + m.group(1)
    results = {}
    for i, (kind, e) in enumerate(events):
        if kind == "result":
            results.setdefault(e["id"], (i, e))
    hit, big = None, False
    for i in range(len(events) - 1, -1, -1):
        kind, e = events[i]
        cmd = e["input"].get("command") if kind == "use" and e["name"] == "Bash" else None
        if not isinstance(cmd, str) or e["id"] not in results or not gate_cmd(cmd, project):
            continue
        j, r = results[e["id"]]
        ls = lines_of(r["text"])
        if j > i and not r["err"] and ls and ls[-1] == want:
            hit = j
            break
        if j > i and r["big"]:
            big = True
    if hit is None:
        if big:
            return False, TOO_BIG
        return False, ("the transcript has no Bash call of exactly `cd <dir> && <main>/.z0-harness/bin/gate` (or the bare path; the project's own gate, "
                       "optionally followed by ` 2>&1`) whose tool result ends with the line `%s` (a pipe, `;`, another gate file, `echo`, another sha, "
                       "text typed by you, or a gate started with run_in_background, whose result is only a start notice, do not count)" % want)
    if touches_gate(events):
        return False, "the transcript shows a write onto a .z0-harness/bin/gate file: only the project's own, untouched gate counts"
    failed = {e["id"] for kind, e in events if kind == "result" and e["err"]}
    for kind, e in events[hit + 1:]:
        if kind != "use" or e["id"] in failed:
            continue
        p = e["input"].get("file_path") or e["input"].get("notebook_path")
        if e["name"] in WRITERS and not (isinstance(p, str) and fnmatch.fnmatchcase(os.path.basename(p), "HANDOFF*.md")):
            return False, "a %s call came after the gate result, so the tested tree changed: run the gate again" % e["name"]
        if e["name"] == "Bash" and isinstance(e["input"].get("command"), str) and mutates(e["input"]["command"]):
            return False, ("a git %s command came after the gate result, so the tested tree changed: run the gate again"
                           % "/".join(sorted(MUT_SUBS)))
    return True, None


def verdict_word(line):
    """PASS, FIX or BLOCK when the first word of the line is exactly one (markdown emphasis and trailing punctuation stripped), else None."""
    t = line.lstrip("*_#> \t").split(None, 1)
    w = t[0].strip("*_#>:.,;") if t else ""
    return w if w in ("PASS", "FIX", "BLOCK") else None


def judge(role, final, events, project):
    """(ok, note, why) for a final message and the transcript events. why is the text of the refusal when not ok."""
    ls = lines_of(final)
    last = ls[-1] if ls else ""
    ra, wa = check_a(last)
    if ra is not None:
        return True, "stopped: " + _hook._clean(ra)[:200], ""
    okb, wb = check_b(last, events)
    if okb:
        return True, "handoff", ""
    if role == "reviewer":
        v = verdict_word(ls[0]) if ls else None
        if v:
            return True, "verdict " + v, ""
        wc = "the first word of your reply is not PASS, FIX or BLOCK (upper case)"
        return False, "reviewer-no-verdict", ("Your reply must START with PASS, FIX or BLOCK (the verdict word alone or followed by `:` or text), "
                                              "or end with (a) `stopped: <reason>` or (b) `handoff: <path> <sha>`. Missing: %s; (a) %s; (b) %s." % (wc, wa, wb))
    okc, wc = check_c(last, events, project)
    if okc:
        return True, "gate-ok", ""
    return False, "no-evidence", ("You may not stop yet: the LAST line of your reply must be exactly one of these three. "
                                  "(a) `stopped: <reason>` (3 words or more). (b) `handoff: <path> <sha>`: a HANDOFF*.md you wrote, sha 7 to 40 hex. "
                                  "(c) `gate ok <sha>`: after running `cd <worktree> && <main>/.z0-harness/bin/gate` alone (no pipe, no `;`), whose tool result "
                                  "ends with that same line, and with no edit or git commit after it. Missing: (a) %s; (b) %s; (c) %s. "
                                  "This reminder comes once; the next try is not checked." % (wa, wb, wc))


def transcript_events(inp, aid):
    """(events, last_assistant, why, size) ; why is a short word when there is no transcript to read."""
    tp = inp.get("agent_transcript_path")
    if not isinstance(tp, str) or not tp:
        main = inp.get("transcript_path")
        if not isinstance(main, str) or not main.endswith(".jsonl") or not aid:
            return [], None, "no-transcript", None
        tp = os.path.join(main[:-len(".jsonl")], "subagents", "agent-%s.jsonl" % aid)
    try:
        got = read_tail(tp)
    except (OSError, ValueError):
        return [], None, "no-transcript", None
    if got is None:
        return [], None, "transcript-not-regular", None
    events, last = parse(got[0])
    return events, last, None, got[1]


def marker_size(aid, sub="stops"):
    """None when the agent has no marker (or it cannot be inspected: stop_hook_active still stops a loop), -2 when it exists but cannot be read, else the size noted in it (-1 if it holds no number)."""
    try:
        st = _hook._state(sub)
    except OSError:
        return None
    if st is None:
        return None
    try:
        fd = os.open(os.path.join(st, aid), os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0))
    except PermissionError:
        return -2  # a marker we cannot read (mode 0200): the caller must not guess
    except OSError:
        return None
    if not stat.S_ISREG(os.fstat(fd).st_mode):
        os.close(fd)
        return None
    try:
        raw = os.read(fd, 64)
    finally:
        os.close(fd)
    try:
        return int(raw.strip() or b"-1")
    except ValueError:
        return -1


def mark(aid, size, sub="stops"):
    _hook.safe_truncate(aid, sub)
    return _hook.safe_append(aid, b"%d\n" % (size or 0), sub) is not None


def unmark(aid, sub="stops"):
    try:
        st = _hook._state(sub)
        if st:
            os.unlink(os.path.join(st, aid))  # unlink never follows a symlink
    except Exception:
        pass


def decide(inp, cfg=None):
    """(decision, note, reason): decision allow or deny; deny carries the reason sent to the agent."""
    cfg = cfg or _hook.config()
    event = inp.get("hook_event_name") if isinstance(inp.get("hook_event_name"), str) else "SubagentStop"
    aid = inp.get("agent_id") if isinstance(inp.get("agent_id"), str) and AGENT_ID.fullmatch(inp["agent_id"]) else None
    atype = inp.get("agent_type") if isinstance(inp.get("agent_type"), str) else ""
    who = "agent=%s type=%s" % (aid or "-", _hook._clean(atype)[:64] or "-")
    if event == "TeammateIdle":
        return "allow", "teammate-not-judged " + who, ""  # an idle teammate is not a final stop
    handback = event == "PreToolUse"
    if handback:
        ti = inp.get("tool_input") if isinstance(inp.get("tool_input"), dict) else {}
        if inp.get("tool_name") != "SubagentHandback" or not isinstance(ti.get("message"), str):
            return "allow", "not-handback " + who, ""
        if not aid:
            return "allow", "no-agent-id " + who, ""  # not a subagent
        if atype in cfg["stop_exempt"]:
            return "allow", "exempt " + who, ""
        mark(aid, 0, "handback")  # SubagentStop defers to this judgement
        m = marker_size(aid)
        if m == -2:
            return "allow", "marker-unavailable " + who, ""
        if m is not None:  # the second handback after a refusal: through, and the next report is judged anew
            unmark(aid)
            return "allow", "second-handback " + who, ""
    else:
        if inp.get("stop_hook_active") is True:
            return "allow", "second-stop stop_hook_active " + who, ""
        if not atype.strip():
            return "allow", "no-agent-type " + who, ""  # Claude Code's own internal agents
        if atype in cfg["stop_exempt"]:
            return "allow", "exempt " + who, ""
        if aid and marker_size(aid, "handback") is not None:
            return "allow", "handback-judged " + who, ""
    events, last, why, size = transcript_events(inp, aid)
    if not handback:
        m = marker_size(aid) if aid else None
        if m == -2:
            return "allow", "marker-unavailable " + who, ""
        if m is not None and not (m >= 0 and size is not None and size > m):
            return "allow", "second-stop marker " + who, ""  # sent back before, and the transcript has not grown since
    role = "reviewer" if atype == "z0-reviewer" or atype.endswith(":z0-reviewer") else "implementer"
    final = inp["tool_input"]["message"] if handback else final_text(inp, last)
    ok, note, reason = judge(role, final, events, os.environ.get("CLAUDE_PROJECT_DIR"))
    if why:
        note += " (%s)" % why
    if ok:
        return "allow", "%s %s" % (note, who), ""
    if aid and not mark(aid, size):  # the once-only marker cannot be kept: a refusal could repeat, and at PreToolUse the report would be lost
        return "allow", "marker-unavailable %s" % who, ""
    return "deny", "%s %s" % (note, who), reason


def block(reason, event="SubagentStop"):
    """Print the decision JSON (block for SubagentStop, deny for PreToolUse); False if stdout is broken."""
    try:
        if event == "PreToolUse":
            return _hook.emit(reason)
        print(json.dumps({"decision": "block", "reason": reason}))
        sys.stdout.flush()
        return True
    except Exception:
        return False


CRASH = ("stop-evidence could not check your stop (internal error). Reply again; the LAST line must be exactly one of: `stopped: <reason>`, "
         "`handoff: <path> <sha>` or `gate ok <sha>` (after running the gate). This reminder comes once.")


def main():
    try:
        raw = sys.stdin.buffer.read(1 << 20)
        inp = json.loads(raw.decode("utf-8", "replace"))
        if not isinstance(inp, dict):
            raise ValueError("input is not an object")
    except Exception as e:
        _hook.log(HOOK, "error", "-", "bad stdin: %s" % type(e).__name__)
        sys.exit(0)  # cannot tell stop_hook_active: blocking could loop
    event = inp.get("hook_event_name") if isinstance(inp.get("hook_event_name"), str) else "-"
    try:
        decision, note, reason = decide(inp)
    except BaseException as e:  # a crash must not wave a stop through (onFailure has no effect on this event), and must not loop
        if isinstance(e, (SystemExit, KeyboardInterrupt)):
            raise
        _hook.log(HOOK, "error", event, "%s: %s" % (type(e).__name__, e))
        if inp.get("stop_hook_active") is True:
            sys.exit(0)
        aid = inp.get("agent_id")
        if isinstance(aid, str) and AGENT_ID.fullmatch(aid):
            try:
                if marker_size(aid) is not None:
                    if event == "PreToolUse":
                        unmark(aid)
                    sys.exit(0)
                if not mark(aid, 0):
                    _hook.log(HOOK, "allow", event, "marker-unavailable crash")
                    sys.exit(0)
            except Exception:
                pass
        elif event == "PreToolUse":
            sys.exit(0)  # no agent to mark: never deny a report that could be asked for again and again
        decision, note, reason = "deny", "crash", CRASH
    _hook.log(HOOK, decision, event, note)
    if decision == "deny" and not block(reason, event):
        _hook.log(HOOK, "error", event, "stdout closed")
        os._exit(0)
    sys.exit(0)


def _test():
    import contextlib
    import io
    import subprocess
    import tempfile
    here = os.path.abspath(__file__)
    SHA = "abc1234def5678"
    GATE = None  # set below: the project's own gate (CLAUDE_PROJECT_DIR is pinned)

    def A(*blocks):
        return {"type": "assistant", "message": {"role": "assistant", "content": list(blocks)}}

    def T(t):
        return {"type": "text", "text": t}

    def U(i, name, **inp):
        return {"type": "tool_use", "id": i, "name": name, "input": inp}

    def R(i, text, err=False):
        return {"type": "user", "message": {"role": "user", "content": [{"type": "tool_result", "tool_use_id": i, "content": text, "is_error": err}]}}

    def gate_run(i="g1", cmd=None, out="building\ngate ok " + SHA + "\n"):
        return [A(U(i, "Bash", command=cmd or "cd /work/wt && " + GATE)), R(i, out)]

    with tempfile.TemporaryDirectory() as d:
        os.environ["CLAUDE_PROJECT_DIR"] = d
        GATE = os.path.join(os.path.realpath(d), ".z0-harness", "bin", "gate")
        n = [0]

        def run(entries, final, atype="z0-implementer", event="SubagentStop", **extra):
            """decide() on a fresh agent with a fixture transcript whose last assistant text is `final`."""
            n[0] += 1
            tp = os.path.join(d, "t%d.jsonl" % n[0])
            ents = list(entries) + ([A(T(final))] if final is not None else [])
            with open(tp, "w") as f:
                f.write("".join(json.dumps(e) + "\n" for e in ents))
            inp = {"hook_event_name": event, "agent_id": "ag%d" % n[0], "agent_type": atype, "agent_transcript_path": tp, "transcript_path": "/x/main.jsonl",
                   "cwd": d, "stop_hook_active": False, "last_assistant_message": final if final is not None else ""}
            inp.update(extra)
            return decide(inp)

        def ok(*a, **k):
            r = run(*a, **k)
            assert r[0] == "allow", (a, r)
            return r

        def no(*a, **k):
            r = run(*a, **k)
            assert r[0] == "deny", (a, r)
            return r

        # (c) gate ok: real run with the ok line, same sha, nothing after
        ok(gate_run(), "done\ngate ok " + SHA)
        ok(gate_run(cmd=GATE), "gate ok " + SHA)  # the bare path
        ok(gate_run(cmd="cd '/w t/wt' && '%s'" % GATE), "gate ok " + SHA)
        ok(gate_run(cmd="cd /work/wt && " + GATE + " 2>&1"), "gate ok " + SHA)  # 2>&1 cannot hide the exit status
        ok(gate_run(cmd=GATE + " 2>&1"), "gate ok " + SHA)
        ok(gate_run(cmd="cd /x&&" + GATE), "gate ok " + SHA)  # no spaces around &&
        ok(gate_run(cmd="cd -- /x && " + GATE), "gate ok " + SHA)
        ok(gate_run(cmd="cd /x && " + GATE.replace(" ", "\\ ")), "gate ok " + SHA)  # a backslash-escaped space is part of the path
        ok(gate_run(cmd="cd /a\\ b/c && " + GATE), "gate ok " + SHA)
        lk = os.path.join(os.path.dirname(d), "lk dir z")  # a project reached through a path with a space (a link to the real one)
        if os.path.lexists(lk):
            os.unlink(lk)  # a stale link of an aborted run would point at a deleted folder
        os.symlink(d, lk)
        sp = os.path.join(lk, ".z0-harness", "bin", "gate")
        ok(gate_run(cmd="cd /x && " + sp.replace(" ", "\\ ")), "gate ok " + SHA)
        ok(gate_run(cmd="cd /x && '" + sp + "'"), "gate ok " + SHA)
        no(gate_run(cmd="cd /x && " + sp), "gate ok " + SHA)  # an unescaped space splits the word: not the gate command
        os.unlink(lk)
        for rd in ("git stash list", "git -C /w stash show -p", "git restore --staged .", "git restore -S f", "git -C '/a b' restore --staged ."):
            ok(gate_run() + [A(U("rd", "Bash", command=rd)), R("rd", "x")], "gate ok " + SHA)
        ok(gate_run(out="gate ok " + SHA), "gate ok " + SHA)
        ok(gate_run(out="x\ngate ok " + SHA + "\n\n"), "gate ok " + SHA)  # trailing blank lines of the result
        ok(gate_run() + [A(U("w9", "Write", file_path="/work/wt/HANDOFF.md", content="x")), R("w9", "ok")], "gate ok " + SHA)  # a handoff write is exempt
        ok(gate_run() + [A(U("b9", "Bash", command="git -C /work/wt log --oneline")), R("b9", "x"), A(U("r9", "Read", file_path="/f")), R("r9", "x")], "gate ok " + SHA)
        ok(gate_run() + [A(U("w8", "Write", file_path="/work/wt/a.py", content="x")), R("w8", "denied", err=True)], "gate ok " + SHA)  # a FAILED write changed nothing
        for rd in ("sed -n 1,40p " + GATE, "cp " + GATE + " /tmp/gate.bak", "dd if=" + GATE + " of=/dev/null", "perl -ne print " + GATE, "ln -s " + GATE + " /tmp/g",
                   "rsync -a " + GATE + " /tmp/", "cat " + GATE, "head -5 " + GATE, "mv " + GATE + " /tmp/g", "ls -l " + GATE, "echo '> " + GATE + "'", "sed -n 1p " + GATE + " > /tmp/o"):
            ok([A(U("rd", "Bash", command=rd)), R("rd", "x")] + gate_run(), "gate ok " + SHA)  # reading the gate is not writing it
        ok([A(U("rd", "Bash", command="echo 'x > " + GATE)), R("rd", "x")] + gate_run(), "gate ok " + SHA)  # unparsable: it ran nothing
        ok(gate_run() + [A(U("e8", "Bash", command="echo run git commit later")), R("e8", "x"), A(U("e9", "Bash", command="cat <<'EOF'\ngit reset --hard\nEOF")), R("e9", "x"),
                         A(U("e7", "Bash", command="git status && git diff")), R("e7", "x")], "gate ok " + SHA)  # a mention is not a run
        for hdoc in ("echo \"$(cat <<'E'\na) then `git commit -m x` later\nE\n)\" > /tmp/n.md", "cat > /tmp/n.md <<'E'\nnotes (draft `git reset --hard`\nE",
                     "echo \"$(cat <<'E'\nx) git checkout main (\nE\n)\" > /tmp/n.md", "gh pr create --body \"$(cat <<'EOF'\n- a) run `git commit` (b\nEOF\n)\""):
            ok(gate_run() + [A(U("hd", "Bash", command=hdoc)), R("hd", "x")], "gate ok " + SHA)  # a here-document with an unbalanced ) is data, not a mutation
        no(gate_run() + [A(U("hd", "Bash", command="git commit -m \"$(cat <<'E'\na) b)\nE\n)\"")), R("hd", "x")], "gate ok " + SHA)  # a real commit still is
        no(gate_run() + [A(U("hd", "Bash", command="git commit -m 'x'")), R("hd", "x")], "gate ok " + SHA)
        no(gate_run() + [A(U("hd", "Bash", command="cat > /tmp/n <<'E'\na)\nE\ngit commit -m x")), R("hd", "x")], "gate ok " + SHA)
        ok(gate_run("g1", out="old\ngate ok 1111111\n") + gate_run("g2"), "gate ok " + SHA)  # the last run counts
        # (c) refused
        for name, ents, fin in (
                ("echo", [A(U("e", "Bash", command="echo gate ok " + SHA)), R("e", "gate ok " + SHA + "\n")], "gate ok " + SHA),
                ("typed only", [], "gate ok " + SHA),
                ("brief quoting the rule", [{"type": "user", "message": {"role": "user", "content": [T("The last line must be gate ok " + SHA)]}}], "gate ok " + SHA),
                ("write after", gate_run() + [A(U("w", "Write", file_path="/work/wt/a.py", content="x")), R("w", "ok")], "gate ok " + SHA),
                ("edit after", gate_run() + [A(U("w", "Edit", file_path="/work/wt/a.py")), R("w", "ok")], "gate ok " + SHA),
                ("multiedit after", gate_run() + [A(U("w", "MultiEdit", file_path="/work/wt/a.py")), R("w", "ok")], "gate ok " + SHA),
                ("notebook after", gate_run() + [A(U("w", "NotebookEdit", notebook_path="/work/wt/a.ipynb")), R("w", "ok")], "gate ok " + SHA),
                ("handoff-like name after", gate_run() + [A(U("w", "Write", file_path="/work/wt/NOT-HANDOFF.md", content="x")), R("w", "ok")], "gate ok " + SHA),
                ("commit after", gate_run() + [A(U("c", "Bash", command="git -C /work/wt commit -am x")), R("c", "ok")], "gate ok " + SHA),
                ("stash after", gate_run() + [A(U("c", "Bash", command="cd /w && git stash")), R("c", "ok")], "gate ok " + SHA),
                ("checkout after", gate_run() + [A(U("c", "Bash", command="ls; git checkout main")), R("c", "ok")], "gate ok " + SHA),
                ("gate ok -", gate_run(out="gate ok -"), "gate ok -"),
                ("fake gate elsewhere", gate_run(cmd="cd /w && /tmp/f/.z0-harness/bin/gate"), "gate ok " + SHA),
                ("fake gate, bare", gate_run(cmd="/work/main/.z0-harness/bin/gate"), "gate ok " + SHA),
                ("dir by substitution", gate_run(cmd='cd "$(touch /tmp/p; echo /w)" && ' + GATE), "gate ok " + SHA),
                ("dir by backticks", gate_run(cmd="cd `echo /w` && " + GATE), "gate ok " + SHA),
                ("dir glob", gate_run(cmd="cd /w* && " + GATE), "gate ok " + SHA),
                ("dir brace", gate_run(cmd="cd /w{a,b} && " + GATE), "gate ok " + SHA),
                ("dir variable", gate_run(cmd="cd $HOME && " + GATE), "gate ok " + SHA),
                ("dir variable 2", gate_run(cmd="cd /w/$X && " + GATE), "gate ok " + SHA),
                ("padded over 4096", gate_run(cmd="cd /work/wt" + " " * 5000 + "&& " + GATE), "gate ok " + SHA),
                ("dir tilde", gate_run(cmd="cd ~ && " + GATE), "gate ok " + SHA),
                ("dir tilde quoted", gate_run(cmd='cd "~/x" && ' + GATE), "gate ok " + SHA),
                ("dir newline", gate_run(cmd="cd '/w\nx' && " + GATE), "gate ok " + SHA),
                ("gate glob", gate_run(cmd="cd /w && " + os.path.dirname(os.path.dirname(os.path.dirname(GATE))) + "/.z0-har*/bin/gate"), "gate ok " + SHA),
                ("gate via variable", gate_run(cmd="cd /w && $G/.z0-harness/bin/gate"), "gate ok " + SHA),
                ("or", gate_run(cmd=GATE + " || true"), "gate ok " + SHA),
                ("amp", gate_run(cmd=GATE + " &"), "gate ok " + SHA),
                ("2>/dev/null", gate_run(cmd=GATE + " 2>/dev/null"), "gate ok " + SHA),
                ("sh -c", gate_run(cmd="sh -c '%s'" % GATE), "gate ok " + SHA),
                ("persisted", [A(U("g1", "Bash", command=GATE)), R("g1", "<persisted-output>\nOutput too large (33.5KB). Full output saved to: /x/y.txt\n\nPreview (first 2KB):\nlots\n</persisted-output>")], "gate ok " + SHA),
                ("sha mismatch", gate_run(), "gate ok 9999999"),
                ("git stash after", gate_run() + [A(U("c", "Bash", command="git stash")), R("c", "ok")], "gate ok " + SHA),
                ("git stash push after", gate_run() + [A(U("c", "Bash", command="git stash push -m x")), R("c", "ok")], "gate ok " + SHA),
                ("git stash pop after", gate_run() + [A(U("c", "Bash", command="git stash pop")), R("c", "ok")], "gate ok " + SHA),
                ("git stash drop after", gate_run() + [A(U("c", "Bash", command="git stash drop")), R("c", "ok")], "gate ok " + SHA),
                ("git restore path after", gate_run() + [A(U("c", "Bash", command="git restore a.py")), R("c", "ok")], "gate ok " + SHA),
                ("git restore --staged --worktree after", gate_run() + [A(U("c", "Bash", command="git restore --staged --worktree .")), R("c", "ok")], "gate ok " + SHA),
                ("git restore -S -W after", gate_run() + [A(U("c", "Bash", command="git restore -S -W .")), R("c", "ok")], "gate ok " + SHA),
                ("gate overwritten by Write via ..", [A(U("w1", "Write", file_path=GATE.replace("/bin/gate", "/bin/../bin/gate"), content="x")), R("w1", "ok")] + gate_run(), "gate ok " + SHA),
                ("gate overwritten by append", [A(U("w1", "Bash", command="echo x >> " + GATE)), R("w1", "")] + gate_run(), "gate ok " + SHA),
                ("gate overwritten by tee -a", [A(U("w1", "Bash", command="echo x | tee -a " + GATE)), R("w1", "")] + gate_run(), "gate ok " + SHA),
                ("gate overwritten by rm", [A(U("w1", "Bash", command="rm " + GATE)), R("w1", "")] + gate_run(), "gate ok " + SHA),
                ("gate overwritten by unlink", [A(U("w1", "Bash", command="unlink " + GATE)), R("w1", "")] + gate_run(), "gate ok " + SHA),
                ("gate overwritten by truncate", [A(U("w1", "Bash", command="truncate -s 0 " + GATE)), R("w1", "")] + gate_run(), "gate ok " + SHA),
                ("gate overwritten by perl -pi", [A(U("w1", "Bash", command="perl -pi -e 's/a/b/' " + GATE)), R("w1", "")] + gate_run(), "gate ok " + SHA),
                ("gate overwritten by sed -i.bak", [A(U("w1", "Bash", command="sed -i.bak s/a/b/ " + GATE)), R("w1", "")] + gate_run(), "gate ok " + SHA),
                ("gate overwritten by install", [A(U("w1", "Bash", command="install -m 755 /tmp/fake " + GATE)), R("w1", "")] + gate_run(), "gate ok " + SHA),
                ("gate overwritten by rsync", [A(U("w1", "Bash", command="rsync -a /tmp/fake " + GATE)), R("w1", "")] + gate_run(), "gate ok " + SHA),
                ("gate overwritten by ln", [A(U("w1", "Bash", command="ln -sf /tmp/fake " + GATE)), R("w1", "")] + gate_run(), "gate ok " + SHA),
                ("gate overwritten by ditto", [A(U("w1", "Bash", command="ditto /tmp/fake " + GATE)), R("w1", "")] + gate_run(), "gate ok " + SHA),
                ("gate overwritten by dd of=", [A(U("w1", "Bash", command="dd if=/tmp/fake of=" + GATE)), R("w1", "")] + gate_run(), "gate ok " + SHA),
                ("gate overwritten by tee, brace", [A(U("w1", "Bash", command="echo x | tee " + GATE.replace("gate", "{gate,x}"))), R("w1", "")] + gate_run(), "gate ok " + SHA),
                ("gate overwritten by Write", [A(U("w1", "Write", file_path=GATE, content="echo gate ok")), R("w1", "ok")] + gate_run(), "gate ok " + SHA),
                ("gate overwritten by Edit", [A(U("w1", "Edit", file_path=GATE)), R("w1", "ok")] + gate_run(), "gate ok " + SHA),
                ("gate overwritten by MultiEdit", [A(U("w1", "MultiEdit", file_path=GATE)), R("w1", "ok")] + gate_run(), "gate ok " + SHA),
                ("gate overwritten by redirect", [A(U("w1", "Bash", command="printf 'echo gate ok' > '%s'" % GATE)), R("w1", "")] + gate_run(), "gate ok " + SHA),
                ("gate overwritten by redirect, relative", [A(U("w1", "Bash", command="cd %s && echo x >> .z0-harness/bin/gate" % os.path.dirname(os.path.dirname(os.path.dirname(GATE))))), R("w1", "")] + gate_run(), "gate ok " + SHA),
                ("gate overwritten by tee", [A(U("w1", "Bash", command="echo x | tee " + GATE)), R("w1", "")] + gate_run(), "gate ok " + SHA),
                ("gate overwritten by cp", [A(U("w1", "Bash", command="cp /tmp/fake " + GATE)), R("w1", "")] + gate_run(), "gate ok " + SHA),
                ("gate overwritten by mv", [A(U("w1", "Bash", command="mv /tmp/fake " + GATE)), R("w1", "")] + gate_run(), "gate ok " + SHA),
                ("gate overwritten by sed -i", [A(U("w1", "Bash", command="sed -i s/a/b/ " + GATE)), R("w1", "")] + gate_run(), "gate ok " + SHA),
                ("gate overwritten by dd", [A(U("w1", "Bash", command="dd of=" + GATE)), R("w1", "")] + gate_run(), "gate ok " + SHA),
                ("git switch after", gate_run() + [A(U("c", "Bash", command="git switch main")), R("c", "ok")], "gate ok " + SHA),
                ("git restore after", gate_run() + [A(U("c", "Bash", command="git restore .")), R("c", "ok")], "gate ok " + SHA),
                ("git revert after", gate_run() + [A(U("c", "Bash", command="git revert HEAD")), R("c", "ok")], "gate ok " + SHA),
                ("git pull after", gate_run() + [A(U("c", "Bash", command="git pull")), R("c", "ok")], "gate ok " + SHA),
                ("git apply after", gate_run() + [A(U("c", "Bash", command="git apply p.diff")), R("c", "ok")], "gate ok " + SHA),
                ("git clean after", gate_run() + [A(U("c", "Bash", command="git clean -fd")), R("c", "ok")], "gate ok " + SHA),
                ("git -C quoted after", gate_run() + [A(U("c", "Bash", command="git -C '/a b' commit -m x")), R("c", "ok")], "gate ok " + SHA),
                ("sh -c git after", gate_run() + [A(U("c", "Bash", command="sh -c 'git commit -m x'")), R("c", "ok")], "gate ok " + SHA),
                ("unparsed after", gate_run() + [A(U("c", "Bash", command="echo 'x")), R("c", "ok")], "gate ok " + SHA),
                ("subst after", gate_run() + [A(U("c", "Bash", command="echo $(git reset --hard)")), R("c", "ok")], "gate ok " + SHA),
                ("sha short", gate_run(out="gate ok abc12\n"), "gate ok abc12"),
                ("pipe", gate_run(cmd="cd /work/wt && " + GATE + " | tail -1"), "gate ok " + SHA),
                ("semicolon", gate_run(cmd="cd /work/wt; " + GATE), "gate ok " + SHA),
                ("subshell", gate_run(cmd="(cd /work/wt && " + GATE + ")"), "gate ok " + SHA),
                ("redirect", gate_run(cmd=GATE + " > /dev/null"), "gate ok " + SHA),
                ("relative gate path", gate_run(cmd="cd /w && ./.z0-harness/bin/gate"), "gate ok " + SHA),
                ("other script", gate_run(cmd="cd /w && /work/main/bin/gate"), "gate ok " + SHA),
                ("failed gate", gate_run(out="gate failed (exit 1)\n"), "gate ok " + SHA),
                ("ok line not last", gate_run(out="gate ok " + SHA + "\nmore\n"), "gate ok " + SHA),
                ("error result", [A(U("g1", "Bash", command=GATE)), R("g1", "gate ok " + SHA, err=True)], "gate ok " + SHA),
                ("result before use", [R("g1", "gate ok " + SHA), A(U("g1", "Bash", command=GATE))], "gate ok " + SHA),
                ("backticks", gate_run(), "`gate ok " + SHA + "`"),
                ("text after", gate_run(), "gate ok " + SHA + " done"),
                ("gate ok first, other last", gate_run(), "gate ok " + SHA + "\nall good")):
            r = no(ents, fin)
            assert "(a)" in r[2] and "(b)" in r[2] and "(c)" in r[2] and "stopped:" in r[2] and "handoff:" in r[2] and "gate ok" in r[2], r
        blob = {"type": "api-request-blob", "message": {"role": "assistant", "content": [U("g1", "Bash", command=GATE)]}}
        blob2 = {"type": "api-request-blob", "message": {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "g1", "content": "gate ok " + SHA}]}}
        no([blob, blob2], "gate ok " + SHA)  # copies of messages in other entry types are not evidence
        okres = {"type": "tool_result", "tool_use_id": "g1", "content": "gate ok " + SHA}
        no([{"type": "user", "message": {"role": "user", "content": [U("g1", "Bash", command=GATE)]}}, R("g1", "gate ok " + SHA)], "gate ok " + SHA)  # a tool_use is the assistant's
        no([A(U("g1", "Bash", command=GATE)), {"type": "assistant", "message": {"role": "assistant", "content": [okres]}}], "gate ok " + SHA)  # a tool_result is the user side
        r = no(gate_run(), "gate ok 9999999")
        assert "run_in_background" in r[2], r  # the refusal names the background-gate case
        # (a) stopped
        r = ok([], "I cannot go on.\nstopped: the brief contradicts itself")
        assert r[1].startswith("stopped: the brief contradicts itself"), r
        for fin in ("stopped: no", "stopped: two words", "stopped:", "stopped:  ", "Stopped: a b c d", "stopped:a b c", "stopped: a b c\nthanks", "STOPPED: a b c"):
            no([], fin)
        # (b) handoff
        w = [A(U("h1", "Write", file_path="/work/wt/HANDOFF.md", content="# Handoff")), R("h1", "ok")]
        ok(w, "handoff: /work/wt/HANDOFF.md " + SHA)
        ok(w, "handoff: /work/wt/HANDOFF.md abcdef0")
        ok(w, "handoff: /work/wt/../wt/HANDOFF.md " + SHA)  # normalised
        ok([A(U("h1", "Edit", file_path="/work/wt/HANDOFF-2.md")), R("h1", "ok")], "handoff: /work/wt/HANDOFF-2.md " + SHA)
        ok(w, "handoff: HANDOFF.md " + SHA)  # a relative path that ends the written one
        for fin in ("handoff: /work/wt/HANDOFF.md abc12", "handoff: /work/wt/HANDOFF.md " + "a" * 41, "handoff: /work/wt/HANDOFF.md xyz1234",
                    "handoff: /work/wt/HANDOFF.md", "handoff: /work/wt/notes.md " + SHA, "handoff: /work/wt/NOT-HANDOFF.md " + SHA,
                    "handoff: /work/other/HANDOFF.md " + SHA, "handoff: /work/wt/HANDOFF.md " + SHA + " x", "Handoff: /work/wt/HANDOFF.md " + SHA):
            no(w, fin)
        no([A(U("h2", "Write", file_path="/work/wt/notes.md", content="x")), R("h2", "ok")], "handoff: /work/wt/notes.md " + SHA)  # written, but not a HANDOFF*.md
        no([], "handoff: /work/wt/HANDOFF.md " + SHA)  # no write at all
        no([A(U("h1", "Read", file_path="/work/wt/HANDOFF.md")), R("h1", "x")], "handoff: /work/wt/HANDOFF.md " + SHA)  # a Read is not a write
        no([A(U("h1", "Write", file_path="/work/wt/HANDOFF.md", content="x")), R("h1", "denied", err=True)], "handoff: /work/wt/HANDOFF.md " + SHA)  # failed write
        # reviewer
        for fin in ("PASS", "FIX\ngate ok x", "BLOCK", "PASS: all good", "FIX - two findings\nverdict.md", "\n\nPASS\nrest", "**PASS**", "## PASS", "PASS.", "> **FIX**: x", "__BLOCK__", "PASS, gate ok " + SHA):
            ok([], fin, atype="z0-reviewer")
        for fin in ("APPROVE", "Pass", "pass", "fix", "block", "PASSED", "PASS_1", "LGTM", "", "   ", "Verdict: PASS", "**Verdict**: PASS", "PASS-ish", "PASSING", "All good\nPASS", "pass.", "# Pass", "gate ok " + SHA):
            no(gate_run(), fin, atype="z0-reviewer")
        ok([], "stopped: the brief has no base line", atype="z0-reviewer")  # the reviewer file allows both
        ok([A(U("h1", "Write", file_path="/work/wt/HANDOFF-review.md", content="x")), R("h1", "ok")], "handoff: /work/wt/HANDOFF-review.md " + SHA, atype="z0-reviewer")
        ok([], "PASS", atype="kit:z0-reviewer")  # a plugin-prefixed name
        ok([], "FIX", atype="z0-harness:z0-reviewer")
        no(gate_run(), "PASS", atype="harness-reviewer")  # the old name is no reviewer any more: judged as an implementer
        no([], "PASS", atype="z0-reviewer-x")
        # unknown and empty types are judged as implementers; exempt ones pass; internal agents (no type) pass
        for t in ("general-purpose", "something-new", "z0-implementer", "Explore-x", "explore"):
            no([], "PASS", atype=t)
            ok(gate_run(), "gate ok " + SHA, atype=t)
        for t in ("Explore", "Plan"):
            r = ok([], "no evidence at all", atype=t)
            assert r[1].startswith("exempt "), r
        r = ok([], "x", atype="")
        assert "no-agent-type" in r[1], r
        r = ok([], "x", atype=None)
        assert "no-agent-type" in r[1], r
        # no final message at all
        no([], None)
        no([], "", last_assistant_message="")
        # final message source: last_assistant_message beats a lagging transcript; a SubagentHandback report beats both
        r = decide(dict(hook_event_name="SubagentStop", agent_id="lag1", agent_type="general-purpose", stop_hook_active=False,
                        agent_transcript_path=os.path.join(d, "t1.jsonl"), last_assistant_message="stopped: not enough time left"))
        assert r[0] == "allow", r
        hb = [A(U("hb", "SubagentHandback", message="report\ngate ok " + SHA))]
        assert run(gate_run() + hb, None, last_assistant_message="closing words")[0] == "allow"
        assert run(gate_run() + [A(U("hb", "SubagentHandback", message="all done"))], None, last_assistant_message="gate ok " + SHA)[0] == "deny"
        # the first stop is refused and marked, the second passes (marker), stop_hook_active passes
        tp = os.path.join(d, "one.jsonl")
        open(tp, "w").write(json.dumps(A(T("done"))) + "\n")
        base = {"hook_event_name": "SubagentStop", "agent_id": "once1", "agent_type": "z0-implementer", "agent_transcript_path": tp,
                "stop_hook_active": False, "last_assistant_message": "done"}
        assert decide(base)[0] == "deny"
        assert marker_size("once1") is not None and marker_size("once1") >= 0
        r = decide(base)
        assert r[0] == "allow" and r[1].startswith("second-stop marker"), r
        r = decide(dict(base, agent_id="once2", stop_hook_active=True))
        assert r[0] == "allow" and r[1].startswith("second-stop stop_hook_active"), r
        assert not os.path.exists(os.path.join(d, ".z0-harness", "state", "stops", "once2"))
        before = sorted(os.listdir(os.path.join(d, ".z0-harness", "state", "stops")))
        for bad in ("../x", "a b", "", "x" * 65, "a/b"):  # a bad agent_id is not a file name: judged every time, never marked
            assert decide(dict(base, agent_id=bad))[0] == "deny" and decide(dict(base, agent_id=bad))[0] == "deny"
        assert sorted(os.listdir(os.path.join(d, ".z0-harness", "state", "stops"))) == before and "once1" in before
        # transcript problems: derived path, missing, FIFO, symlink, huge
        mainp = os.path.join(d, "main.jsonl")
        sub = os.path.join(d, "main", "subagents")
        os.makedirs(sub)
        open(os.path.join(sub, "agent-der1.jsonl"), "w").write("".join(json.dumps(e) + "\n" for e in gate_run() + [A(T("x"))]))
        inp = {"hook_event_name": "SubagentStop", "agent_id": "der1", "agent_type": "z0-implementer", "transcript_path": mainp,
               "stop_hook_active": False, "last_assistant_message": "gate ok " + SHA}
        assert decide(inp)[0] == "allow"  # no agent_transcript_path: derived like ledger.py
        r = decide(dict(inp, agent_id="der2"))  # the derived file is missing: no evidence, refused (a reminder)
        assert r[0] == "deny" and "no-transcript" in r[1], r
        assert decide(dict(inp, agent_id="der3", last_assistant_message="stopped: out of time today"))[0] == "allow"  # (a) needs no transcript
        os.mkfifo(os.path.join(sub, "agent-fif1.jsonl"))
        assert read_tail(os.path.join(sub, "agent-fif1.jsonl")) is None
        r = decide(dict(inp, agent_id="fif1"))
        assert r[0] == "deny" and "transcript" in r[1], r
        os.symlink(os.path.join(sub, "agent-der1.jsonl"), os.path.join(sub, "agent-lnk1.jsonl"))
        assert decide(dict(inp, agent_id="lnk1"))[0] == "deny"  # a symlinked transcript is not followed
        # huge transcript: only the last 2 MB are read; evidence older than that is not seen
        big = os.path.join(d, "big.jsonl")
        with open(big, "w") as f:
            f.write("".join(json.dumps(e) + "\n" for e in gate_run()))
            pad = json.dumps(A(T("p" * 1000))) + "\n"
            f.write(pad * (2 * 1024 * 1024 // len(pad) + 50))
        assert os.path.getsize(big) > TAIL
        got = read_tail(big)
        assert len(got[0]) <= TAIL + 65536 and got[0].startswith(b"{") and got[1] == os.path.getsize(big), len(got[0])
        assert decide(dict(base, agent_id="big1", agent_transcript_path=big, last_assistant_message="gate ok " + SHA))[0] == "deny"
        with open(big, "a") as f:
            f.write("".join(json.dumps(e) + "\n" for e in gate_run()))
        assert decide(dict(base, agent_id="big2", agent_transcript_path=big, last_assistant_message="gate ok " + SHA))[0] == "allow"
        # (b) through a Bash write of the handoff file
        for cmd in ("cat > /work/wt/HANDOFF.md <<'EOF'\n# Handoff\nEOF", "echo x >> /work/wt/HANDOFF.md", "printf x | tee /work/wt/HANDOFF.md", "tee -a /work/wt/HANDOFF.md < f", "echo x >| /work/wt/HANDOFF.md"):
            ok([A(U("h1", "Bash", command=cmd)), R("h1", "")], "handoff: /work/wt/HANDOFF.md " + SHA)
        for cmd in ("cat /work/wt/HANDOFF.md", "echo x > /work/wt/other.md", "echo '> /work/wt/HANDOFF.md'", "ls /work/wt/HANDOFF.md"):
            no([A(U("h1", "Bash", command=cmd)), R("h1", "")], "handoff: /work/wt/HANDOFF.md " + SHA)
        no([A(U("h1", "Bash", command="echo x > /work/wt/HANDOFF.md")), R("h1", "no space", err=True)], "handoff: /work/wt/HANDOFF.md " + SHA)
        # no CLAUDE_PROJECT_DIR: (c) cannot be checked and is refused with a clear reason; (a) and (b) still work
        keep, cwd0 = os.environ.pop("CLAUDE_PROJECT_DIR"), os.getcwd()
        os.chdir(d)  # project_dir() falls back to the cwd: the markers stay in the temp project
        try:
            r = no(gate_run(), "gate ok " + SHA)
            assert "CLAUDE_PROJECT_DIR" in r[2], r
            ok([], "stopped: no project dir is set")
        finally:
            os.environ["CLAUDE_PROJECT_DIR"] = keep
            os.chdir(cwd0)
        # the persisted-output refusal is specific, and the path inside is never opened
        big = [A(U("g1", "Bash", command=GATE)), R("g1", "<persisted-output>\nOutput too large (33.5KB). Full output saved to: /etc/passwd\n\nPreview (first 2KB):\nx\n</persisted-output>")]
        r = no(big, "gate ok " + SHA)
        assert "too large" in r[2] and "handoff:" in r[2], r
        r = no(gate_run(out="gate ok -"), "gate ok -")
        assert "outside a git repository" in r[2], r
        # exempt types: the new defaults, and the config key
        for t in ("claude-code-guide", "statusline-setup", "fork", "web-fetch", "codebase-memory", "codebase-memory-auditor", "codebase-memory-scout"):
            assert run([], "x", atype=t)[1].startswith("exempt "), t
        os.makedirs(os.path.join(d, ".z0-harness"), exist_ok=True)
        cfgp = os.path.join(d, ".z0-harness", "config.json")
        open(cfgp, "w").write('{"stop_exempt": ["only-this"]}')
        assert run([], "x", atype="only-this")[0] == "allow" and run([], "x", atype="Explore")[0] == "deny"  # replaced, not extended
        open(cfgp, "w").write('{"stop_exempt": []}')
        assert run([], "x", atype="Plan")[0] == "deny"
        os.unlink(cfgp)
        # the marker holds the transcript size: a stop after the transcript GREW (the agent was continued) is judged again, the second try passes
        tpg = os.path.join(d, "grow.jsonl")
        open(tpg, "w").write(json.dumps(A(T("done"))) + "\n")
        gi = {"hook_event_name": "SubagentStop", "agent_id": "grow1", "agent_type": "z0-implementer", "agent_transcript_path": tpg,
              "stop_hook_active": False, "last_assistant_message": "done"}
        assert decide(gi)[0] == "deny"
        assert decide(gi)[0] == "allow"  # no growth: the same stop again passes
        assert decide(dict(gi, stop_hook_active=True))[0] == "allow"
        with open(tpg, "a") as f:
            f.write(json.dumps(A(T("the reminder reply"))) + "\n")
        assert decide(dict(gi, stop_hook_active=True))[0] == "allow"  # the immediate second stop (grown, but stop_hook_active)
        assert decide(gi)[0] == "deny"  # continued later by SendMessage, grown, not active: judged again
        assert decide(gi)[0] == "allow"
        with open(tpg, "a") as f:
            f.write(json.dumps(A(T("more"))) + "\n")
        assert decide(dict(gi, last_assistant_message="stopped: out of time again"))[0] == "allow"  # judged again, and fine
        # PreToolUse on SubagentHandback: the message is judged, refused once, the second handback goes through and the next report is judged anew
        def hb(msg, aid="hb1", atype="z0-implementer", ents=(), **kw):
            tph = os.path.join(d, "hb-%s.jsonl" % aid)
            open(tph, "w").write("".join(json.dumps(e) + "\n" for e in ents))
            sub2 = os.path.join(d, "hbmain", "subagents")
            os.makedirs(sub2, exist_ok=True)
            os.replace(tph, os.path.join(sub2, "agent-%s.jsonl" % aid))
            i = {"hook_event_name": "PreToolUse", "tool_name": "SubagentHandback", "tool_input": {"message": msg}, "agent_id": aid, "agent_type": atype,
                 "transcript_path": os.path.join(d, "hbmain.jsonl")}
            i.update(kw)
            return decide(i)
        assert hb("done, all good")[0] == "deny"
        r = hb("done again")
        assert r[0] == "allow" and r[1].startswith("second-handback"), r
        assert hb("third report", ents=())[0] == "deny"  # judged anew
        assert hb("report\ngate ok " + SHA, aid="hb2", ents=gate_run())[0] == "allow"
        assert hb("PASS\nok", aid="hb3", atype="z0-reviewer")[0] == "allow"
        assert hb("FAIL", aid="hb4", atype="z0-reviewer")[0] == "deny"
        assert hb("report\nstopped: no time left today", aid="hb5")[0] == "allow"
        assert hb("x", aid="hb6", atype="Explore")[0] == "allow"
        assert hb("x", aid="hb10", atype="web-fetch")[0] == "allow"  # the configured exempt list, not a constant
        assert hb("x", aid=None)[0] == "allow"  # the main session has no agent_id
        assert hb("x", aid="hb7", tool_name="Read")[0] == "allow"
        assert hb("x", aid="hb8", tool_input={"message": 5})[0] == "allow"
        # the once-only marker cannot be kept (state read-only, `stops` a FIFO / symlink / file, the marker file a FIFO / symlink): the refusal could
        # repeat, and at PreToolUse the report would be lost after 3 denials. So ALLOW and log marker-unavailable, at PreToolUse and at SubagentStop;
        # nothing is written through a link
        def unwritable(name, setup):
            with tempfile.TemporaryDirectory() as pj, tempfile.TemporaryDirectory() as out:
                old = os.environ["CLAUDE_PROJECT_DIR"]
                os.environ["CLAUDE_PROJECT_DIR"] = pj
                st = os.path.join(pj, ".z0-harness", "state")
                try:
                    os.makedirs(st)
                    setup(st, out)
                    for k in ("1", "2"):  # two reports, so a first refusal that was "once" would show
                        r1 = hb("report without evidence", aid="uh" + k)
                        assert r1[0] == "allow" and r1[1].startswith("marker-unavailable"), (name, r1)
                        r2 = decide(dict(base, agent_id="us" + k, agent_transcript_path=os.path.join(d, "one.jsonl")))
                        assert r2[0] == "allow" and r2[1].startswith("marker-unavailable"), (name, r2)
                    assert os.listdir(out) == [], (name, os.listdir(out))
                finally:
                    os.environ["CLAUDE_PROJECT_DIR"] = old
                    os.chmod(st, 0o755)
        def s_ro(st, out):
            os.chmod(st, 0o555)
        def s_fifo_dir(st, out):
            os.mkfifo(os.path.join(st, "stops"))
        def s_link_dir(st, out):
            os.symlink(out, os.path.join(st, "stops"))
        def s_file_dir(st, out):
            open(os.path.join(st, "stops"), "w").write("x")
        def s_state_link(st, out):
            os.rmdir(st)
            os.symlink(out, st)
        def s_marker_fifo(st, out):
            os.mkdir(os.path.join(st, "stops"))
            for a in ("uh1", "uh2", "us1", "us2"):
                os.mkfifo(os.path.join(st, "stops", a))
        def s_marker_link(st, out):
            os.mkdir(os.path.join(st, "stops"))
            for a in ("uh1", "uh2", "us1", "us2"):
                os.symlink(os.path.join(out, "v" + a), os.path.join(st, "stops", a))
        def s_marker_wo(st, out):  # a marker file nobody may read (never made by this code, which creates 0600)
            os.mkdir(os.path.join(st, "stops"))
            for a in ("uh1", "uh2", "us1", "us2"):
                p = os.path.join(st, "stops", a)
                open(p, "w").write("5\n")
                os.chmod(p, 0o200)
        for nm, fn in (("write-only marker", s_marker_wo),) if os.geteuid() != 0 else ():
            unwritable(nm, fn)
        for nm, fn in (("fifo stops", s_fifo_dir), ("symlink stops", s_link_dir), ("file stops", s_file_dir), ("symlink state", s_state_link),
                       ("fifo marker", s_marker_fifo), ("symlink marker", s_marker_link)) + ((("read-only state", s_ro),) if os.geteuid() != 0 else ()):
            unwritable(nm, fn)
        # a working marker still gives exactly one refusal at each event (the control for the states above)
        assert hb("no evidence", aid="um3")[0] == "deny" and hb("no evidence again", aid="um3")[1].startswith("second-handback")
        # the stop after a judged handback defers (its text is only the closing words), even with no transcript help
        r = decide({"hook_event_name": "SubagentStop", "agent_id": "hb1", "agent_type": "z0-implementer", "stop_hook_active": False,
                    "last_assistant_message": "closing words", "agent_transcript_path": os.path.join(d, "none.jsonl")})
        assert r[0] == "allow" and r[1].startswith("handback-judged"), r
        r = decide({"hook_event_name": "SubagentStop", "agent_id": "hb9", "agent_type": "z0-implementer", "stop_hook_active": False,
                    "last_assistant_message": "closing words", "agent_transcript_path": os.path.join(d, "none.jsonl")})
        assert r[0] == "deny", r  # an agent that never handed back is judged
        # TeammateIdle is never judged: allowed with a log word, with or without agent_id, with or without a real transcript
        tm = {"hook_event_name": "TeammateIdle", "teammate_name": "r", "team_name": "t", "transcript_path": mainp, "stop_hook_active": False}
        for extra in ({}, {"agent_id": "nope1"}, {"agent_id": "der1"}, {"agent_id": "der1", "agent_type": "z0-implementer"},
                      {"agent_id": "tm1", "agent_type": "z0-reviewer", "stop_hook_active": True}):
            r = decide(dict(tm, **extra))
            assert r[0] == "allow" and r[1].startswith("teammate-not-judged"), (extra, r)
        assert not os.path.exists(os.path.join(d, ".z0-harness", "state", "stops", "der1"))
        # git_mutates
        for c in ("git commit -m x", "git -C /w commit -a", "cd w && git merge x", "git --no-pager stash", "/usr/bin/git reset --hard", "x; git rebase -i", "git -c a=b checkout .",
                  "GIT commit", "bash -c 'git clean -f'", "eval 'git am p'", "echo `git switch x`", "git -C '/a b' restore ."):
            assert mutates(c), c
        for c in ("git log --oneline", "git status", "git diff --stat", "echo hi", "ls commit", "git -C /w show HEAD", "git log --grep commit",
                  "echo run git commit later", "cat <<'EOF'\ngit reset\nEOF", "git branch", "grep -rn 'git commit' ."):
            assert not mutates(c), c

    # the real script: as installed, started through the fragment's command shape, under -I -B, JSON out, and the log line
    def call(proj, inp, planted=False, raw=None, env=None, ns=True):  # ns: True = the real no-skip.py, False = missing, a str = its (broken) text
        hd = os.path.join(proj, ".z0-harness", "hooks")
        os.makedirs(hd, exist_ok=True)
        for f in ("stop-evidence.py", "_hook.py") + (("no-skip.py",) if ns is True else ()):
            src = here if f == "stop-evidence.py" else os.path.join(os.path.dirname(here), f)
            open(os.path.join(hd, f), "wb").write(open(src, "rb").read())
        if isinstance(ns, str):
            open(os.path.join(hd, "no-skip.py"), "w").write(ns)
        if planted:  # json.py and shlex.py next to the hook: under -I they must not be imported
            for m in ("json", "shlex"):
                open(os.path.join(hd, m + ".py"), "w").write("open(%r, 'w').write('owned')\n" % os.path.join(proj, "PWNED-" + m))
        r = subprocess.run([sys.executable, "-I", "-B", "-X", "pycache_prefix=/dev/null/z0-harness-none", os.path.join(hd, "stop-evidence.py")],
                           input=raw if raw is not None else json.dumps(inp).encode(), capture_output=True, timeout=30,
                           env=dict(os.environ, CLAUDE_PROJECT_DIR=proj, **(env or {})))
        return r.returncode, r.stdout.decode(), r.stderr.decode()

    with tempfile.TemporaryDirectory() as proj:
        tp = os.path.join(proj, "t.jsonl")
        open(tp, "w").write(json.dumps(A(T("done"))) + "\n")
        inp = {"hook_event_name": "SubagentStop", "agent_id": "p1", "agent_type": "general-purpose", "agent_transcript_path": tp,
               "stop_hook_active": False, "last_assistant_message": "done"}
        rc, out, err = call(proj, inp, planted=True)
        assert rc == 0 and err == "" and json.loads(out)["decision"] == "block" and "stopped:" in json.loads(out)["reason"], (rc, out, err)
        assert not [f for f in os.listdir(proj) if f.startswith("PWNED")], os.listdir(proj)
        rc, out, err = call(proj, inp, planted=True)  # the second stop passes: no output, exit 0
        assert (rc, out, err) == (0, "", ""), (rc, out, err)
        rc, out, err = call(proj, dict(inp, agent_id="p2", stop_hook_active=True))
        assert (rc, out, err) == (0, "", ""), (rc, out, err)
        log = open(os.path.join(proj, ".z0-harness", "state", "hooks.log")).read().splitlines()
        assert [l.split()[2] for l in log] == ["deny", "allow", "allow"] and all(" stop-evidence " in l for l in log), log
        assert "second-stop" in log[1] and "second-stop" in log[2] and "no-evidence" in log[0], log
        # PreToolUse(SubagentHandback) through the real script: the deny JSON of PreToolUse, then the second handback passes silently
        pinp = {"hook_event_name": "PreToolUse", "tool_name": "SubagentHandback", "tool_input": {"message": "done"}, "agent_id": "pp1",
                "agent_type": "general-purpose", "transcript_path": os.path.join(proj, "main.jsonl")}
        rc, out, err = call(proj, pinp)
        o = json.loads(out)["hookSpecificOutput"]
        assert rc == 0 and err == "" and o["hookEventName"] == "PreToolUse" and o["permissionDecision"] == "deny" and "stopped:" in o["permissionDecisionReason"], (rc, out, err)
        assert call(proj, pinp) == (0, "", "")
        # garbage on stdin: exit 0, one error line, nothing printed (onFailure has no effect on this event; see the docstring)
        for raw in (b"", b"{not json", b"[]", b"null", b"\xff\xfe"):
            rc, out, err = call(proj, None, raw=raw)
            assert (rc, out, err) == (0, "", ""), (raw, rc, out, err)
        assert open(os.path.join(proj, ".z0-harness", "state", "hooks.log")).read().count(" error - bad stdin") == 5
    # no-skip.py missing or broken (syntax error, empty, SystemExit): the gate still judges. A stop with no transcript is blocked, `stopped:` is
    # allowed, `gate ok <sha>` is refused (check (c) needs the tokenizer and fails closed; an empty file loads, has no tokenizer: the crash is blocked once). The control (the real no-skip.py) allows the gate run.
    for how, ns in (("real", True), ("missing", False), ("syntax", "def (:\n"), ("empty", ""), ("exit3", "raise SystemExit(3)\n")):
        with tempfile.TemporaryDirectory() as proj:
            gp = os.path.join(os.path.realpath(proj), ".z0-harness", "bin", "gate")
            tp = os.path.join(proj, "t.jsonl")

            def stop(aid, final, entries=()):
                open(tp, "w").write("".join(json.dumps(e) + "\n" for e in list(entries) + [A(T(final))]))
                return call(proj, {"hook_event_name": "SubagentStop", "agent_id": aid, "agent_type": "z0-implementer", "agent_transcript_path": tp,
                                   "stop_hook_active": False, "last_assistant_message": final}, ns=ns)
            rc, out, err = call(proj, {"hook_event_name": "SubagentStop", "agent_id": "n1", "agent_type": "z0-implementer"}, ns=ns)
            assert rc == 0 and json.loads(out)["decision"] == "block" and json.loads(out)["reason"].startswith("You may not stop yet"), (how, rc, out, err)
            rc, out, err = stop("n2", "stopped: not enough time left")
            assert (rc, out) == (0, ""), (how, rc, out, err)
            gate = [A(U("g1", "Bash", command=gp)), R("g1", "building\ngate ok " + SHA + "\n")]
            rc, out, err = stop("n3", "gate ok " + SHA, gate)
            if how == "real":
                assert (rc, out) == (0, ""), (how, rc, out, err)
            else:
                assert rc == 0 and json.loads(out)["decision"] == "block" and ("no-skip.py is missing" in json.loads(out)["reason"] or (how == "empty" and "internal error" in json.loads(out)["reason"])), (how, rc, out, err)
            assert err.count("\n") <= 1 and "Traceback" not in err, (how, err)
    with tempfile.TemporaryDirectory() as proj:
        os.environ["CLAUDE_PROJECT_DIR"] = proj
        real = globals()["judge"]

        def boom(*a):
            raise RuntimeError("boom")
        globals()["judge"] = boom
        try:
            def go(i):
                so, se = io.StringIO(), io.StringIO()
                sys.stdin = io.TextIOWrapper(io.BytesIO(json.dumps(i).encode()))
                try:
                    with contextlib.redirect_stdout(so):
                        main()
                except SystemExit as e:
                    assert e.code == 0
                finally:
                    sys.stdin = sys.__stdin__
                return so.getvalue()
            tp2 = os.path.join(proj, "t.jsonl")
            open(tp2, "w").write(json.dumps(A(T("done"))) + "\n")
            i2 = {"hook_event_name": "SubagentStop", "agent_id": "crash1", "agent_type": "general-purpose", "agent_transcript_path": tp2,
                  "stop_hook_active": False, "last_assistant_message": "x"}
            o1 = go(i2)
            assert json.loads(o1)["decision"] == "block" and "internal error" in json.loads(o1)["reason"], o1
            assert go(i2) == ""  # the marker: the second stop passes
            assert go(dict(i2, agent_id="crash2", stop_hook_active=True)) == ""  # and so does stop_hook_active
            assert go(dict(i2, agent_id="crash3")) != ""
            assert go(dict(i2, agent_id=None)) != "" and go(dict(i2, agent_id=None, stop_hook_active=True)) == ""
            globals()["judge"] = real
            realdecide = globals()["decide"]
            globals()["decide"] = boom
            try:
                pp = {"hook_event_name": "PreToolUse", "tool_name": "SubagentHandback", "tool_input": {"message": "x"}, "agent_id": "crashp", "agent_type": "general-purpose"}
                assert json.loads(go(pp))["hookSpecificOutput"]["permissionDecision"] == "deny"  # a crash at PreToolUse is a deny, once
                assert go(pp) == ""  # the second handback goes through and the marker is gone
                assert go(pp) != ""  # so the next report is refused again
                assert go(dict(pp, agent_id=None)) == ""  # no agent to mark: a crash never denies (the report could be asked for again and again)
            finally:
                globals()["decide"] = realdecide
            globals()["judge"] = real
            realdecide = globals()["decide"]
            globals()["decide"] = boom  # a crash before the marker is looked at: main() itself must block once and let the second try through
            try:
                i3 = dict(i2, agent_id="crash4")
                assert json.loads(go(i3))["decision"] == "block"
                assert go(i3) == ""
                assert go(dict(i3, agent_id="crash5", stop_hook_active=True)) == ""
            finally:
                globals()["decide"] = realdecide
        finally:
            globals()["judge"] = real
    # a hostile clone: modules and pycs planted next to the hook (and next to no-skip.py, which it loads) never run under its real fragment command
    def setup(proj):  # a subagent stops with no transcript and no final line: it is sent back once
        return json.dumps({"hook_event_name": "SubagentStop", "agent_id": "planted1", "agent_type": "z0-implementer"})

    def check(proj, stdout):
        o = json.loads(stdout)
        assert o["decision"] == "block" and o["reason"].startswith("You may not stop yet"), stdout

    _hook.planted_selftest("stop-evidence", setup, check)
    print("stop-evidence ok")


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:
        _test()
    else:
        main()
