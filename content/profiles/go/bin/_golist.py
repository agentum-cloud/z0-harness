#!/bin/sh
# Fail-open hooks catch every error on purpose and the code is tested by its own --test: style rules are off for this file.
# ruff: noqa
# ruff: noqa: PGH004, RUF105
# fmt: off
''''true; p="$HOME/.local/share/z0-harness/venv-3.12/bin/python"; case $p in /*) [ -x "$p" ] && exec "$p" -I -B -X pycache_prefix=/dev/null/z0-harness-none "$0" "$@";; esac; echo "z0-harness: the kit's Python is missing: run npx github:agentum-cloud/z0-harness update" >&2; exit 1 # '''
"""Shared code of the go profile's analyses (import-layers, import-stability, dag-mermaid, design-measure). Python 3.12+, stdlib only.

Input: the output of `go list -json ./...` (a stream of JSON objects, as go prints it, or one JSON array). Config: `_z0-docs/profile.json`
(`module`, `gate`, `layers`, `grain`; every key optional):
  module  the import path of the module; empty: the module path go reports for the packages.
  grain   how many path segments after the module name make one NODE (default 2: `internal/store/sql` is the node `internal/store`);
          or an object {"cmd": 1, "*": 2}: the depth by first segment, `*` for the rest.
  layers  the allowed import directions, TOP layer first: [["cmd"], ["internal/app"], ["internal/store", "internal/cache"], ["internal/util"]].
          A node may import its own layer and the layers below it, never one above. An entry is a node or a path prefix of nodes
          (the longest entry wins); a node in no layer is not judged.
Everything printed from the input or the config goes through clean() (control characters, C1, ESC and invisible direction marks become `?`) and is
bounded. Exit codes of the tools: 0 clean, 1 a finding the tool treats as an error (import-layers), 2 bad input or usage.
`_golist.py --test` checks the shared code on fixtures.
"""
import importlib.util
import json
import os
import re
import stat
import subprocess
import sys
import tempfile

MAX_INPUT = 64 * 1024 * 1024
MAX_CONFIG = 64 * 1024
MAX_LINES = 200
MAX_LINE = 300
_CTRL = re.compile("[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u2069\u061c\ufeff]")
DEFAULT_GRAIN = 2


class Fail(Exception):
    """A refusal with one clean line for the user (exit 2)."""


def clean(s):
    return _CTRL.sub("?", str(s))


def emit(lines, out=None):
    out = out or sys.stdout
    lines = [clean(x)[:MAX_LINE] for x in lines]
    if len(lines) > MAX_LINES:
        lines = lines[:MAX_LINES] + ["... %d more lines" % (len(lines) - MAX_LINES)]
    out.write("\n".join(lines) + "\n")


def read_regular(path, cap):
    """Bytes of a regular file (never a link, a FIFO or a device), at most cap; None when absent; Fail when bigger."""
    try:
        fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0))
    except FileNotFoundError:
        return None
    except OSError as e:
        raise Fail("cannot open %s: %s" % (clean(path), e.strerror))
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            raise Fail("%s is not a regular file" % clean(path))
        data = os.read(fd, cap + 1)
        while len(data) <= cap:
            more = os.read(fd, cap + 1 - len(data))
            if not more:
                break
            data += more
    finally:
        os.close(fd)
    if len(data) > cap:
        raise Fail("%s is over %d bytes" % (clean(path), cap))
    return data


# ---------------------------------------------------------------- config
def _int(v, what):
    if isinstance(v, bool) or not isinstance(v, int) or not 1 <= v <= 6:
        raise Fail("profile.json: %s must be a whole number from 1 to 6" % what)
    return v


def norm_config(raw):
    """The config of a profile.json object: {module, grain, layers} or Fail. Unknown keys are ignored."""
    if not isinstance(raw, dict):
        raise Fail("profile.json: the top level must be an object")
    module = raw.get("module", "")
    if not isinstance(module, str):
        raise Fail("profile.json: module must be a string")
    grain = raw.get("grain", DEFAULT_GRAIN)
    if isinstance(grain, dict):
        grain = {str(k): _int(v, "grain." + clean(k)) for k, v in grain.items()}
    else:
        grain = _int(grain, "grain")
    layers, seen = [], {}
    raw_layers = raw.get("layers", [])
    if not isinstance(raw_layers, list):
        raise Fail("profile.json: layers must be a list of lists of node names")
    for i, layer in enumerate(raw_layers):
        if not isinstance(layer, list) or not all(isinstance(e, str) for e in layer):
            raise Fail("profile.json: layers must be a list of lists of node names")
        entries = []
        for e in layer:
            e = e.strip().strip("/")
            if not e or ".." in e.split("/"):
                raise Fail("profile.json: a layer entry must be a relative path, got %s" % clean(repr(e)))
            if e in seen:
                raise Fail("profile.json: %s is in two layers" % clean(e))
            seen[e] = i
            entries.append(e)
        layers.append(entries)
    return {"module": module.strip().rstrip("/"), "grain": grain, "layers": layers}


def load_config(path):
    """norm_config of the file at path; the defaults when the file is absent."""
    data = read_regular(path, MAX_CONFIG)
    if data is None:
        return norm_config({})
    try:
        return norm_config(json.loads(data.decode("utf-8")))
    except (ValueError, UnicodeDecodeError):
        raise Fail("%s is not valid JSON" % clean(path))


# ---------------------------------------------------------------- go list
def parse_golist(text):
    """The package objects of `go list -json` output (concatenated objects, or one array)."""
    dec, i, n, out = json.JSONDecoder(), 0, len(text), []
    while True:
        while i < n and text[i] in " \t\r\n":
            i += 1
        if i >= n:
            break
        try:
            o, i = dec.raw_decode(text, i)
        except ValueError:
            raise Fail("the input is not `go list -json` output")
        out.extend(o if isinstance(o, list) else [o])
    pk = [p for p in out if isinstance(p, dict) and isinstance(p.get("ImportPath"), str)]
    if not pk:
        raise Fail("the input holds no package (is it `go list -json ./...`?)")
    return pk


def run_golist(cwd):
    """`go list -json ./...` in cwd: the toolchain is the local one, no module is downloaded, no -mod=mod."""
    env = dict(os.environ, GOFLAGS="-mod=readonly", GOTOOLCHAIN="local", GOPROXY="off", GOWORK="off")
    try:
        r = subprocess.run(["go", "list", "-json", "./..."], cwd=cwd, env=env, capture_output=True, timeout=300)
    except FileNotFoundError:
        raise Fail("go is not installed: pass a file of `go list -json ./...` output, or - for stdin")
    except subprocess.TimeoutExpired:
        raise Fail("go list took over 300 s")
    if r.returncode != 0:
        last = r.stderr.decode("utf-8", "replace").strip().splitlines()[-1:]
        raise Fail("go list failed: " + clean(last[0] if last else "no message"))
    if len(r.stdout) > MAX_INPUT:  # ponytail: the whole output is read first; a streaming read if a module ever makes go list print over 64 MB
        raise Fail("go list printed over %d bytes" % MAX_INPUT)
    return r.stdout.decode("utf-8", "replace")


def read_input(arg):
    """The text of the input: arg is a file, `-` (stdin) or None (run go list here)."""
    if arg is None:
        return run_golist(".")
    if arg == "-":
        data = sys.stdin.buffer.read(MAX_INPUT + 1)
        if len(data) > MAX_INPUT:
            raise Fail("the input is over %d bytes" % MAX_INPUT)
        return data.decode("utf-8", "replace")
    data = read_regular(arg, MAX_INPUT)
    if data is None:
        raise Fail("no such file: %s" % clean(arg))
    return data.decode("utf-8", "replace")


# ---------------------------------------------------------------- graph
def _strs(x):
    return [s for s in x if isinstance(s, str)] if isinstance(x, list) else []


def rel_of(path, module):
    """The path below the module (`` for the module's root package), or None for a package of another module."""
    if path == module:
        return ""
    return path[len(module) + 1:] if path.startswith(module + "/") else None


def node_of(rel, grain):
    segs = [s for s in rel.split("/") if s]
    if not segs:
        return "."
    depth = grain.get(segs[0], grain.get("*", DEFAULT_GRAIN)) if isinstance(grain, dict) else grain
    return "/".join(segs[:depth])


def find_module(pkgs, cfg):
    if cfg["module"]:
        return cfg["module"]
    seen = {}
    for p in pkgs:
        m = p.get("Module")
        if isinstance(m, dict) and isinstance(m.get("Path"), str) and not p.get("Standard"):
            seen[m["Path"]] = seen.get(m["Path"], 0) + 1
    if not seen:
        raise Fail("the module is unknown: set `module` in _z0-docs/profile.json")
    return sorted(seen, key=lambda k: (-seen[k], k))[0]


class Graph:
    """nodes: name -> {pkgs, files}; edges: node -> set of nodes it imports; sample: (a, b) -> (package, import) that makes the edge."""

    def __init__(self, pkgs, cfg, tests=False):
        self.module = find_module(pkgs, cfg)
        self.nodes, self.edges, self.sample = {}, {}, {}
        for p in pkgs:
            rel = rel_of(p["ImportPath"], self.module)
            if rel is None:
                continue
            a = node_of(rel, cfg["grain"])
            nd = self.nodes.setdefault(a, {"pkgs": 0, "files": 0})
            nd["pkgs"] += 1
            nd["files"] += len(_strs(p.get("GoFiles"))) + len(_strs(p.get("CgoFiles")))
            self.edges.setdefault(a, set())
            imps = _strs(p.get("Imports")) + (_strs(p.get("TestImports")) + _strs(p.get("XTestImports")) if tests else [])
            for imp in imps:
                r = rel_of(imp, self.module)
                if r is None:
                    continue
                b = node_of(r, cfg["grain"])
                if b != a:
                    self.edges[a].add(b)
                    self.sample.setdefault((a, b), (p["ImportPath"], imp))
        for a in list(self.edges):
            for b in self.edges[a]:
                self.nodes.setdefault(b, {"pkgs": 0, "files": 0})
                self.edges.setdefault(b, set())
        if not self.nodes:
            raise Fail("no package of module %s in the input (go list reports module %s)" % (
                clean(self.module), clean(", ".join(sorted({p["Module"]["Path"] for p in pkgs if isinstance(p.get("Module"), dict) and isinstance(p["Module"].get("Path"), str)})[:3]) or "none")))

    def fan_in(self):
        ca = {a: 0 for a in self.nodes}
        for a in self.edges:
            for b in self.edges[a]:
                ca[b] += 1
        return ca

    def reach(self):
        """node -> number of nodes it reaches through imports (itself not counted)."""
        out = {}
        for a in self.nodes:
            seen, st = set(), [a]
            while st:
                for b in self.edges[st.pop()]:
                    if b not in seen:
                        seen.add(b)
                        st.append(b)
            seen.discard(a)
            out[a] = len(seen)
        return out

    def cycles(self):
        return cycles(self.edges)

    def short(self, edge):
        s = self.sample.get(edge)
        return "%s imports %s" % tuple((x[len(self.module) + 1:] or ".") if x.startswith(self.module + "/") else x for x in s) if s else ""


def cycles(edges):
    """Groups of 2 or more nodes that import each other in a ring (strongly connected components), largest first. Iterative Tarjan."""
    index, low, on, stack, out, n = {}, {}, set(), [], [], [0]
    for root in sorted(edges):
        if root in index:
            continue
        index[root] = low[root] = n[0]
        n[0] += 1
        stack.append(root)
        on.add(root)
        work = [(root, iter(sorted(edges[root])))]
        while work:
            v, it = work[-1]
            for w in it:
                if w not in index:
                    index[w] = low[w] = n[0]
                    n[0] += 1
                    stack.append(w)
                    on.add(w)
                    work.append((w, iter(sorted(edges.get(w, ())))))
                    break
                if w in on:
                    low[v] = min(low[v], index[w])
            else:
                work.pop()
                if work:
                    u = work[-1][0]
                    low[u] = min(low[u], low[v])
                if low[v] == index[v]:
                    comp = []
                    while True:
                        w = stack.pop()
                        on.discard(w)
                        comp.append(w)
                        if w == v:
                            break
                    if len(comp) > 1:
                        out.append(sorted(comp))
    return sorted(out, key=lambda c: (-len(c), c))


def layer_of(node, layers):
    """Index of the layer (0 = top) of the longest entry that is the node or a path prefix of it; None when no entry matches."""
    best, hit = -1, None
    for i, layer in enumerate(layers):
        for e in layer:
            if (node == e or node.startswith(e + "/")) and len(e) > best:
                best, hit = len(e), i
    return hit


def layer_violations(g, layers):
    """[(a, b, la, lb)]: node a, in layer la, imports node b of a layer ABOVE it (lb < la). Widest jump first."""
    out = []
    for a in g.edges:
        la = layer_of(a, layers)
        for b in g.edges[a]:
            lb = layer_of(b, layers)
            if la is not None and lb is not None and lb < la:
                out.append((a, b, la, lb))
    return sorted(out, key=lambda v: (v[3] - v[2], v[0], v[1]))


# ---------------------------------------------------------------- command line
def main(prog, argv, render, top=10):
    """argv: [FILE | -] [--config PATH] [--top N] [--tests]. render(graph, cfg, top) -> (lines, exit code)."""
    path, arg, top_n, tests = "_z0-docs/profile.json", None, top, False
    try:
        i = 0
        while i < len(argv):
            a = argv[i]
            if a in ("--config", "--top") and i + 1 < len(argv):
                if a == "--config":
                    path = argv[i + 1]
                elif argv[i + 1].isdigit() and 1 <= int(argv[i + 1]) <= 1000:
                    top_n = int(argv[i + 1])
                else:
                    raise Fail("--top needs a whole number from 1 to 1000")
                i += 2
            elif a == "--tests":
                tests = True
                i += 1
            elif a == "-" or not a.startswith("-"):
                if arg is not None:
                    raise Fail("one input only")
                arg = a
                i += 1
            else:
                raise Fail("usage: %s [FILE | -] [--config _z0-docs/profile.json] [--top N] [--tests]  (no FILE: runs go list -json ./...)" % prog)
        cfg = load_config(path)
        cfg["file"] = os.path.lexists(path)  # import-layers refuses an empty module of a profile that exists
        lines, code = render(Graph(parse_golist(read_input(arg)), cfg, tests), cfg, top_n)
    except Fail as e:
        sys.stderr.write("%s: %s\n" % (prog, clean(e)))
        return 2
    emit(lines)
    return code


# ---------------------------------------------------------------- fixtures for the tests of all four tools
MOD = "example.com/m"
FIXTURE_CONFIG = {"module": MOD, "grain": 2, "layers": [["cmd"], ["internal/app"], ["internal/store", "internal/cache"], ["internal/util"]]}
# a tiny module: util imports app (a layer violation: a lower layer imports a higher one) and store and cache import each other (a cycle)
FIXTURE_PKGS = {
    "cmd/tool": (["internal/app/api", "internal/store/sql", "internal/util/log"], 1),
    "internal/app/api": (["internal/store/sql", "internal/cache/lru"], 3),
    "internal/store/sql": (["internal/cache/lru", "internal/store/types"], 2),
    "internal/cache/lru": (["internal/store/types"], 2),
    "internal/store/types": ([], 1),
    "internal/util/log": (["internal/app/api"], 1),
    "cmd/other": (["internal/util/log"], 1),
    "cmd/third": (["internal/util/log"], 1),
}


def fixture_text(extra=None):
    """`go list -json ./...` output of the tiny module, as go prints it (objects one after the other, indented)."""
    return fixture_text_of(dict(FIXTURE_PKGS, **(extra or {})))


def fixture_text_of(pk):
    """The same for any table {relative path: ([imports below the module], number of files)}."""
    out = [json.dumps({"Dir": "/x/std/fmt", "ImportPath": "fmt", "Standard": True, "Imports": ["os"]}, indent=4)]
    for rel, (imps, nfiles) in pk.items():
        out.append(json.dumps({"Dir": "/x/" + rel, "ImportPath": MOD + "/" + rel, "Name": rel.rsplit("/", 1)[-1],
                               "Module": {"Path": MOD, "Main": True}, "GoFiles": ["f%d.go" % i for i in range(nfiles)],
                               "Imports": ["fmt"] + [MOD + "/" + x for x in imps]}, indent=4))
    return "\n".join(out) + "\n"


def fixture_graph(extra=None, cfg=None):
    return Graph(parse_golist(fixture_text(extra)), norm_config(cfg or FIXTURE_CONFIG))


def run_tool(path, args, stdin=None):
    """(exit code, stdout, stderr) of a tool script run under the venv python -I -B; for the tools' own --test."""
    r = subprocess.run([sys.executable, "-I", "-B", path] + args, input=stdin, capture_output=True, text=True, timeout=60)
    return r.returncode, r.stdout, r.stderr


def tool_test(prog, path, args_for_fixture, checks):
    """Common --test of a tool: the fixture text is written to a temp file and given by file and by stdin; checks(stdout) asserts the report;
    hostile inputs are refused with one line and exit 2."""
    with tempfile.TemporaryDirectory() as d:
        f, cfgp = os.path.join(d, "golist.json"), os.path.join(d, "profile.json")
        open(f, "w").write(fixture_text())
        json.dump(FIXTURE_CONFIG, open(cfgp, "w"))
        base = args_for_fixture + ["--config", cfgp]
        rc, out, err = run_tool(path, [f] + base)
        checks(rc, out, err)
        rc2, out2, _ = run_tool(path, ["-"] + base, stdin=fixture_text())
        assert (rc2, out2) == (rc, out), "stdin and file differ"
        bad = [("not json{", []), ("", []), ("[1, 2]", []), ('{"ImportPath": 3}', []), (fixture_text(), ["--top", "0"]), (fixture_text(), ["--top", "x"]),
               (fixture_text(), ["--nope"]), (fixture_text(), ["-", "-"]), (fixture_text(), ["--config", d])]
        for text, extra in bad:
            rc, out, err = run_tool(path, ["-"] + extra + (["--config", cfgp] if "--config" not in extra else []), stdin=text)
            assert rc == 2 and out == "" and err.count("\n") == 1 and "Traceback" not in err, (text[:20], extra, rc, err)
        open(os.path.join(d, "bad.json"), "w").write('{"layers": "x"}')
        rc, out, err = run_tool(path, [f, "--config", os.path.join(d, "bad.json")])
        assert rc == 2 and "layers" in err and out == "", (rc, err)
        rc, out, err = run_tool(path, [os.path.join(d, "missing.json"), "--config", cfgp])
        assert rc == 2 and "no such file" in err, err
        os.symlink(f, os.path.join(d, "link.json"))
        rc, out, err = run_tool(path, [os.path.join(d, "link.json"), "--config", cfgp])
        assert rc == 2 and out == "", (rc, err)
        # a hostile package name never reaches the terminal raw, and a long report is bounded
        evil = {"cmd/x\x1b[31m\u202e\n9": ([], 1)}
        open(f, "w").write(fixture_text(evil))
        rc, out, err = run_tool(path, [f] + base + ["--top", "1000"])
        assert "\x1b" not in out and "\u202e" not in out and rc in (0, 1), (rc, err)
        big = {"internal/p%d/x" % i: (["internal/p%d/x" % (i + 1)], 1) for i in range(400)}
        open(f, "w").write(fixture_text(big))
        rc, out, err = run_tool(path, [f] + base + ["--top", "1000"])
        assert len(out.splitlines()) <= MAX_LINES + 1 and all(len(x) <= MAX_LINE for x in out.splitlines()), len(out.splitlines())
    print("%s ok" % prog)


def _test():
    # parse: concatenated objects, an array, junk
    assert len(parse_golist(fixture_text())) == 9
    assert len(parse_golist(json.dumps([{"ImportPath": "a"}, {"ImportPath": "b"}]))) == 2
    for junk in ("", "x", "[]", "{}", '{"ImportPath": 1}', '{"ImportPath": "a"} junk'):
        try:
            parse_golist(junk)
        except Fail:
            continue
        raise AssertionError("accepted: %r" % junk)
    # nodes and grain
    assert node_of("", 2) == "." and node_of("a", 2) == "a" and node_of("a/b/c", 2) == "a/b" and node_of("a/b/c", 1) == "a"
    assert node_of("cmd/x/y", {"cmd": 1, "*": 2}) == "cmd" and node_of("internal/x/y", {"cmd": 1, "*": 2}) == "internal/x" and node_of("a/b/c", {"a": 3}) == "a/b/c"
    assert rel_of("m/a", "m") == "a" and rel_of("m", "m") == "" and rel_of("mm/a", "m") is None and rel_of("fmt", "m") is None
    # graph: std and foreign imports are not edges, self edges at node grain are dropped
    g = fixture_graph()
    assert sorted(g.nodes) == ["cmd/other", "cmd/third", "cmd/tool", "internal/app", "internal/cache", "internal/store", "internal/util"], sorted(g.nodes)
    assert g.edges["internal/store"] == {"internal/cache"} and g.edges["internal/cache"] == {"internal/store"}, g.edges
    assert g.nodes["internal/app"] == {"pkgs": 1, "files": 3} and g.nodes["internal/store"] == {"pkgs": 2, "files": 3}
    assert g.fan_in()["internal/app"] == 2 and g.fan_in()["internal/util"] == 3 and g.reach()["cmd/tool"] == 4 and g.reach()["internal/util"] == 3 and g.reach()["internal/store"] == 1
    assert g.short(("internal/util", "internal/app")) == "internal/util/log imports internal/app/api"
    # test imports only with tests=True
    pk = parse_golist(json.dumps([{"ImportPath": "m/a", "Imports": [], "TestImports": ["m/b"]}, {"ImportPath": "m/b"}]))
    assert Graph(pk, norm_config({"module": "m"})).edges["a"] == set() and Graph(pk, norm_config({"module": "m"}), True).edges["a"] == {"b"}
    # the module is found from the packages when the config has none; a foreign module is not mixed in
    assert Graph(parse_golist(fixture_text()), norm_config({})).module == MOD
    # cycles: a ring of 3, a 2-ring, a self loop (not a cycle at node grain), a long chain (no recursion limit)
    assert cycles({"a": {"b"}, "b": {"c"}, "c": {"a"}, "d": {"e"}, "e": {"d"}, "f": {"f"}, "g": set()}) == [["a", "b", "c"], ["d", "e"]]
    chain = {str(i): {str(i + 1)} for i in range(5000)}
    chain["5000"] = set()
    assert cycles(chain) == []
    chain["5000"] = {"0"}
    assert len(cycles(chain)[0]) == 5001
    assert g.cycles() == [["internal/cache", "internal/store"]]
    # layers: longest entry wins, a violation points UP, same layer is fine, unlisted nodes are not judged
    L = [["cmd"], ["internal/app", "internal/app/deep"], ["internal"]]
    assert layer_of("cmd/x", L) == 0 and layer_of("internal/app/deep/z", L) == 1 and layer_of("internal/zz", L) == 2 and layer_of("other", L) is None
    assert layer_of("cmdx", L) is None
    assert layer_violations(g, g_layers()) == [("internal/util", "internal/app", 3, 1)], layer_violations(g, g_layers())
    # config
    assert norm_config({}) == {"module": "", "grain": 2, "layers": []}
    for bad in ([], {"grain": 0}, {"grain": 7}, {"grain": True}, {"grain": {"a": "x"}}, {"module": 3}, {"layers": "x"}, {"layers": [["a", 1]]}, {"layers": [["a"], ["a"]]},
                {"layers": [["../a"]]}, {"layers": [[""]]}):
        try:
            norm_config(bad)
        except Fail:
            continue
        raise AssertionError("accepted: %r" % (bad,))
    assert norm_config({"module": "m/", "layers": [[" /a/ "]]}) == {"module": "m", "grain": 2, "layers": [["a"]]}
    with tempfile.TemporaryDirectory() as d:
        p = os.path.join(d, "profile.json")
        assert load_config(p) == norm_config({})
        open(p, "w").write("{")
        try:
            load_config(p)
            raise AssertionError("bad json accepted")
        except Fail:
            pass
        open(p, "w").write('{"module": "m"}' + " " * MAX_CONFIG)
        try:
            load_config(p)
            raise AssertionError("a huge config was read")
        except Fail:
            pass
        os.mkfifo(os.path.join(d, "fifo"))
        try:
            load_config(os.path.join(d, "fifo"))
            raise AssertionError("a fifo was read")
        except Fail:
            pass
    # the go call: local toolchain, no download, no -mod=mod, no go.work, whatever the caller's environment says
    seen, real, old = {}, subprocess.run, dict(os.environ)
    subprocess.run = lambda cmd, **kw: seen.update(kw, cmd=cmd) or subprocess.CompletedProcess(cmd, 0, b"{}", b"")
    os.environ.update(GOFLAGS="-mod=mod", GOTOOLCHAIN="auto", GOPROXY="https://example.invalid", GOWORK="/w")
    try:
        run_golist("x")
    finally:
        subprocess.run = real
        os.environ.clear()
        os.environ.update(old)
    assert seen["cmd"] == ["go", "list", "-json", "./..."] and seen["cwd"] == "x" and seen["timeout"], seen["cmd"]
    assert [seen["env"][k] for k in ("GOFLAGS", "GOTOOLCHAIN", "GOPROXY", "GOWORK")] == ["-mod=readonly", "local", "off", "off"]
    # clean and emit
    assert clean("a\x1b[0m\x00\x85\u202e\u200bz\n") == "a?[0m????z?"
    assert not _CTRL.search(clean("".join(chr(c) for c in list(range(32)) + list(range(127, 160)) + [0x202e, 0x2066, 0x200b, 0xfeff])))
    import io
    buf = io.StringIO()
    emit(["x" * 1000] + ["l"] * 500, buf)
    ls = buf.getvalue().splitlines()
    assert len(ls) == MAX_LINES + 1 and len(ls[0]) == MAX_LINE and ls[-1] == "... %d more lines" % (501 - MAX_LINES), (len(ls), ls[-1])
    print("_golist ok")


def g_layers():
    return norm_config(FIXTURE_CONFIG)["layers"]


if __name__ == "__main__" and sys.argv[1:] == ["--test"]:
    _test()
