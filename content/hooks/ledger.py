# Fail-open hooks catch every error on purpose and the code is tested by its own --test: style rules are off for this file.
# ruff: noqa
# ruff: noqa: PGH004, RUF105
# fmt: off
"""ledger: SubagentStop / TeammateIdle hook. Appends ONE row per finished agent to <project>/_z0-docs/ledger.tsv:
date story role agent model input cache_read write_5m write_1h output calls units note   (tab separated).

Always exits 0 and prints nothing; every skip or failure is one line in .z0-harness/state/hooks.log. A blocked stop fires the hook twice
for one agent: both rows are written, `ledger-report` counts the last. Input fields used (Claude Code hooks reference, 2026-11-30,
https://code.claude.com/docs/en/hooks): SubagentStop gives agent_id, agent_type, agent_transcript_path, cwd, transcript_path (the MAIN
session's); TeammateIdle gives teammate_name and team_name and, since Claude Code v2.1.290, an agent_id that "may be absent": with it the
transcript is derived (<transcript_path minus .jsonl>/subagents/agent-<id>.jsonl) and a row is written on every idle (the last row per agent
wins in the report); without it the hook logs a skip. An empty or missing agent_type on SubagentStop (Claude Code's internal agents) is logged as a skip; on TeammateIdle (which documents none)
the role is `teammate`.
units = input + f*cache_read + 1.25*write_5m + 2*write_1h + k*output, with f (cache_read_factor) and k (output_ratio_k) of the model's row in
../prices.tsv (the installed layout puts it at .z0-harness/prices.tsv next to hooks/), rounded half up to an integer. Without the file the
`*` defaults k=5, f=0.1 are used and the note column gets `prices-missing`. Python 3.12+.
`units` are an INDEX of cost, not dollars (base-input-token equivalents). Known simplification, not corrected: Haiku 5.5 bills a request whose
prompt (input + cache reads + cache writes) is over 100,000 tokens at 5x every price (pricing page, 2026-11-30); the ratios k, f, 1.25 and 2 stay
the same but the base price changes, and `units` ignore it. Measured on one machine (not elsewhere): 217 of 795 haiku-5-5 requests were over
100k and Haiku units came out about 60 % low. No other model has such a tier.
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
import json
import re
import stat
import tempfile
from datetime import datetime, timezone
from fractions import Fraction

usage = _load("usage")

HOOK = "ledger"
HEADER = "date\tstory\trole\tagent\tmodel\tinput\tcache_read\twrite_5m\twrite_1h\toutput\tcalls\tunits\tnote\n"
AGENT_ID = re.compile(r"[A-Za-z0-9_-]{1,64}")  # used with fullmatch: `$` would also accept a trailing newline
# a story id starts with a letter or digit (so never "." or ".."), at most 32 characters
STORY_PATH = re.compile(re.escape(DOCS) + r"/stories/([A-Za-z0-9][A-Za-z0-9._-]{0,31})/brief\.md")
STORY_LINE = re.compile(r"^# Story ([A-Za-z0-9][A-Za-z0-9._-]{0,31})(?![A-Za-z0-9._-])", re.M)
HEAD = 65536
DEFAULT_K, DEFAULT_F = Fraction(5), Fraction(1, 10)


def _read_head(path, n=HEAD, nofollow=True):
    """First n bytes of a regular file (never blocks; with nofollow a symlink as last component is refused), else None."""
    try:
        fd = os.open(path, os.O_RDONLY | (getattr(os, "O_NOFOLLOW", 0) if nofollow else 0) | getattr(os, "O_NONBLOCK", 0))
    except (OSError, TypeError, ValueError):
        return None
    try:
        return os.read(fd, n) if stat.S_ISREG(os.fstat(fd).st_mode) else None
    except OSError:
        return None
    finally:
        os.close(fd)


def price(model, prices_path):
    """(k, f, found) for a model: output/input price ratio and cache-read factor of the row of prices.tsv whose name is the LONGEST prefix (ending at a `-`) of the
    model (lower case, a leading `claude-` ignored: a dated id like opus-5-5-20260101 matches opus-5-5), else the `*` row, else k=5, f=0.1.
    When a name appears twice the FIRST row wins. found is False when the file cannot be read (the caller notes `prices-missing`)."""
    raw = _read_head(prices_path)
    rows = {}
    for ln in (raw or b"").decode("utf-8", "replace").splitlines()[1:]:
        c = ln.split("\t")
        try:
            k, f = Fraction(c[1].strip()), Fraction(c[2].strip())
        except (IndexError, ValueError, ZeroDivisionError):
            continue
        if 0 < k <= 1000 and 0 < f <= 10 and c[0].strip():
            rows.setdefault(c[0].strip().lower(), (k, f))
    m = (model or "").lower()
    m = m[7:] if m.startswith("claude-") else m
    names = [n for n in rows if n != "*" and (m == n or m.startswith(n + "-"))]  # at a `-` boundary: fable-5-20260101 is not fable-5-2
    k, f = rows[max(names, key=len)] if names else rows.get("*", (DEFAULT_K, DEFAULT_F))
    return k, f, raw is not None


def units(u, k, f):
    x = u["input"] + f * u["cache_read"] + Fraction(u["write_5m"] * 5, 4) + 2 * u["write_1h"] + k * u["output"]
    return int(x + Fraction(1, 2))  # half up (x >= 0)


def story_of(transcript, cwd, project):
    """Story id from the first user message of the transcript (first 64 KB): the `_z0-docs/stories/<id>/brief.md` it names, then the
    `# Story <id>` line of that brief (looked up under the agent's cwd, then the project). Else '-'."""
    raw = _read_head(transcript, nofollow=False)  # Claude Code's own path, not a repo's
    if not raw:
        return "-"
    text = None
    for ln in raw.split(b"\n")[:-1]:  # the last piece is cut by the 64 KB limit (or empty): never parsed
        try:
            e = json.loads(ln)
        except ValueError:
            continue
        m = e.get("message") if isinstance(e, dict) else None
        if isinstance(m, dict) and m.get("role") == "user":
            c = m.get("content")
            if isinstance(c, list):
                c = "\n".join(b.get("text", "") for b in c if isinstance(b, dict) and isinstance(b.get("text"), str))
            if isinstance(c, str):
                text = c
                break
    hit = STORY_PATH.search(text or "")
    if not hit:
        return "-"
    for base in (cwd, project):
        if isinstance(base, str) and base:
            stories = os.path.join(base, DOCS, "stories")
            try:  # a cloned repo may ship _z0-docs/ or _z0-docs/stories as a symlink out of the project: lstat, never follow
                if not all(stat.S_ISDIR(os.lstat(q).st_mode) for q in (os.path.join(base, DOCS), stories)):
                    continue
            except (OSError, ValueError):
                continue
            path = os.path.join(stories, hit.group(1), "brief.md")
            real, root = os.path.realpath(path), os.path.realpath(stories)
            if os.path.commonpath([real, root]) != root:  # a symlinked story folder must not lead out of _z0-docs/stories/
                continue
            b = _read_head(path)
            s = STORY_LINE.search((b or b"").decode("utf-8", "replace"))
            if s:
                return s.group(1)
    return "-"


def append_row(project, row):
    """Append one line to <project>/_z0-docs/ledger.tsv with a single write. Refuses a symlinked or non-directory `_z0-docs`, a symlinked or
    non-regular ledger.tsv (FIFO, device). The hook that CREATES the file (O_EXCL: exactly one of several parallel first hooks wins) writes the
    header and its row in one write; every other hook appends only its row. Measured (story 6 review): in 1 of 10 trials of 80 parallel hooks a row
    landed BEFORE the header, in the microseconds between the create and the winner's write. So the header is the first line only when one hook
    creates the file; readers must accept the header at any position (the report does) and must not assume line 1. Returns None or the reason."""
    d = os.path.join(project, DOCS)
    if not os.path.lexists(d):
        try:
            os.mkdir(d)
        except FileExistsError:
            pass
    if not stat.S_ISDIR(os.lstat(d).st_mode):  # lstat: a symlink is not a directory here
        return "_z0-docs is not a plain directory"
    path, flags = os.path.join(d, "ledger.tsv"), getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    created = True
    try:
        fd = os.open(path, os.O_WRONLY | os.O_APPEND | os.O_CREAT | os.O_EXCL | flags, 0o644)
    except FileExistsError:  # also a symlink (even a dangling one): the next open refuses it
        created = False
        fd = os.open(path, os.O_RDWR | os.O_APPEND | flags)
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode):
            return "ledger.tsv is not a regular file"
        data = row
        if created:
            data = HEADER + row
        elif st.st_size > 0 and os.pread(fd, 1, st.st_size - 1) != b"\n":  # a hand edit left no final newline: do not glue two rows
            data = "\n" + row
        os.write(fd, data.encode("utf-8", "replace"))
    finally:
        os.close(fd)
    return None


def field(x, default="-", limit=64):
    """One TSV field: control characters (tab, newline, ...) become spaces, whitespace collapses, length is capped."""
    return (_hook._clean(x)[:limit].strip() if isinstance(x, str) else "") or default


def build_row(inp, project=None, prices=None):
    """(row, note) for a hook input; row is None when there is nothing to measure."""
    project = project or _hook.project_dir()
    prices = prices or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "prices.tsv")
    aid = inp.get("agent_id")
    if not isinstance(aid, str) or not AGENT_ID.fullmatch(aid):
        return None, "skip: no usable agent_id (%s)" % field(inp.get("hook_event_name"), "?")
    if not isinstance(inp.get("agent_type"), str) or not inp["agent_type"].strip():
        if inp.get("hook_event_name") != "TeammateIdle":  # SubagentStop without a type: Claude Code's internal agents
            return None, "skip no agent_type"
        inp = dict(inp, agent_type="teammate")  # TeammateIdle documents no agent_type (hooks reference, 2026-11-30)
    tp = inp.get("agent_transcript_path")
    if not isinstance(tp, str) or not tp:
        main = inp.get("transcript_path")
        if not isinstance(main, str) or not main.endswith(".jsonl"):
            return None, "error: no transcript path"
        tp = os.path.join(main[:-len(".jsonl")], "subagents", "agent-%s.jsonl" % aid)
    try:
        if not stat.S_ISREG(os.stat(tp).st_mode):
            return None, "error: transcript is not a regular file"
    except (OSError, ValueError):
        return None, "error: transcript missing"
    u = usage.measure(tp)
    k, f, found = price(u["model"], prices)
    cols = [datetime.now(timezone.utc).strftime("%Y-%m-%d"), story_of(tp, inp.get("cwd"), project), field(inp.get("agent_type")), aid,
            field(u["model"]), u["input"], u["cache_read"], u["write_5m"], u["write_1h"], u["output"], u["calls"], units(u, k, f),
            field(inp.get("hook_event_name")) + ("" if found else " prices-missing")]
    return "\t".join(str(c) for c in cols) + "\n", "row"


def main():
    try:
        inp = json.load(sys.stdin)
        if not isinstance(inp, dict):
            raise ValueError("input is not an object")
        row, note = build_row(inp)
        if row is not None:
            why = append_row(_hook.project_dir(), row)
            if why:
                row, note = None, "error: " + why
        _hook.log(HOOK, "error" if note.startswith("error") else "allow", field(inp.get("hook_event_name")), note)
    except Exception as e:
        _hook.log(HOOK, "error", "-", "%s: %s" % (type(e).__name__, e))
    sys.exit(0)


def _test():
    import subprocess
    here = os.path.abspath(__file__)
    prices = os.path.join(os.path.dirname(here), "..", "prices.tsv")
    cols = HEADER.rstrip("\n").split("\t")

    # units: hand sums. f = 0.1: 14 + 300*0.1 + 28*1.25 + 40*2 + 14*5 = 14 + 30 + 35 + 80 + 70 = 229
    #                   f = 0.05: 14 + 300*0.05 + 35 + 80 + 70 = 14 + 15 + 35 + 80 + 70 = 214
    fx = {"input": 14, "cache_read": 300, "write_5m": 28, "write_1h": 40, "output": 14}
    tenth, twentieth = Fraction(1, 10), Fraction(1, 20)
    assert units(fx, Fraction(5), tenth) == 229 and units(fx, Fraction(5), twentieth) == 214
    assert units(fx, Fraction(5), Fraction(1, 40)) == 207, "f = 0.025: 14 + 7.5 + 35 + 80 + 70 = 206.5, half up"
    assert units(dict(fx, output=0), Fraction(5), twentieth) == 144  # 214 - 70
    assert units({"input": 0, "cache_read": 5, "write_5m": 0, "write_1h": 0, "output": 0}, Fraction(5), tenth) == 1, "0.5 rounds half up"
    assert units({"input": 0, "cache_read": 0, "write_5m": 0, "write_1h": 0, "output": 3}, Fraction(5, 2), tenth) == 8, "7.5 -> 8"
    # the shipped table, one row per model VERSION (pricing page, 2026-11-30): fable and mythos 5.1/5.2 0.025; sonnet and opus 5.5 0.05; the rest 0.1; k 5
    for mid, f in (("fable-5-2", "1/40"), ("fable-5-1", "1/40"), ("mythos-5-2", "1/40"), ("opus-5-5", "1/20"), ("sonnet-5-5", "1/20"), ("haiku-5-5", "1/10"),
                   ("fable-5", "1/10"), ("opus-5", "1/10"), ("opus-4-8", "1/10"), ("opus-4-7", "1/10"), ("opus-4-1-20250805", "1/10"), ("sonnet-5", "1/10"),
                   ("sonnet-4-6", "1/10"), ("sonnet-4-5-20250929", "1/10"), ("haiku-4-5", "1/10"),
                   ("claude-opus-5-5-20260101", "1/20"), ("claude-fable-5-2", "1/40"), ("OPUS-5-5", "1/20"),
                   ("something-new", "1/10"), ("3-5-haiku-20241022", "1/10"), ("my-opus-5-5", "1/10"), ("<synthetic>", "1/10"), ("", "1/10"), (None, "1/10")):
        assert price(mid, prices) == (5, Fraction(f), True), (mid, price(mid, prices))
    # the rows themselves: every model of the page has one with its own date and url, `*` stays not verified
    tbl = [ln.split("\t") for ln in open(prices).read().splitlines()]
    assert tbl[0] == ["model", "output_ratio_k", "cache_read_factor", "date", "url"] and tbl[-1][:4] == ["*", "5", "0.1", "not verified"], tbl[-1]
    assert all(r[3] == "2026-11-30" and r[4].startswith("https://platform.claude.com/docs/en/about-claude/pricing") for r in tbl[1:-1]) and len(tbl) > 20
    # data driven: the expected f of EVERY row (k is 5 on all), written here from the pricing page; the file must have exactly these rows, and each
    # model id (a dated and a `claude-` variant too) resolves to its own row, so a changed value or a missing or extra row fails
    want = {"fable-5-2": "0.025", "fable-5-1": "0.025", "fable-5": "0.1", "mythos-5-2": "0.025", "mythos-5-1": "0.025", "mythos-5": "0.1",
            "opus-5-5": "0.05", "opus-5": "0.1", "opus-4-8": "0.1", "opus-4-7": "0.1", "opus-4-6": "0.1", "opus-4-5": "0.1", "opus-4-1": "0.1", "opus-4": "0.1",
            "sonnet-5-5": "0.05", "sonnet-5": "0.1", "sonnet-4-6": "0.1", "sonnet-4-5": "0.1", "sonnet-4": "0.1", "haiku-5-5": "0.1", "haiku-4-5": "0.1"}
    assert [r[0] for r in tbl[1:-1]] == list(want), "rows and order of prices.tsv"
    for r in tbl[1:-1]:
        for mid in (r[0], r[0] + "-20260101", "claude-" + r[0]):
            assert price(mid, prices) == (Fraction(5), Fraction(want[r[0]]), True), (mid, price(mid, prices))
        assert (r[1], r[2]) == ("5", want[r[0]]), r
    with tempfile.TemporaryDirectory() as t:
        pt = os.path.join(t, "prices.tsv")
        H = "model\toutput_ratio_k\tcache_read_factor\tdate\turl\n"
        open(pt, "w").write(H + "opus\t4\t0.5\td\tu\nopus-5\t6\t0.25\td\tu\nbad\tx\t0.5\td\tu\nzero\t0\t0.5\td\tu\nzerof\t5\t0\td\tu\nold\t5\n*\t7\t0.3\td\tu\n")
        assert price("Opus-9", pt) == (4, Fraction(1, 2), True) and price("opus-5-5", pt) == (6, Fraction(1, 4), True), "longest prefix wins"
        assert price("sonnet", pt) == (7, Fraction(3, 10), True), "no prefix: the * row"
        assert price("my-opus", pt) == (7, Fraction(3, 10), True), "a prefix, not a substring"
        open(pt, "w").write(H + "opus\t4\t0.5\td\tu\nopus\t9\t0.9\td\tu\n*\t7\t0.3\td\tu\n")
        assert price("opus-5", pt)[:2] == (4, Fraction(1, 2)), "a duplicate name: the FIRST row wins"
        open(pt, "w").write(H + "opus\t4\t0.5\td\tu\nopus-5\t6\t0.25\td\tu\nbad\tx\t0.5\td\tu\nzero\t0\t0.5\td\tu\nzerof\t5\t0\td\tu\nold\t5\n*\t7\t0.3\td\tu\n")
        assert all(price(m, pt)[:2] == (7, Fraction(3, 10)) for m in ("bad", "zero", "zerof", "old")), "bad rows are skipped"
        assert price("opus", os.path.join(t, "nope")) == (5, tenth, False), "no table: defaults and found=False"
        open(pt, "w").write(H + "*\t7\t0.3\td\tu\nopus\t4\t0.5\td\tu\n")
        assert price("opus-5", pt)[:2] == (4, Fraction(1, 2)) and price("haiku", pt)[:2] == (7, Fraction(3, 10)), "the * row is a fallback wherever it stands"

    def hook_input(d, name, **kw):
        tp = os.path.join(d, "main", "subagents", "agent-%s.jsonl" % name)
        os.makedirs(os.path.dirname(tp), exist_ok=True)
        return tp, dict({"hook_event_name": "SubagentStop", "agent_id": name, "agent_type": "implementer", "agent_transcript_path": tp,
                         "transcript_path": os.path.join(d, "main.jsonl"), "cwd": d}, **kw)

    def run_hook(proj, payload, raw=None):
        r = subprocess.run([sys.executable, here], input=raw if raw is not None else json.dumps(payload), capture_output=True, text=True,
                           timeout=30, env=dict(os.environ, CLAUDE_PROJECT_DIR=proj))
        assert r.returncode == 0 and r.stdout == "" and r.stderr == "", (r.returncode, r.stdout, r.stderr)

    def rows(proj):
        ls = open(os.path.join(proj, DOCS, "ledger.tsv")).read().split("\n")
        assert ls[-1] == "" and ls[0] == HEADER.rstrip("\n"), ls
        return [dict(zip(cols, l.split("\t"))) for l in ls[1:-1]]

    def rows_any(proj, n):
        # for racing writers: a row may land before the header, so assert only what is guaranteed: one header line (anywhere), n intact rows
        ls = open(os.path.join(proj, DOCS, "ledger.tsv")).read().split("\n")
        assert ls[-1] == "", "no final newline"
        h = HEADER.rstrip("\n")
        data = [l for l in ls[:-1] if l != h]
        assert len(ls) - 1 - len(data) == 1, "the header must appear exactly once, got %d" % (len(ls) - 1 - len(data))
        assert len(data) == n and all(len(l.split("\t")) == len(cols) for l in data), (n, len(data), [l for l in data if len(l.split("\t")) != len(cols)][:3])
        return [dict(zip(cols, l.split("\t"))) for l in data]

    def hooklog(proj):
        return open(os.path.join(proj, ".z0-harness", "state", "hooks.log")).read()

    with tempfile.TemporaryDirectory() as proj, tempfile.TemporaryDirectory() as out:
        # a brief in the project: its `# Story` line (not the folder name) gives the story id
        os.makedirs(os.path.join(proj, DOCS, "stories", "7"))
        open(os.path.join(proj, DOCS, "stories", "7", "brief.md"), "w").write("# Story 7: something\n\nbody\n")
        tp, inp = hook_input(proj, "a1")
        usage.make_fixture(tp, "Do _z0-docs/stories/7/brief.md now. ")
        run_hook(proj, inp)
        (r,) = rows(proj)
        assert (r["story"], r["role"], r["agent"], r["model"], r["note"]) == ("7", "implementer", "a1", "sonnet-5-5", "SubagentStop"), r
        assert [r[k] for k in cols[5:12]] == ["14", "300", "28", "40", "14", "3", "214"], r  # the hand sum of usage.make_fixture, sonnet f = 0.05
        assert len(r["date"]) == 10 and r["date"][4] == "-"
        # the same agent stopping again appends a second row
        run_hook(proj, inp)
        assert len(rows(proj)) == 2 and rows(proj)[1]["agent"] == "a1"
        # transcript path derived from transcript_path + agent_id when agent_transcript_path is absent
        inp2 = {k: v for k, v in inp.items() if k != "agent_transcript_path"}
        run_hook(proj, inp2)
        assert len(rows(proj)) == 3
        # story: no brief named -> '-'; brief named but absent on disk -> '-'; the brief without a Story line -> '-'
        tp3, inp3 = hook_input(proj, "a3")
        usage.make_fixture(tp3, "nothing about stories")
        run_hook(proj, inp3)
        tp4, inp4 = hook_input(proj, "a4")
        usage.make_fixture(tp4, "see _z0-docs/stories/99/brief.md")
        run_hook(proj, inp4)
        os.makedirs(os.path.join(proj, DOCS, "stories", "8"))
        open(os.path.join(proj, DOCS, "stories", "8", "brief.md"), "w").write("no heading here\n")
        tp5, inp5 = hook_input(proj, "a5")
        usage.make_fixture(tp5, "see _z0-docs/stories/8/brief.md")
        run_hook(proj, inp5)
        assert [x["story"] for x in rows(proj)[3:]] == ["-", "-", "-"]
        # the story is read from a list-of-blocks first message too, and a path in a LATER message is ignored
        tp6, inp6 = hook_input(proj, "a6")
        usage.make_fixture(tp6, [{"type": "text", "text": "go: _z0-docs/stories/7/brief.md"}])
        run_hook(proj, inp6)
        assert rows(proj)[-1]["story"] == "7"
        tp7, inp7 = hook_input(proj, "a7")
        usage.make_fixture(tp7, "no path here")
        with open(tp7, "a") as f:
            f.write("\n" + json.dumps({"message": {"role": "user", "content": "_z0-docs/stories/7/brief.md"}}) + "\n")  # make_fixture ends with a cut line: end it first
        run_hook(proj, inp7)
        assert rows(proj)[-1]["story"] == "-"
        # only a USER message counts: the path in an assistant line before the first user line is ignored
        tp9, inp9 = hook_input(proj, "a9")
        usage.make_fixture(tp9, "no path here")
        lines = open(tp9).read().split("\n", 1)
        open(tp9, "w").write(json.dumps({"message": {"role": "assistant", "content": "_z0-docs/stories/7/brief.md"}}) + "\n" + "\n".join(lines))
        run_hook(proj, inp9)
        assert rows(proj)[-1]["story"] == "-"
        # the brief is found under the agent's cwd when the project has none; a symlinked brief and a 40-char id are refused
        wt = os.path.join(out, "wt")
        os.makedirs(os.path.join(wt, DOCS, "stories", "12"))
        open(os.path.join(wt, DOCS, "stories", "12", "brief.md"), "w").write("# Story 12: x\n")
        tpa, inpa = hook_input(proj, "aa", cwd=wt)
        usage.make_fixture(tpa, "see _z0-docs/stories/12/brief.md")
        run_hook(proj, inpa)
        assert rows(proj)[-1]["story"] == "12"
        os.makedirs(os.path.join(proj, DOCS, "stories", "13"))
        open(os.path.join(out, "real-brief"), "w").write("# Story 55\n")
        os.symlink(os.path.join(out, "real-brief"), os.path.join(proj, DOCS, "stories", "13", "brief.md"))
        tpb, inpb = hook_input(proj, "ab")
        usage.make_fixture(tpb, "see _z0-docs/stories/13/brief.md")
        run_hook(proj, inpb)
        assert rows(proj)[-1]["story"] == "-", "a symlinked brief.md must not be read"
        os.makedirs(os.path.join(proj, DOCS, "stories", "14"))
        open(os.path.join(proj, DOCS, "stories", "14", "brief.md"), "w").write("# Story " + "9" * 40 + "\n")
        tpc, inpc = hook_input(proj, "ac")
        usage.make_fixture(tpc, "see _z0-docs/stories/14/brief.md")
        run_hook(proj, inpc)
        assert rows(proj)[-1]["story"] == "-", "an over-long id is not cut to 32 characters"
        # the id comes from the `# Story` line, not from the folder name
        os.makedirs(os.path.join(proj, DOCS, "stories", "30"))
        open(os.path.join(proj, DOCS, "stories", "30", "brief.md"), "w").write("# Story 3x: other name\n")
        tpd, inpd = hook_input(proj, "ad")
        usage.make_fixture(tpd, "see _z0-docs/stories/30/brief.md")
        run_hook(proj, inpd)
        assert rows(proj)[-1]["story"] == "3x"
        # `.` and `..` are no story ids; a story folder that is a symlink out of _z0-docs/stories/ is not followed
        open(os.path.join(proj, DOCS, "brief.md"), "w").write("# Story DOTDOT\n")
        open(os.path.join(proj, DOCS, "stories", "brief.md"), "w").write("# Story DOT\n")
        os.makedirs(os.path.join(out, "elsewhere"))
        open(os.path.join(out, "elsewhere", "brief.md"), "w").write("# Story LINKED\n")
        os.symlink(os.path.join(out, "elsewhere"), os.path.join(proj, DOCS, "stories", "15"))
        for i, named in enumerate(("_z0-docs/stories/../brief.md", "_z0-docs/stories/./brief.md", "_z0-docs/stories/15/brief.md")):
            tpe, inpe = hook_input(proj, "ae%d" % i)
            usage.make_fixture(tpe, "see " + named)
            run_hook(proj, inpe)
            assert rows(proj)[-1]["story"] == "-", named
        # tab/newline injection in agent_type: one row, 13 fields
        n = len(rows(proj))
        _, inj = hook_input(proj, "a1", agent_type="x\ty\n2026-01-01\ta\tb\tc", hook_event_name="Sub\tagentStop")
        inj["agent_transcript_path"] = tp
        run_hook(proj, inj)
        got = open(os.path.join(proj, DOCS, "ledger.tsv")).read().split("\n")
        assert len(got) == n + 3 and all(len(l.split("\t")) == 13 for l in got[:-1]), got[-3:]
        assert rows(proj)[-1]["role"] == "x y 2026-01-01 a b c"
        # an empty, blank, missing or non-text agent_type (Claude Code's internal agents): no row, a `skip no agent_type` line, not `error`
        n = len(rows(proj))
        for bad_type in ("", "  \t", None, 5):
            _, inp8 = hook_input(proj, "a1", agent_type=bad_type)
            inp8["agent_transcript_path"] = tp
            run_hook(proj, inp8)
        _, inp8 = hook_input(proj, "a1")
        del inp8["agent_type"]
        run_hook(proj, inp8)
        assert len(rows(proj)) == n and hooklog(proj).count(" ledger allow SubagentStop skip no agent_type\n") == 5, hooklog(proj)
        # TeammateIdle: with an agent_id (and agent_type) a row is written from the derived transcript; without agent_id only a skip
        tpt, inpt = hook_input(proj, "t1", hook_event_name="TeammateIdle", agent_type="teammate")
        usage.make_fixture(tpt)
        del inpt["agent_transcript_path"]
        inpt.update(teammate_name="x", team_name="y")
        run_hook(proj, inpt)
        assert len(rows(proj)) == n + 1 and rows(proj)[-1]["agent"] == "t1" and rows(proj)[-1]["note"] == "TeammateIdle" and rows(proj)[-1]["input"] == "14"
        # TeammateIdle with an agent_id but no agent_type: the row is written with role `teammate`; SubagentStop in the same case is skipped
        tpu, inpu = hook_input(proj, "t2", hook_event_name="TeammateIdle")
        usage.make_fixture(tpu)
        del inpu["agent_type"], inpu["agent_transcript_path"]
        run_hook(proj, inpu)
        assert len(rows(proj)) == n + 2 and (rows(proj)[-1]["agent"], rows(proj)[-1]["role"]) == ("t2", "teammate"), rows(proj)[-1]
        inpu["hook_event_name"] = "SubagentStop"
        run_hook(proj, inpu)
        assert len(rows(proj)) == n + 2
        n += 1
        del inpt["agent_id"]
        run_hook(proj, inpt)
        assert len(rows(proj)) == n + 1 and "skip: no usable agent_id (TeammateIdle)" in hooklog(proj)
        # no prices.tsv: the `*` defaults (k 5, f 0.1: 229) and `prices-missing` in the note
        mrow, _ = build_row(inp, project=proj, prices=os.path.join(proj, "no-prices.tsv"))
        mc = mrow.rstrip("\n").split("\t")
        assert mc[11] == "229" and mc[12] == "SubagentStop prices-missing" and len(mc) == 13, mc
        # skips are logged, not written: TeammateIdle (no agent_id), a bad agent_id, a missing transcript, a FIFO transcript
        before = len(rows(proj))
        run_hook(proj, {"hook_event_name": "TeammateIdle", "teammate_name": "x", "team_name": "y"})
        run_hook(proj, dict(inp, agent_id="../evil"))
        run_hook(proj, dict(inp, agent_transcript_path=os.path.join(proj, "nope.jsonl")))
        fifo = os.path.join(proj, "fifo.jsonl")
        os.mkfifo(fifo)
        run_hook(proj, dict(inp, agent_transcript_path=fifo))
        assert len(rows(proj)) == before
        lg = hooklog(proj)
        for want in (" ledger allow TeammateIdle skip: no usable agent_id (TeammateIdle)", " ledger allow SubagentStop skip: no usable agent_id",
                     " ledger error SubagentStop error: transcript missing", " ledger error SubagentStop error: transcript is not a regular file"):
            assert want in lg, (want, lg)
        # an agent_id with a trailing newline, CR, NUL or tab is refused (no row, no raw control character in the ledger)
        n = len(rows(proj))
        for bad_id in ("a1\n", "a1\r", "a1\x00", "a1\tx", "a1 "):
            run_hook(proj, dict(inp, agent_id=bad_id))
        assert len(rows(proj)) == n and "\r" not in open(os.path.join(proj, DOCS, "ledger.tsv")).read(), "a bad agent_id was written"
        assert hooklog(proj).count("skip: no usable agent_id (SubagentStop)") >= 5
        # garbage stdin: exit 0, nothing printed, an error line
        for raw in ("", "not json", "[]", "null", '{"agent_id": 5}', "\x00" * 10):
            run_hook(proj, None, raw=raw)
        assert " ledger error " in hooklog(proj) and len(rows(proj)) == before
        # a ledger without a final newline is not glued to the next row
        lp = os.path.join(proj, DOCS, "ledger.tsv")
        open(lp, "a").write("hand\tedit")
        run_hook(proj, inp)
        assert open(lp).read().split("\n")[-3] == "hand\tedit"

    # a fresh project: _z0-docs/ and the header are created; an existing empty file gets no second header (the creator of a file writes it)
    with tempfile.TemporaryDirectory() as proj:
        tp, inp = hook_input(proj, "b1")
        usage.make_fixture(tp)
        run_hook(proj, inp)
        assert len(rows(proj)) == 1
        lp = os.path.join(proj, DOCS, "ledger.tsv")
        open(lp, "w").close()
        run_hook(proj, inp)
        assert open(lp).read().count(HEADER) == 0 and open(lp).read().count("\n") == 1, "an existing file is only appended to"
        # header race, simulated: another hook creates the file (header + its row) between our look and our create -> we append only our row
        os.unlink(lp)
        real_open, state = os.open, {"raced": False}

        def racing_open(path, flags, *a):
            if flags & os.O_EXCL and not state["raced"]:
                state["raced"] = True
                open(path, "w").write(HEADER + "x\ty\n")  # the winner
            return real_open(path, flags, *a)
        os.open = racing_open
        try:
            assert append_row(proj, "mine\n") is None
        finally:
            os.open = real_open
        assert state["raced"] and open(lp).read() == HEADER + "x\ty\n" + "mine\n", open(lp).read()
        # the reader accepts the header after a row (the measured race), and the helper itself rejects 0 or 2 headers, a lost row, a torn row
        r1 = "\t".join("c%d" % i for i in range(len(cols))) + "\n"
        for name, text, ok in (("row, header, row", r1 + HEADER + r1, True), ("header, row, row", HEADER + r1 + r1, True), ("no header", r1 + r1, False),
                               ("two headers", HEADER + HEADER + r1 + r1, False), ("lost row", HEADER + r1, False),
                               ("torn row", HEADER + r1 + "a\tb\n", False), ("no final newline", HEADER + r1 + r1.rstrip("\n"), False)):
            open(lp, "w").write(text)
            try:
                rows_any(proj, 2)
                got = True
            except AssertionError:
                got = False
            assert got == ok, "rows_any %s %r" % ("rejected" if ok else "accepted", name)
        # 80 threads x 5 trials on a fresh ledger each. THIS test carries the race-window coverage: the 24-process test below is a weak race
        # detector on its own (Python start-up staggers the processes); it proves the real hook end to end, not the window.: the header exactly once, 80 rows, no torn line
        import threading
        for trial in range(5):
            os.unlink(lp)
            go = threading.Barrier(80)
            errs = []

            def work(i):
                try:
                    go.wait(30)  # a timeout, so a hang cannot freeze the suite
                    errs.append(append_row(proj, "r%d\t%d\n" % (i, trial)))
                except Exception as e:  # noqa
                    errs.append(repr(e))
            ts = [threading.Thread(target=work, args=(i,)) for i in range(80)]
            [t.start() for t in ts]
            [t.join() for t in ts]
            got = open(lp).read().split("\n")
            body = sorted(l for l in got if l != HEADER.rstrip("\n"))  # the header may be anywhere
            assert errs == [None] * 80 and got.count(HEADER.rstrip("\n")) == 1 and got[-1] == "", (trial, errs[:3], got.count(HEADER.rstrip("\n")))
            assert body == [""] + sorted("r%d\t%d" % (i, trial) for i in range(80)), "a row lost, doubled or torn"  # intact: no interleaving
        # real processes: 24 hooks started together on a fresh project
        os.unlink(lp)
        procs = []
        for i in range(24):
            tpp, ip = hook_input(proj, "p%d" % i)
            usage.make_fixture(tpp)
            procs.append(subprocess.Popen([sys.executable, here], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                          env=dict(os.environ, CLAUDE_PROJECT_DIR=proj), universal_newlines=True))
            procs[-1].stdin.write(json.dumps(ip))
        [pp.stdin.close() for pp in procs]
        assert [pp.wait(timeout=60) for pp in procs] == [0] * 24
        got = rows_any(proj, 24)  # NOT rows(): a row can land before the header
        assert sorted(r["agent"] for r in got) == sorted("p%d" % i for i in range(24)), "a row was lost or doubled"

    # a cloned repo with _z0-docs/stories (or _z0-docs) symlinked out of the project: its briefs are not read, the story is `-`
    with tempfile.TemporaryDirectory() as proj, tempfile.TemporaryDirectory() as out:
        os.makedirs(os.path.join(out, "stories", "7"))
        open(os.path.join(out, "stories", "7", "brief.md"), "w").write("# Story LEAK\n")
        os.mkdir(os.path.join(proj, DOCS))
        os.symlink(os.path.join(out, "stories"), os.path.join(proj, DOCS, "stories"))
        tp, inp = hook_input(proj, "d1")
        usage.make_fixture(tp, "see _z0-docs/stories/7/brief.md")
        run_hook(proj, inp)
        assert rows(proj)[-1]["story"] == "-", "a symlinked _z0-docs/stories was read"
        os.unlink(os.path.join(proj, DOCS, "stories"))
        os.makedirs(os.path.join(proj, DOCS, "stories", "7"))
        open(os.path.join(proj, DOCS, "stories", "7", "brief.md"), "w").write("# Story 7\n")
        run_hook(proj, inp)
        assert rows(proj)[-1]["story"] == "7", "the same real folder is read"
        os.rename(os.path.join(proj, DOCS), os.path.join(out, DOCS))
        os.symlink(os.path.join(out, DOCS), os.path.join(proj, DOCS))
        assert story_of(tp, proj, proj) == "-", "a symlinked _z0-docs/ was read"

    # a cloned repo must not make the hook write elsewhere: symlinked _z0-docs/, symlinked or FIFO ledger.tsv
    with tempfile.TemporaryDirectory() as proj, tempfile.TemporaryDirectory() as out:
        tp, inp = hook_input(proj, "c1")
        usage.make_fixture(tp)
        victim = os.path.join(out, "victim")
        open(victim, "w").write("keep\n")
        os.symlink(out, os.path.join(proj, DOCS))
        run_hook(proj, inp)
        assert os.listdir(out) == ["victim"] and open(victim).read() == "keep\n", "symlinked _z0-docs/ written through"
        assert "error: _z0-docs is not a plain directory" in hooklog(proj)
        os.unlink(os.path.join(proj, DOCS))
        os.mkdir(os.path.join(proj, DOCS))
        os.symlink(victim, os.path.join(proj, DOCS, "ledger.tsv"))
        run_hook(proj, inp)
        assert open(victim).read() == "keep\n", "symlinked ledger.tsv written through"
        os.unlink(os.path.join(proj, DOCS, "ledger.tsv"))
        lp = os.path.join(proj, DOCS, "ledger.tsv")
        os.mkfifo(lp)
        rd = os.open(lp, os.O_RDONLY | os.O_NONBLOCK)
        run_hook(proj, inp)  # a reader exists, so the open succeeds: the fstat must refuse it
        try:
            assert os.read(rd, 100) == b"", "nothing may be written to a FIFO"
        except BlockingIOError:
            pass
        os.close(rd)
        run_hook(proj, inp)  # no reader: the open fails, no hang
    # a hostile clone: modules and pycs planted next to the hook never run when it is started by its real fragment command
    def setup(proj):
        tp, inp = hook_input(proj, "pl")
        usage.make_fixture(tp)
        return json.dumps(inp)

    def check(proj, stdout):
        assert stdout == "" and [r["agent"] for r in rows(proj)] == ["pl"], stdout

    _hook.planted_selftest("ledger", setup, check)
    print("ledger ok")


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:
        _test()
    else:
        main()
