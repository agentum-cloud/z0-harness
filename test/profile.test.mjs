import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmp } from "./_tmp.mjs";
import { PY312, fakeUv, brokenUv, realUv } from "./_uv.mjs";
import { install, update, uninstall, status, main, loadAssistants, parseModule } from "../bin/z0-harness.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.join(HERE, "fixtures/content");
const REAL = path.join(HERE, "../content");
const good = (cmd) => ({ stdout: "2.1.400 (Claude Code)\n", status: 0 });
const w = (p, t) => (fs.mkdirSync(path.dirname(p), { recursive: true }), fs.writeFileSync(p, t));
const rd = (p) => fs.readFileSync(p, "utf8");
const manifest = (t) => JSON.parse(rd(path.join(t, ".z0-harness/manifest.json")));
const tree = (d, rel = "") =>
  fs.readdirSync(path.join(d, rel), { withFileTypes: true }).flatMap((e) => {
    const r = rel ? `${rel}/${e.name}` : e.name;
    return e.isDirectory() ? [r + "/", ...tree(d, r)] : [r];
  });
const content = () => {
  const d = tmp();
  fs.cpSync(FIX, d, { recursive: true });
  return d;
};
// a project with a git index (so the push gate is laid), optionally with a go.mod
const proj = (gomod) => {
  const d = tmp();
  const g = (...a) => spawnSync("git", a, { cwd: d, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" } });
  g("init", "-q", "-b", "main");
  g("read-tree", "--empty");
  if (gomod !== undefined) w(path.join(d, "go.mod"), gomod);
  return d;
};
const run = (fn, target, o = {}) => {
  const L = [];
  const r = fn({ target, contentDir: FIX, run: good, log: (s) => L.push(s), ...o });
  return { ...r, L, text: L.join("\n") };
};
const BIN = ".z0-harness/profiles/go/bin/tool.py";
const TPL = "_z0-docs/templates/go/layers.tmpl";

test("go.mod: the go profile is laid, profile.json has the module and one default per key, the manifest lists the files but not profile.json", () => {
  const t = proj('// c\nmodule example.com/acme/app // trailing\n\ngo 1.22\n');
  const r = run(install, t, { gate: "bin/check" });
  assert.equal(r.ok, true, r.text);
  assert.match(r.text, /profile go: go\.mod found/);
  assert.equal(fs.statSync(path.join(t, BIN)).mode & 0o111, 0o111, "tools are executable");
  assert.equal(rd(path.join(t, TPL)), "// layers template\n");
  assert.deepEqual(JSON.parse(rd(path.join(t, "_z0-docs/profile.json"))), { module: "example.com/acme/app", gate: "bin/check", layers: [], grain: 2 });
  const m = manifest(t);
  assert.deepEqual(m.profiles, ["go"]);
  const paths = m.files.map((f) => f.path);
  assert.ok(paths.includes(BIN) && paths.includes(TPL) && !paths.includes("_z0-docs/profile.json"), paths.join());
  assert.ok(!paths.some((p) => p.includes("rust")), "only the chosen profile");
  assert.equal(run(status, t).ok, true, "status ok");
  assert.match(run(status, t).text, /profiles: go/);
});

test("no go.mod: nothing of the profile; a go.mod that is a directory or a link does not count", () => {
  const t = proj();
  assert.equal(run(install, t).ok, true);
  assert.deepEqual(manifest(t).profiles, []);
  assert.ok(!tree(t).some((p) => p.includes("profiles/") || p === "_z0-docs/profile.json" || p.includes("templates/go")), tree(t).join());
  const d = proj();
  fs.mkdirSync(path.join(d, "go.mod"));
  assert.equal(run(install, d).ok, true);
  assert.deepEqual(manifest(d).profiles, []);
  const l = proj();
  w(path.join(l, "real.mod"), "module x\n");
  fs.symlinkSync("real.mod", path.join(l, "go.mod"));
  assert.equal(run(install, l).ok, true);
  assert.deepEqual(manifest(l).profiles, []);
});

test("--profile go without go.mod; module is empty; a bad name is refused and nothing is written", async () => {
  const t = proj();
  const L = [];
  const rc = await main(["install", "-y", "--profile", "go", "--directory", t], { contentDir: FIX, run: good, log: (s) => L.push(s), err: (s) => L.push(s) });
  assert.equal(rc, 0, L.join("\n"));
  assert.equal(JSON.parse(rd(path.join(t, "_z0-docs/profile.json"))).module, "");
  assert.ok(fs.existsSync(path.join(t, BIN)));
  const two = proj();
  assert.equal(await main(["install", "-y", "--profile", "go,rust", "--directory", two], { contentDir: FIX, run: good, log: () => {}, err: () => {} }), 0);
  assert.deepEqual(manifest(two).profiles, ["go", "rust"]);
  assert.ok(fs.existsSync(path.join(two, ".z0-harness/profiles/rust/bin/r.py")));
  assert.match(run(status, two).text, /profiles: go, rust/);
  assert.equal(run(uninstall, two).ok, true);
  assert.ok(!fs.existsSync(path.join(two, ".z0-harness")), "the second profile's files are removed too");
  for (const bad of ["nope", "../x", "go,rust2", "GO", ""]) {
    const u = proj();
    const E = [];
    const code = await main(["install", "-y", "--profile", bad, "--directory", u], { contentDir: FIX, run: good, log: (s) => E.push(s), err: (s) => E.push(s) });
    if (bad === "") continue; // an empty name asks for nothing
    assert.equal(code, 1, `${bad}: ${E.join("\n")}`);
    assert.match(E.join("\n"), /unknown profile: .* \(available: go, rust\)/);
    assert.ok(!fs.existsSync(path.join(u, ".z0-harness")) && !fs.existsSync(path.join(u, "harness")), `${bad}: nothing written`);
  }
});

test("install twice = once; profile.json is never overwritten by install or update", () => {
  const t = proj("module example.com/m\n");
  run(install, t);
  const before = tree(t);
  const m1 = rd(path.join(t, ".z0-harness/manifest.json"));
  assert.equal(run(install, t).ok, true);
  assert.deepEqual(tree(t), before);
  assert.equal(rd(path.join(t, ".z0-harness/manifest.json")), m1);
  const mine = '{"module": "mine", "gate": "just ci", "layers": [["a"], ["b"]], "grain": 3}\n';
  w(path.join(t, "_z0-docs/profile.json"), mine);
  assert.equal(run(install, t, { gate: "other" }).ok, true);
  assert.equal(rd(path.join(t, "_z0-docs/profile.json")), mine);
  assert.equal(run(update, t).ok, true);
  assert.equal(rd(path.join(t, "_z0-docs/profile.json")), mine);
  assert.ok(!fs.existsSync(path.join(t, "_z0-docs/profile.json.new")));
  const r = run(uninstall, t);
  assert.equal(r.ok, true);
  assert.equal(rd(path.join(t, "_z0-docs/profile.json")), mine, "uninstall keeps the project's file");
});

test("update: a new kit version replaces an untouched tool, an edited one stays and the new copy is beside it; profiles come from the manifest", () => {
  const c = content();
  const t = proj("module m\n");
  run(install, t, { contentDir: c });
  const p = path.join(t, BIN);
  w(path.join(c, "profiles/go/bin/tool.py"), '#!/usr/bin/env python3\nprint("go tool v2")\n');
  w(path.join(c, "profiles/go/templates/layers.tmpl"), "// v2\n");
  fs.rmSync(path.join(t, "go.mod")); // the project no longer has go.mod: the manifest still says go
  const r = run(update, t, { contentDir: c });
  assert.equal(r.ok, true, r.text);
  assert.match(rd(p), /v2/);
  assert.equal(rd(path.join(t, TPL)), "// v2\n");
  w(p, "edited\n");
  w(path.join(c, "profiles/go/bin/tool.py"), '#!/usr/bin/env python3\nprint("go tool v3")\n');
  const r2 = run(update, t, { contentDir: c });
  assert.equal(r2.ok, false, "an engine file edited by the user is a CONFLICT, like a hook");
  assert.match(r2.text, /CONFLICT: .*tool\.py/);
  assert.equal(rd(p), "edited\n");
  assert.equal(run(status, t, { contentDir: c }).ok, false, "an edited tool is reported");
  // the user puts the old bytes back: the update replaces them; an edited template is the user's, kept, with the new copy beside it
  fs.writeFileSync(p, '#!/usr/bin/env python3\nprint("go tool v2")\n');
  w(path.join(t, TPL), "mine\n");
  w(path.join(c, "profiles/go/templates/layers.tmpl"), "// v3\n");
  const r3 = run(update, t, { contentDir: c });
  assert.equal(r3.ok, true, r3.text);
  assert.match(rd(p), /v3/);
  assert.equal(rd(path.join(t, TPL)), "mine\n");
  assert.equal(rd(path.join(t, TPL + ".new")), "// v3\n");
  // a tool the kit no longer ships is removed when untouched
  fs.rmSync(path.join(c, "profiles/go/bin/tool.py"));
  const r4 = run(update, t, { contentDir: c });
  assert.equal(r4.ok, true, r4.text);
  assert.ok(!fs.existsSync(p));
});

test("uninstall removes the profile's engine files and leaves _z0-docs/ (templates, profile.json); a file we did not write is a CONFLICT", () => {
  const t = proj("module m\n");
  run(install, t);
  const r = run(uninstall, t);
  assert.equal(r.ok, true, r.text);
  assert.ok(!fs.existsSync(path.join(t, ".z0-harness")), tree(t).join());
  assert.ok(fs.existsSync(path.join(t, TPL)) && fs.existsSync(path.join(t, "_z0-docs/profile.json")));
  const u = proj("module m\n");
  run(install, u);
  w(path.join(u, ".z0-harness/profiles/go/bin/evil.py"), "x");
  const s = run(status, u);
  assert.equal(s.ok, false);
  assert.match(s.text, /CONFLICT: .*evil\.py/);
  assert.equal(run(update, u).ok, false, "update refuses with a planted file");
  w(path.join(u, ".z0-harness/profiles/rust/bin/x.py"), "x");
  assert.match(run(status, u).text, /CONFLICT: .*rust/);
});

test("a manifest that names a profile with a path in it is refused; unknown profiles of a manifest are ignored", () => {
  const t = proj("module m\n");
  run(install, t);
  const mp = path.join(t, ".z0-harness/manifest.json");
  const m = JSON.parse(rd(mp));
  fs.writeFileSync(mp, JSON.stringify({ ...m, profiles: ["../x"] }));
  assert.throws(() => run(status, t), /"profiles" is malformed/);
  fs.writeFileSync(mp, JSON.stringify({ ...m, profiles: ["zzz"] }));
  assert.doesNotThrow(() => run(status, t));
  fs.writeFileSync(mp, JSON.stringify({ ...m, profiles: "go" }));
  assert.throws(() => run(uninstall, t), /"profiles" is malformed/);
});

test("only a non-enforced assistant: templates and profile.json are laid, the engine tools are not", () => {
  const t = proj("module m\n");
  const rows = loadAssistants();
  const other = rows.find((r) => r.hooks !== "enforced");
  if (!other) return;
  const r = run(install, t, { tools: [other.id], assistants: rows });
  assert.equal(r.ok, true, r.text);
  assert.ok(!fs.existsSync(path.join(t, BIN)) && fs.existsSync(path.join(t, TPL)) && fs.existsSync(path.join(t, "_z0-docs/profile.json")));
});

const hasGo = spawnSync("go", ["version"], { encoding: "utf8" }).status === 0;
test("the real go profile on a real tiny module (skipped without go): a layer violation and a cycle are found; the installed tools run", { skip: !hasGo && "go is not installed" }, () => {
  const t = proj("module example.com/tiny\n\ngo 1.21\n");
  w(path.join(t, "cmd/tool/main.go"), 'package main\n\nimport (\n\t"example.com/tiny/internal/app"\n\t"example.com/tiny/internal/store"\n)\n\nfunc main() { app.Run(); store.Get() }\n');
  w(path.join(t, "internal/app/app.go"), "package app\n\nimport \"example.com/tiny/internal/store\"\n\nfunc Run() { store.Get() }\n");
  w(path.join(t, "internal/store/s.go"), 'package store\n\nimport "example.com/tiny/internal/cache"\n\nfunc Get() { cache.Hit() }\n');
  w(path.join(t, "internal/cache/c.go"), "package cache\n\nfunc Hit() {}\n");
  w(path.join(t, "internal/cache/d/d.go"), 'package d\n\nimport "example.com/tiny/internal/store/x"\n\nfunc D() { x.X() }\n');
  w(path.join(t, "internal/store/x/x.go"), 'package x\n\nimport "example.com/tiny/internal/cache"\n\nfunc X() { cache.Hit() }\n');
  w(path.join(t, "internal/util/u.go"), 'package util\n\nimport "example.com/tiny/internal/app"\n\nfunc U() { app.Run() }\n');
  assert.equal(run(install, t, { contentDir: REAL }).ok, true);
  fs.writeFileSync(path.join(t, "_z0-docs/profile.json"), JSON.stringify({ module: "example.com/tiny", gate: "make check", layers: [["cmd"], ["internal/app"], ["internal/store", "internal/cache"], ["internal/util"]], grain: 2 }));
  const bin = path.join(t, ".z0-harness/profiles/go/bin");
  const env = { ...process.env, GOPROXY: "off" };
  const go = (tool, ...a) => spawnSync(PY312, ["-I", "-B", path.join(bin, tool), ...a], { cwd: t, encoding: "utf8", env });
  const l = go("import-layers");
  assert.equal(l.status, 1, l.stderr + l.stdout);
  assert.match(l.stdout, /LAYER VIOLATIONS \(1\)[^\n]*\n  internal\/util \(layer 4\) -> internal\/app \(layer 2\)/);
  assert.match(l.stdout, /IMPORT CYCLES \(1\)[^\n]*\n  internal\/cache <-> internal\/store/);
  // the template layer test, copied into the project, enforces the same rule with go test
  const tpl = path.join(t, "_z0-docs/templates/go/layers_test.go.tmpl");
  assert.ok(fs.existsSync(tpl));
  w(path.join(t, "internal/arch/layers_test.go"), rd(tpl));
  const gt = spawnSync("go", ["test", "./internal/arch"], { cwd: t, encoding: "utf8", env: { ...process.env, GOFLAGS: "-mod=readonly", GOPROXY: "off" } });
  assert.notEqual(gt.status, 0, gt.stdout);
  assert.match(gt.stdout, /internal\/util \(layer 4\) imports internal\/app \(layer 2\)/);
  assert.doesNotMatch(gt.stdout, /internal\/store \(layer/);
  assert.match(go("import-stability").stdout, /UNSTABLE DEPENDENCIES|import-stability: 5 nodes/);
  const d = go("dag-mermaid");
  assert.equal(d.status, 0);
  assert.match(d.stdout, /^flowchart TD\n/);
  assert.match(d.stdout, /-\.->/);
  const m = go("design-measure", "--top", "3");
  assert.equal(m.status, 0);
  assert.equal(m.stdout.trim().split("\n").length, 5, m.stdout);
});

test("go.mod module line: plain, quoted, backquoted, block, CRLF and comments are read; anything unclear is empty, never a wrong string", () => {
  const M = "example.com/acme/app";
  const read = [
    `module ${M}\n`, `module "${M}"\n`, `module \`${M}\`\n`, `module (\n\t${M}\n)\n`, `module(\n"${M}"\n)\n`, `module (\r\n\t// why\r\n\t\`${M}\` // c\r\n)\r\n`,
    `module ${M}\r\n\r\ngo 1.22\r\n`, `// module wrong\nmodule ${M} // module other\n`, `\ufeffmodule\t${M}\n`, `module"${M}"\n`, `module ${M}//c\n`,
    `go 1.22\nmodule ${M}\nrequire (\n\tx.org/y v1.0.0\n)\n`,
  ];
  for (const text of read) assert.equal(parseModule(text), M, JSON.stringify(text));
  const unsure = [
    "", "go 1.22\n", "// module x\n", "module\n", "module (\n)\n", "module (\n a\n b\n)\n", "module (\n a\n", "module a\nmodule b\n", 'module "a\n', "module `a\n",
    'module "a" b\n', "module a b\n", "module (a)\n", 'module "a\\tb"\n', 'module ""\n', "module `a b`\n", "modulex a\n", "module a;rm\n",
  ];
  for (const text of unsure) assert.equal(parseModule(text), "", JSON.stringify(text));
  // and the installer writes what was read
  for (const [text, want] of [[`module \`${M}\`\n`, M], [`module (\n\t${M}\n)\n`, M], ["module a b\n", ""]]) {
    const t = proj(text);
    assert.equal(run(install, t).ok, true);
    assert.equal(JSON.parse(rd(path.join(t, "_z0-docs/profile.json"))).module, want, text);
  }
});

test("the layer gates never pass without judging: template and import-layers agree (skipped without go); a new violation is not answered from go's cache", { skip: !hasGo && "go is not installed" }, () => {
  const t = tmp();
  w(path.join(t, "go.mod"), "module example.com/app\n\ngo 1.21\n");
  w(path.join(t, "internal/app/a.go"), "package app\n\nfunc A() {}\n");
  w(path.join(t, "internal/util/u.go"), "package util\n");
  w(path.join(t, "internal/arch/layers_test.go"), rd(path.join(REAL, "profiles/go/templates/layers_test.go.tmpl")));
  const profile = (c) => w(path.join(t, "_z0-docs/profile.json"), JSON.stringify(c));
  const good = { module: "example.com/app", layers: [["internal/app"], ["internal/util"]], grain: 2 };
  const env = { ...process.env, GOFLAGS: "-mod=readonly", GOPROXY: "off", GOWORK: "off" };
  const gotest = (...a) => spawnSync("go", ["test", ...a, "./internal/arch"], { cwd: t, encoding: "utf8", env });
  const tool = () => spawnSync(PY312, ["-I", "-B", path.join(REAL, "profiles/go/bin/import-layers")], { cwd: t, encoding: "utf8", env });
  // go caches a result only when the files it saw are older than a few seconds: age the tree
  const old = new Date(Date.now() - 3600e3);
  const age = () => [...tree(t), ""].forEach((p) => fs.utimesSync(path.join(t, p), old, old));
  profile(good);
  age();
  assert.equal(gotest().status, 0);
  assert.match(gotest().stdout, /\(cached\)/, "the cache is live, so the next check means something");
  w(path.join(t, "internal/util/u.go"), 'package util\n\nimport "example.com/app/internal/app"\n\nfunc U() { app.A() }\n');
  const hit = gotest();
  assert.notEqual(hit.status, 0, hit.stdout);
  assert.match(hit.stdout, /internal\/util \(layer 2\) imports internal\/app \(layer 1\)/);
  assert.equal(tool().status, 1);
  const vacuous = [
    [{ ...good, module: "example.com/renamed" }, /example\.com\/renamed.*go list reports module "?example\.com\/app\b/s],
    [{ module: "example.com/renamed", layers: [] }, /example\.com\/renamed.*go list reports module "?example\.com\/app\b/s],
    [{ ...good, module: "" }, /module is empty/],
    [{ layers: good.layers }, /module is empty/],
    [{ ...good, layers: [["nope"], ["internal/ap"]] }, /no entry of layers/],
    [{ ...good, layers: [["internal/app/deeper"]] }, /no entry of layers/],
    [{ ...good, layers: [[]] }, /no entry of layers/],
  ];
  for (const [cfg, words] of vacuous) {
    profile(cfg);
    const g = gotest("-count=1");
    assert.notEqual(g.status, 0, JSON.stringify(cfg) + g.stdout);
    assert.match(g.stdout, words);
    const p = tool();
    assert.equal(p.status, 2, JSON.stringify(cfg) + p.stdout + p.stderr);
    assert.match(p.stderr, words);
  }
  // the installer's default `layers: []` passes in both and says that no layer was judged
  profile({ ...good, layers: [] });
  const e = gotest("-count=1", "-v");
  assert.equal(e.status, 0, e.stdout);
  assert.match(e.stdout, /layers is empty, so this test judged nothing/);
  const pe = tool();
  assert.equal(pe.status, 0, pe.stderr);
  assert.match(pe.stdout, /no layers in _z0-docs\/profile\.json: only cycles are checked/);
  // a trailing slash on the module is the same module
  profile({ ...good, module: "example.com/app/", layers: [["internal/util"], ["internal/app"]] });
  assert.equal(gotest("-count=1").status, 0);
  assert.equal(tool().status, 0);
});
