# Fail-open hooks catch every error on purpose and the code is tested by its own --test: style rules are off for this file.
# ruff: noqa
# ruff: noqa: PGH004, RUF105
# fmt: off
"""usage.py: the exact token usage of ONE Claude Code transcript. Library (`measure(path)`) and CLI (`usage.py <transcript.jsonl>`, prints JSON).
Python 3.12+, stdlib only.

Transcript format checked on real subagent transcripts (~/.claude/projects/**/subagents/agent-*.jsonl, 2026-11-30): one JSON object per line;
an assistant line has message.{id, model, usage, content[]}. ONE API message is written as SEVERAL lines (a thinking block, then each
tool_use block...), each repeating the same id and the same usage (measured on 150 transcripts, 7116 repeats, 0 differences), so usage is
counted once per message.id. usage carries input_tokens, output_tokens, cache_read_input_tokens, cache_creation_input_tokens and, in newer
transcripts, cache_creation.{ephemeral_5m_input_tokens, ephemeral_1h_input_tokens}.
Numbers: input, cache_read, write_5m, write_1h, output (sums); model (last seen, without a leading `claude-`); calls (tool_use blocks).
"""
import json
import os
import stat
import sys
import tempfile

KEYS = ("input", "cache_read", "write_5m", "write_1h", "output")


def _n(x):
    """A token count: a non-negative int, else 0 (bool, str, float, None, negative are garbage)."""
    return x if isinstance(x, int) and not isinstance(x, bool) and x > 0 else 0


def _lines(path):
    """Yield the lines of a regular file as bytes; nothing for a missing/unreadable file, a FIFO or a directory (never blocks)."""
    try:
        fd = os.open(path, os.O_RDONLY | getattr(os, "O_NONBLOCK", 0))
    except (OSError, TypeError, ValueError):
        return
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            return
        with os.fdopen(fd, "rb", closefd=False) as f:
            for line in f:
                yield line
    except OSError:
        return
    finally:
        os.close(fd)


def measure(path):
    """dict with input, cache_read, write_5m, write_1h, output, model, calls. A missing file gives zeros and model ''."""
    r = {k: 0 for k in KEYS}
    r["model"] = ""
    seen, tools = set(), set()
    calls = 0
    for raw in _lines(path):
        try:
            e = json.loads(raw)
        except ValueError:
            continue
        m = e.get("message") if isinstance(e, dict) else None
        if not isinstance(m, dict) or m.get("role") != "assistant":
            continue
        model = m.get("model")
        if isinstance(model, str) and model and not model.startswith("<"):  # "<synthetic>" is Claude Code's own filler
            r["model"] = model[7:] if model.startswith("claude-") else model
        mid = m.get("id")
        if not isinstance(mid, str) or mid not in seen:  # no id: cannot dedupe, count the line
            if isinstance(mid, str):
                seen.add(mid)
            u = m.get("usage")
            if isinstance(u, dict):
                r["input"] += _n(u.get("input_tokens"))
                r["cache_read"] += _n(u.get("cache_read_input_tokens"))
                r["output"] += _n(u.get("output_tokens"))
                cc = u.get("cache_creation")
                if isinstance(cc, dict):
                    r["write_5m"] += _n(cc.get("ephemeral_5m_input_tokens"))
                    r["write_1h"] += _n(cc.get("ephemeral_1h_input_tokens"))
                else:  # older transcripts: one total with no TTL split; it is counted as a 5-minute write (the cheaper, default TTL)
                    r["write_5m"] += _n(u.get("cache_creation_input_tokens"))
        c = m.get("content")
        for b in c if isinstance(c, list) else ():
            if isinstance(b, dict) and b.get("type") == "tool_use":
                bid = b.get("id")
                if isinstance(bid, str):  # a line written twice repeats its tool_use ids: count each id once
                    if bid in tools:
                        continue
                    tools.add(bid)
                calls += 1
    r["calls"] = calls
    return r


def make_fixture(path, prompt="hello"):
    """Write a small transcript with no real content; return the numbers `measure` must give for it (hand sums in the comments)."""
    def usage(i, cr, w5, w1, o, legacy=None):
        u = {"input_tokens": i, "cache_read_input_tokens": cr, "output_tokens": o}
        if legacy is None:
            u["cache_creation"] = {"ephemeral_5m_input_tokens": w5, "ephemeral_1h_input_tokens": w1}
            u["cache_creation_input_tokens"] = w5 + w1
        else:
            u["cache_creation_input_tokens"] = legacy
        return u

    def line(mid, model, u, blocks):
        return {"type": "assistant", "message": {"role": "assistant", "id": mid, "model": model, "usage": u, "content": blocks}}

    tu = lambda i: {"type": "tool_use", "id": i, "name": "Read", "input": {}}
    u1, u2 = usage(10, 100, 20, 0, 5), usage(3, 200, 0, 40, 7)
    out = [
        {"type": "user", "message": {"role": "user", "content": prompt}},
        line("m1", "claude-sonnet-5-5", u1, [{"type": "thinking", "thinking": ""}]),  # m1 spans two lines: counted once
        line("m1", "claude-sonnet-5-5", u1, [tu("t1")]),
        line("m2", "claude-sonnet-5-5", u2, [tu("t2"), tu("t3")]),
        line("m2", "claude-sonnet-5-5", u2, [tu("t2"), tu("t3")]),  # the very same line twice: usage once, tool calls once
        line("m3", "claude-sonnet-5-5", usage(1, 0, 0, 0, 2, legacy=8), []),  # no cache_creation split: 8 counted as 5m
        line("m9", "claude-sonnet-5-5", {"input_tokens": "x", "output_tokens": True, "cache_read_input_tokens": -4}, []),  # garbage -> 0
        {"type": "user", "message": {"role": "user", "content": "tool result"}},
    ]
    with open(path, "w") as f:
        for o in out[:4]:
            f.write(json.dumps(o) + "\n")
        f.write("not json\n\n[1, 2]\n{\"message\": \"x\"}\n")  # bad lines are skipped
        for o in out[4:]:
            f.write(json.dumps(o) + "\n")
        f.write('{"message": {"role": "assistant", "id": "m4", "usage": {"input_tokens": 99')  # last line cut off: skipped
    # input 10+3+1 = 14; cache_read 100+200 = 300; write_5m 20+8 = 28; write_1h 40; output 5+7+2 = 14; calls t1,t2,t3 = 3
    return {"input": 14, "cache_read": 300, "write_5m": 28, "write_1h": 40, "output": 14, "model": "sonnet-5-5", "calls": 3}


def _test():
    import subprocess
    with tempfile.TemporaryDirectory() as d:
        p = os.path.join(d, "t.jsonl")
        want = make_fixture(p)
        got = measure(p)
        assert got == want, (got, want)
        assert measure(os.path.join(d, "missing.jsonl")) == {"input": 0, "cache_read": 0, "write_5m": 0, "write_1h": 0, "output": 0, "model": "", "calls": 0}
        e = os.path.join(d, "empty.jsonl")
        open(e, "w").close()
        assert measure(e)["input"] == 0 and measure(e)["calls"] == 0
        assert measure(d)["input"] == 0, "a directory is not a transcript"
        fifo = os.path.join(d, "fifo")
        os.mkfifo(fifo)
        assert measure(fifo)["input"] == 0, "a FIFO must not block"
        assert measure(None)["input"] == 0
        # a message without an id cannot be deduped: each line counts
        n = os.path.join(d, "noid.jsonl")
        with open(n, "w") as f:
            for _ in range(2):
                f.write(json.dumps({"message": {"role": "assistant", "usage": {"input_tokens": 4}}}) + "\n")
        assert measure(n)["input"] == 8
        # the synthetic model never replaces the real one
        s = os.path.join(d, "syn.jsonl")
        with open(s, "w") as f:
            f.write(json.dumps({"message": {"role": "assistant", "id": "a", "model": "claude-haiku-5-5", "usage": {}}}) + "\n")
            f.write(json.dumps({"message": {"role": "assistant", "id": "b", "model": "<synthetic>", "usage": {}}}) + "\n")
        assert measure(s)["model"] == "haiku-5-5"
        # CLI: JSON on stdout, exit 0
        r = subprocess.run([sys.executable, os.path.abspath(__file__), p], capture_output=True, text=True, timeout=20)
        assert r.returncode == 0 and json.loads(r.stdout) == want, (r.returncode, r.stdout, r.stderr)
    print("usage ok")


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:
        _test()
    elif len(sys.argv) == 2:
        print(json.dumps(measure(sys.argv[1])))
    else:
        sys.exit("usage: usage.py <transcript.jsonl> | --test")
