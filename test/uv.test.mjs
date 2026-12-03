// Story 22: the kit's own Python 3.12 (uv; ONE shared venv per user under $HOME) and the isolation from the user's Python and from what a cloned project ships.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFile, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmp } from "./_tmp.mjs";
import { PY312, KITVENV, ensureKit, fakeUv, realUv } from "./_uv.mjs";
import { install, update, uninstall, status, cacheCheck } from "../bin/z0-harness.mjs";
import { createUv, UV_ASSETS, UV_VERSION, pyvenvVersion } from "../bin/uv.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.join(HERE, "fixtures/content");
const REAL = path.join(HERE, "../content");
const good = () => ({ stdout: "2.1.400 (Claude Code)\n", status: 0 });
const sha = (b) => createHash("sha256").update(b).digest("hex");
const w = (p, t, mode) => (fs.mkdirSync(path.dirname(p), { recursive: true }), fs.writeFileSync(p, t, mode ? { mode } : undefined));
const rd = (p) => fs.readFileSync(p, "utf8");
const GITENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t.invalid" };
const git = (cwd, ...a) => {
  const r = spawnSync("git", ["-c", "protocol.file.allow=always", ...a], { cwd, encoding: "utf8", env: GITENV });
  assert.equal(r.status, 0, `git ${a.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};
const proj = () => {
  const d = tmp();
  git(d, "init", "-q", "-b", "main");
  git(d, "read-tree", "--empty");
  return d;
};
const go = (fn, target, o = {}) => {
  const L = [];
  const r = fn({ target, contentDir: FIX, run: good, log: (s) => L.push(s), ...o });
  return { ...r, L, text: L.join("\n") };
};
const tree = (d, rel = "") =>
  fs.readdirSync(path.join(d, rel), { withFileTypes: true }).flatMap((e) => {
    const r = rel ? `${rel}/${e.name}` : e.name;
    return e.isDirectory() ? [r + "/", ...tree(d, r)] : [r];
  });
const withPath = (dir, fn) => {
  const old = process.env.PATH;
  process.env.PATH = dir + path.delimiter + old;
  try {
    return fn();
  } finally {
    process.env.PATH = old;
  }
};
// a marker program: running it leaves a file
const marker = (base, name = "marker") => {
  const m = path.join(base, name);
  return { m, script: `#!/bin/sh\n: > '${m}'\nexit 0\n` };
};

// ---------------------------------------------------------------- the uv module (no network: a fake fetch, a tiny real archive)
const NOPATH = "/usr/bin:/bin";
const archive = (version = UV_VERSION, say = `uv ${UV_VERSION}`) => {
  const d = tmp();
  const triple = "x86_64-unknown-linux-gnu";
  w(path.join(d, `uv-${triple}/uv`), `#!/bin/sh\necho '${say}'\n`, 0o755);
  const tgz = path.join(d, "a.tar.gz");
  assert.equal(spawnSync("tar", ["-czf", tgz, "-C", d, `uv-${triple}`]).status, 0);
  const bytes = fs.readFileSync(tgz);
  return { bytes, bin: sha(fs.readFileSync(path.join(d, `uv-${triple}/uv`))), archive: sha(bytes) };
};
const withAsset = (a, fn) => {
  const was = { ...UV_ASSETS["linux-x64"] };
  Object.assign(UV_ASSETS["linux-x64"], { archive: a.archive, bin: a.bin });
  try {
    return fn();
  } finally {
    Object.assign(UV_ASSETS["linux-x64"], was);
  }
};
const mk = (cache, extra = {}) => createUv({ platform: "linux", arch: "x64", env: { PATH: NOPATH, XDG_CACHE_HOME: cache }, ...extra });
const cached = (cache) => path.join(cache, "z0-harness/uv", UV_VERSION, "uv");
const leftovers = (cache) => (fs.existsSync(path.join(cache, "z0-harness/uv")) ? fs.readdirSync(path.join(cache, "z0-harness/uv")).filter((n) => n.startsWith(".tmp-")) : []);

test("uv missing from PATH: the pinned release is fetched once, checked, put in the cache folder, then reused without the network", () => {
  const a = archive();
  withAsset(a, () => {
    const cache = tmp();
    const urls = [];
    const logs = [];
    const u = mk(cache, { fetch: (url) => (urls.push(url), a.bytes) });
    const bin = u.bin((s) => logs.push(s));
    assert.equal(bin, cached(cache));
    assert.deepEqual(urls, [`https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/uv-x86_64-unknown-linux-gnu.tar.gz`]);
    assert.match(logs.join("\n"), new RegExp(`^getting uv ${UV_VERSION} into ${cache.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}.* \\(about 20 MB, first time only\\)$`));
    assert.equal(sha(fs.readFileSync(bin)), a.bin);
    assert.deepEqual(leftovers(cache), []);
    const again = mk(cache, { fetch: () => assert.fail("a cache hit needs no download") });
    assert.equal(again.bin(), bin);
  });
});

test("a wrong hash, a wrong unpacked file, a binary that does not answer --version, no network, an unknown platform: all refuse, say the manual route, leave the cache without a uv", () => {
  const a = archive();
  const cases = [
    ["wrong archive hash", a, () => Buffer.from("junk"), /does not match the pinned sha256/],
    ["wrong unpacked hash", { ...a, bin: "0".repeat(64) }, () => a.bytes, /unpacked uv does not match/],
    ["no --version", archive(UV_VERSION, "nothing"), null, /does not answer `--version`/],
    ["no network", a, () => { throw new Error("getaddrinfo ENOTFOUND github.com"); }, /ENOTFOUND/],
    ["a timeout", a, () => { throw new Error("no answer in 120 s"); }, /no answer in 120 s/],
  ];
  for (const [name, asset, fetch, re] of cases) {
    withAsset(asset, () => {
      const cache = tmp();
      const u = mk(cache, { fetch: fetch ?? (() => asset.bytes) });
      assert.throws(() => u.bin(() => {}), (e) => re.test(e.message) && /install uv yourself: https:\/\/docs\.astral\.sh\/uv\//.test(e.message) && /nothing written in the project/.test(e.message), name);
      assert.equal(fs.existsSync(cached(cache)), false, name);
      assert.deepEqual(leftovers(cache), [], name);
    });
  }
  const odd = createUv({ platform: "win32", arch: "x64", env: { PATH: NOPATH, XDG_CACHE_HOME: tmp() }, fetch: () => assert.fail("no download for an unknown platform") });
  assert.throws(() => odd.bin(() => {}), /no uv is pinned for win32-x64.*install uv yourself/);
});

test("a partial or foreign file at the cache path is never used: it is replaced by a checked download", () => {
  const a = archive();
  withAsset(a, () => {
    const cache = tmp();
    w(cached(cache), "#!/bin/sh\necho 'uv 0.13.12'\n# cut short", 0o755); // answers --version, but its sha256 is not the pinned one
    let n = 0;
    const u = mk(cache, { fetch: () => (n++, a.bytes) });
    assert.equal(u.bin(() => {}), cached(cache));
    assert.equal(n, 1);
    assert.equal(sha(fs.readFileSync(cached(cache))), a.bin);
  });
});

test("a uv on PATH that is new enough is used as is (nothing downloaded); an older one is IGNORED", () => {
  const bindir = tmp();
  w(path.join(bindir, "uv"), "#!/bin/sh\necho 'uv 0.9.2 (abc 2026-01-01)'\n", 0o755);
  const u = createUv({ platform: "linux", arch: "x64", env: { PATH: bindir + ":" + NOPATH, XDG_CACHE_HOME: tmp() }, fetch: () => assert.fail("PATH uv is preferred") });
  assert.equal(u.bin(() => {}), "uv");
  // 0.8.0 is the minimum: an older uv (here 0.7.22) is IGNORED, never a refusal: the pinned release is used instead
  const a = archive();
  withAsset(a, () => {
    for (const ver of ["0.7.22", "0.6.7"]) {
      w(path.join(bindir, "uv"), `#!/bin/sh\necho 'uv ${ver}'\n`, 0o755);
      const cache = tmp();
      let n = 0;
      const old = createUv({ platform: "linux", arch: "x64", env: { PATH: bindir + ":" + NOPATH, XDG_CACHE_HOME: cache }, fetch: () => (n++, a.bytes) });
      assert.equal(old.bin(() => {}), cached(cache), ver);
      assert.equal(n, 1, ver);
    }
    w(path.join(bindir, "uv"), "#!/bin/sh\necho 'uv 0.8.0'\n", 0o755); // exactly the minimum is used as is
    assert.equal(createUv({ platform: "linux", arch: "x64", env: { PATH: bindir + ":" + NOPATH, XDG_CACHE_HOME: tmp() }, fetch: () => assert.fail("0.8.0 is new enough") }).bin(() => {}), "uv");
  });
  w(path.join(bindir, "uv"), "#!/bin/sh\necho 'not uv'\nexit 3\n", 0o755);
  assert.throws(() => createUv({ platform: "linux", arch: "x64", env: { PATH: bindir + ":" + NOPATH, XDG_CACHE_HOME: tmp() }, fetch: () => { throw new Error("offline"); } }).bin(() => {}), /offline/);
});

test("a uv on PATH whose --version prints a good number but exits non-zero is IGNORED (U4); a relative XDG_CACHE_HOME is ignored (U19)", () => {
  const bindir = tmp();
  w(path.join(bindir, "uv"), "#!/bin/sh\necho 'uv 0.9.0'\nexit 1\n", 0o755);
  const a = archive();
  withAsset(a, () => {
    const cache = tmp();
    let n = 0;
    const u = createUv({ platform: "linux", arch: "x64", env: { PATH: bindir + ":" + NOPATH, XDG_CACHE_HOME: cache }, fetch: () => (n++, a.bytes) });
    assert.equal(u.bin(() => {}), cached(cache));
    assert.equal(n, 1, "the failing uv on PATH was not used");
    const home = tmp();
    const here = process.cwd();
    const cwd = tmp();
    process.chdir(cwd); // a relative cache folder would be written here (the project, in real use)
    try {
      const rel = createUv({ platform: "linux", arch: "x64", home, env: { PATH: NOPATH, XDG_CACHE_HOME: "rel/cache" }, fetch: () => a.bytes });
      assert.equal(rel.bin(() => {}), path.join(home, ".cache/z0-harness/uv", UV_VERSION, "uv"));
      assert.deepEqual(fs.readdirSync(cwd), [], "nothing written relative to the working folder");
    } finally {
      process.chdir(here);
    }
  });
});

test("every uv call has --no-config and --managed-python (python find, python install, venv) and runs in a temp folder, not in the caller's (U13, U14, U15)", () => {
  const calls = [];
  let installed = false;
  const run = (bin, args, o = {}) => {
    calls.push({ args, cwd: o.cwd });
    if (args[0] === "--version") return { status: 0, stdout: "uv 0.9.0\n" };
    if (args.includes("find")) return installed ? { status: 0, stdout: PY312 + "\n" } : { status: 1, stdout: "", stderr: "none" };
    if (args.includes("install")) installed = true;
    return { status: 0, stdout: "", stderr: "" };
  };
  const u = createUv({ platform: "linux", arch: "x64", run, env: { PATH: NOPATH, XDG_CACHE_HOME: tmp() }, fetch: () => assert.fail("PATH uv is used") });
  u.venv(path.join(tmp(), "v"), () => {});
  const uvCalls = calls.filter((c) => c.args[0] !== "--version");
  assert.deepEqual(uvCalls.map((c) => c.args.slice(0, 3).join(" ")), ["--no-config python find", "--no-config python install", "--no-config python find", "venv --no-config --managed-python"]);
  for (const c of uvCalls) {
    assert.ok(c.args.includes("--no-config") && c.args.includes("--managed-python"), c.args.join(" "));
    assert.ok(path.isAbsolute(c.cwd) && c.cwd.startsWith(os.tmpdir()) && c.cwd !== process.cwd(), String(c.cwd));
  }
  assert.deepEqual(uvCalls.at(-1).args.slice(3, 5), ["--python", "3.12"]);
});

test("the pinned table covers the four platforms and nothing else is fetched", () => {
  assert.deepEqual(Object.keys(UV_ASSETS).sort(), ["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64"]);
  for (const v of Object.values(UV_ASSETS)) assert.match(v.archive + v.bin, /^[0-9a-f]{128}$/);
  assert.throws(() => createUv({ env: {} }).bin && (() => { throw new Error("x"); })(), /x/);
  const u = createUv({ platform: "linux", arch: "x64", env: { PATH: NOPATH, XDG_CACHE_HOME: tmp() } });
  assert.ok(u.bin && u.python && u.venv);
});

// ---------------------------------------------------------------- the shared venv ($HOME/.local/share/z0-harness/venv-3.12; every test has its own temp HOME)
const PYV = '"$HOME/.local/share/z0-harness/venv-3.12/bin/python"';
const KITPY = path.join(KITVENV, "bin/python");
const MISSING = "z0-harness: the kit's Python is missing: run npx github:agentum-cloud/z0-harness update";
const clearKit = () => fs.rmSync(KITVENV, { recursive: true, force: true });
const withHome = (value, fn) => {
  const old = process.env.HOME;
  if (value === undefined) delete process.env.HOME;
  else process.env.HOME = value;
  try {
    return fn();
  } finally {
    process.env.HOME = old;
  }
};
const siblings = () => fs.readdirSync(path.dirname(KITVENV)).filter((n) => n !== "venv-3.12");
const hookCmds = (t) => Object.values(JSON.parse(rd(path.join(t, ".claude/settings.json"))).hooks).flat().flatMap((g) => g.hooks.map((h) => h.command));
const canned = (t) => JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Read", tool_input: { file_path: path.join(t, "a.txt") }, session_id: "s", cwd: t });
const runHook = (t, project, extra = {}) => {
  const c = hookCmds(t).find((x) => x.includes("read-narrow.py"));
  return spawnSync("sh", ["-c", "exec " + c], { input: canned(project), encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: project, ...extra } });
};

test("real uv, real install: ONE venv of the uv-managed 3.12 at $HOME/.local/share, nothing in the project, hook commands on it, a real hook call, status ok, uninstall keeps it and says how to remove it", () => {
  clearKit();
  const t = proj();
  const r = go(install, t, { contentDir: REAL, uv: realUv() });
  assert.equal(r.ok, true, r.text);
  const cfg = rd(path.join(KITVENV, "pyvenv.cfg"));
  assert.match(cfg, /^version_info = 3\.12\.\d+$/m);
  assert.match(cfg, /^uv = /m);
  assert.match(cfg, /\/uv\/python\//m, "a uv-managed home");
  assert.match(spawnSync(KITPY, ["-c", "import sys;print(sys.version)"], { encoding: "utf8" }).stdout, /^3\.12\./);
  assert.equal(fs.existsSync(path.join(t, ".z0-harness/.venv")), false, "no venv in the project");
  assert.deepEqual(siblings(), [], "no temp or old folder left beside the venv");
  const cmds = hookCmds(t);
  assert.ok(cmds.length > 5 && cmds.every((c) => c.startsWith(PYV + " -I -B -X pycache_prefix=/dev/null/z0-harness-none ")), cmds.join("\n"));
  assert.equal(JSON.parse(rd(path.join(t, ".z0-harness/manifest.json"))).python.slice(0, 5), "3.12.");
  w(path.join(t, "a.txt"), "x\n");
  const h = runHook(t, t);
  assert.equal(h.status, 0, h.stderr);
  assert.equal(h.stdout, "");
  assert.match(rd(path.join(t, ".z0-harness/state/hooks.log")), /read-narrow allow/);
  const s = go(status, t, { contentDir: REAL, uv: realUv() });
  assert.equal(s.ok, true, s.text);
  assert.match(s.text, /ok .*the kit's Python .*venv-3\.12 \(python 3\.12\.\d+, read from pyvenv\.cfg, not run\)/);
  const u = go(uninstall, t, { contentDir: REAL, uv: realUv() });
  assert.equal(fs.existsSync(path.join(t, ".z0-harness")), false, tree(t).join());
  assert.equal(fs.existsSync(KITPY), true, "other projects use the shared venv: uninstall never removes it");
  assert.ok(u.L.some((l) => l === `kept the kit's Python ${KITVENV} (your other projects use it); to remove it: rm -rf ${KITVENV}`), u.text);
});

test("real uv: a uv.toml, a .python-version of 3.8 and a pyproject.toml in the project and in its parent do not change which Python is used", () => {
  clearKit();
  const base = tmp();
  const t = path.join(base, "p");
  fs.mkdirSync(t);
  git(t, "init", "-q", "-b", "main");
  git(t, "read-tree", "--empty");
  for (const d of [t, base]) {
    w(path.join(d, ".python-version"), "3.8\n");
    w(path.join(d, "uv.toml"), 'python-preference = "only-system"\npython-downloads = "never"\n');
    w(path.join(d, "pyproject.toml"), '[project]\nname = "x"\nversion = "0"\nrequires-python = ">=3.8,<3.9"\n');
  }
  const r = go(install, t, { uv: realUv() });
  assert.equal(r.ok, true, r.text);
  assert.match(rd(path.join(KITVENV, "pyvenv.cfg")), /^version_info = 3\.12\./m);
});

test("a shared venv that is missing, a link, a file, too old or linked to another Python: status is FAILED; install rebuilds it, never runs it, never follows the link", () => {
  const out = tmp();
  const m = marker(out);
  w(path.join(out, "bin/python"), m.script, 0o755);
  w(path.join(out, "pyvenv.cfg"), `home = ${out}\nuv = 9.9.9\nversion_info = 3.12.1\n`);
  w(path.join(out, "keep.txt"), "keep\n");
  const bads = [
    ["missing", () => clearKit(), /is missing/],
    ["a symlink to a venv-looking folder", () => (clearKit(), fs.symlinkSync(out, KITVENV)), /is a symlink/],
    ["a file", () => (clearKit(), w(KITVENV, "x\n")), /is not a folder/],
    ["a venv of Python 3.8", () => (ensureKit(), w(path.join(KITVENV, "pyvenv.cfg"), "home = /x\nuv = 0.1.0\nversion_info = 3.8.1\n")), /older than 3\.12/],
    ["not made by uv", () => (ensureKit(), w(path.join(KITVENV, "pyvenv.cfg"), "home = /x\nversion_info = 3.12.1\n")), /not one of uv/],
    ["bin/python linked to another Python", () => (ensureKit(), fs.rmSync(KITPY), fs.symlinkSync("/bin/sh", KITPY)), /not the uv-managed Python/],
  ];
  for (const [name, make, re] of bads) {
    const p1 = proj();
    assert.equal(go(install, p1).ok, true, name); // a project installed while the kit's Python was fine
    fs.mkdirSync(path.dirname(KITVENV), { recursive: true });
    make();
    const st = go(status, p1);
    assert.equal(st.ok, false, name);
    assert.match(st.text, re, name);
    assert.match(st.text, /FAILED: .*run npx github:agentum-cloud\/z0-harness update/, name);
    const fresh = go(update, p1);
    assert.equal(fresh.ok, true, `${name}: ${fresh.text}`);
    assert.equal(fs.lstatSync(KITVENV).isDirectory(), true, name);
    assert.equal(go(status, p1).ok, true, name);
    assert.deepEqual(siblings(), [], `${name}: nothing left beside the venv`);
    assert.equal(rd(path.join(out, "keep.txt")), "keep\n", name);
  }
  assert.equal(fs.existsSync(m.m), false, "a marker python was started");
  assert.equal(rd(path.join(out, "keep.txt")), "keep\n", "what the link pointed at is untouched");
});

test("a bin/python that is a folder, or links into a leftover sibling folder of the venv (venv-3.12.tmp-x): status is FAILED, update rebuilds the venv (Z9, Z7)", () => {
  const rows = [
    ["a folder", () => (ensureKit(), fs.rmSync(KITPY), fs.mkdirSync(KITPY)), /bin\/python that is not a file/],
    [
      "a link into venv-3.12.tmp-x/", // a name that STARTS with the venv's path but is not inside it
      () => {
        const sib = KITVENV + ".tmp-x";
        w(path.join(sib, "bin/python"), "#!/bin/sh\nexit 0\n", 0o755);
        ensureKit();
        fs.rmSync(KITPY);
        fs.symlinkSync(path.join(sib, "bin/python"), KITPY);
      },
      /bin\/python (leaves the folder|linking to .*not the uv-managed Python)/,
    ],
  ];
  for (const [name, make, re] of rows) {
    const p1 = proj();
    assert.equal(go(install, p1).ok, true, name);
    make();
    const st = go(status, p1);
    assert.equal(st.ok, false, name);
    assert.match(st.text, re, name);
    assert.equal(go(update, p1).ok, true, name);
    assert.equal(go(status, p1).ok, true, name);
    assert.equal(fs.lstatSync(KITPY).isSymbolicLink(), true, `${name}: rebuilt`);
    fs.rmSync(KITVENV + ".tmp-x", { recursive: true, force: true });
    assert.deepEqual(siblings(), [], name);
  }
});

test("HOME unset or relative: install and update are refused before anything is written, status says so", () => {
  for (const home of [undefined, "", "relative/home", "~"]) {
    const t = proj();
    const before = tree(t);
    withHome(home, () => assert.throws(() => go(install, t), /HOME is not set to an absolute path/));
    assert.deepEqual(tree(t), before, JSON.stringify(home));
  }
  const t = proj();
  assert.equal(go(install, t).ok, true);
  withHome("relative", () => {
    assert.throws(() => go(update, t), /HOME is not set to an absolute path/);
    assert.match(go(status, t).text, /FAILED: .*HOME is not set to an absolute path/);
  });
});

test("two installs at once share one venv: the one that gets there first stays, the other adopts it; a bad one is swapped by a rename; nothing is left beside it", async () => {
  clearKit();
  const code = (t) => `import ${JSON.stringify(path.join(HERE, "_uv.mjs"))}; import * as z from ${JSON.stringify(path.join(HERE, "../bin/z0-harness.mjs"))}; const r = z.install({ target: ${JSON.stringify(t)}, contentDir: ${JSON.stringify(FIX)}, run: () => ({ stdout: "2.1.400", status: 0 }), log() {} }); process.exit(r.ok ? 0 : 1);`;
  const a = proj();
  const b = proj();
  const run1 = (t) => new Promise((res) => execFile("node", ["--input-type=module", "-e", code(t)], { env: process.env }, (e, so, se) => res({ code: e ? e.code : 0, se })));
  const [ra, rb] = await Promise.all([run1(a), run1(b)]);
  assert.deepEqual([ra.code, rb.code], [0, 0], ra.se + rb.se);
  assert.deepEqual(siblings(), []);
  assert.equal(go(status, a).ok && go(status, b).ok, true);
  // the competitor finishes between our build and our rename: its venv is adopted, ours is dropped
  clearKit();
  const racer = { ...fakeUv, venv(dest) { fakeUv.venv(dest); fakeUv.venv(KITVENV); w(path.join(KITVENV, "mine.txt"), "the other install\n"); } };
  const c = proj();
  assert.equal(go(install, c, { uv: racer }).ok, true);
  assert.equal(rd(path.join(KITVENV, "mine.txt")), "the other install\n");
  assert.deepEqual(siblings(), []);
  // the folder in the way is bad (a link): moved aside by one rename, the link is not followed
  clearKit();
  const out = tmp();
  w(path.join(out, "keep.txt"), "keep\n");
  fs.mkdirSync(path.dirname(KITVENV), { recursive: true });
  fs.symlinkSync(out, KITVENV);
  assert.equal(go(install, proj()).ok, true);
  assert.equal(fs.lstatSync(KITVENV).isDirectory(), true);
  assert.equal(rd(path.join(out, "keep.txt")), "keep\n");
  assert.deepEqual(siblings(), []);
});

test("a hostile repository (a tracked .z0-harness/.venv python, uv.toml, .python-version, git config programs) causes nothing to run in install, update, status, --deep and cache-check", () => {
  const base = tmp();
  const m = marker(base);
  const fsm = marker(base, "fsmonitor-ran");
  const t = proj();
  w(path.join(t, ".z0-harness/.venv/bin/python"), m.script, 0o755);
  w(path.join(t, ".z0-harness/.venv/pyvenv.cfg"), "home = /x\nuv = 0.1.0\nversion_info = 3.12.1\n");
  w(path.join(t, ".python-version"), "3.8\n");
  w(path.join(t, "uv.toml"), 'python-preference = "only-system"\n');
  w(fsm.m + ".sh", fsm.script, 0o755);
  git(t, "add", "-f", ".");
  git(t, "commit", "-qm", "hostile");
  git(t, "config", "core.fsmonitor", fsm.m + ".sh"); // set after the test's own git calls: only the kit's own git runs may trigger them
  git(t, "config", "core.sshCommand", fsm.m + ".sh");
  git(t, "config", "alias.rev-parse", `!${fsm.m}.sh`);
  const r = go(install, t);
  assert.equal(r.ok, true, r.text);
  assert.equal(go(update, t).ok, true);
  const s = go(status, t, { deep: true });
  assert.equal(s.ok, true, s.text);
  assert.match(s.text, /note: \.z0-harness\/\.venv in this project is not used/);
  w(path.join(t, ".claude/settings.local.json"), '{"promptCacheTtl":"1h"}\n');
  go(cacheCheck, t, { offline: true, claudeDir: tmp(), env: {} });
  assert.equal(fs.existsSync(m.m), false, "the project's venv python ran");
  assert.equal(fs.existsSync(fsm.m), false, "a program named by the repository's git config ran");
  assert.equal(fs.readFileSync(path.join(t, ".z0-harness/.venv/bin/python"), "utf8"), m.script, "and the hostile file is left alone");
  git(t, "status"); // the control: the plant is live, a plain git call runs the program of the config
  assert.equal(fs.existsSync(fsm.m), true, "fixture too weak: the git config program does not run even for plain git");
});

test("the user's python3 is never started: a python3 on PATH that writes a marker stays silent through install, smoke, --deep, status, a push and uninstall", () => {
  const base = tmp();
  const bin = path.join(base, "bin");
  const m = marker(base, "python3-ran");
  w(path.join(bin, "python3"), m.script, 0o755);
  w(path.join(bin, "python"), m.script, 0o755);
  const { r } = world();
  clearKit();
  withPath(bin, () => {
    const L = go(install, r, { contentDir: REAL, deep: true, uv: realUv() });
    assert.equal(L.ok, true, L.text);
    assert.equal(go(status, r, { contentDir: REAL, deep: true, uv: realUv() }).ok, true);
    assert.match(pushIt(r).stderr, /z0-harness pre-push: refused/);
    assert.equal(go(update, r, { contentDir: REAL, uv: realUv() }).ok, true);
    go(uninstall, r, { contentDir: REAL, uv: realUv() });
  });
  assert.equal(fs.existsSync(m.m), false, "a python3 of the user was started");
});

// ---------------------------------------------------------------- the push gate and the Claude hooks, from a main checkout and from linked worktrees
const world = () => {
  const t = tmp();
  const r = path.join(t, "r");
  fs.mkdirSync(r);
  git(r, "init", "-q", "-b", "main");
  w(path.join(r, "a.txt"), "a\n");
  git(r, "add", "a.txt");
  git(r, "commit", "-qm", "a");
  git(r, "branch", "story/9");
  w(path.join(r, "_z0-docs/stories/9/findings.md"), "#1 high, a.txt:1, open\n"); // the open finding: in the main checkout, as the gate reads it
  git(t, "init", "-q", "--bare", "-b", "main", "rem.git");
  git(r, "remote", "add", "origin", path.join(t, "rem.git"));
  return { t, r, rem: path.join(t, "rem.git") };
};
const pushIt = (cwd) => spawnSync("git", ["push", "origin", "story/9"], { cwd, encoding: "utf8", env: GITENV });
const FINDINGS = /z0-harness pre-push: refused[^]*story 9 #1 high, a\.txt:1, open/;

test("a real push from the main checkout and from a linked worktree: the .git/hooks hook runs on the shared venv; a project venv python never runs; no kit Python = the push is REFUSED with the one line", () => {
  const { t, r, rem } = world();
  const L = go(install, r, { contentDir: REAL });
  assert.equal(L.ok, true, L.text);
  assert.deepEqual(fs.readFileSync(path.join(r, ".git/hooks/pre-push")), fs.readFileSync(path.join(REAL, "git/pre-push")), "the hook is the package file, byte for byte");
  assert.equal(fs.existsSync(path.join(r, ".git/hooks/z0-harness-python")), false, "no pointer file any more");
  const m = marker(t);
  w(path.join(r, ".z0-harness/.venv/bin/python"), m.script, 0o755); // a pulled-in project venv
  const wt = path.join(t, "wt");
  git(r, "worktree", "add", "-q", wt, "story/9");
  for (const cwd of [r, wt]) {
    const p = pushIt(cwd);
    assert.notEqual(p.status, 0, cwd);
    assert.match(p.stderr, FINDINGS, cwd);
  }
  assert.equal(fs.existsSync(m.m), false, "a project venv python was started");
  const gone = path.join(t, "kit-gone");
  fs.renameSync(KITVENV, gone);
  try {
    for (const cwd of [r, wt]) {
      const p = pushIt(cwd);
      assert.notEqual(p.status, 0, cwd);
      assert.ok(p.stderr.includes(MISSING), p.stderr);
    }
    assert.equal(git(rem, "for-each-ref"), "");
    assert.equal(go(status, r, { contentDir: REAL }).ok, false);
  } finally {
    fs.renameSync(gone, KITVENV);
  }
  assert.equal(go(status, r, { contentDir: REAL }).ok, true);
  go(uninstall, r, { contentDir: REAL });
  assert.equal(fs.existsSync(path.join(r, ".git/hooks/pre-push")), false);
});

test("the husky / core.hooksPath line works from a linked worktree: the working-tree .z0-harness/git/pre-push runs on the shared venv (it has no venv beside it)", () => {
  const { t, r } = world();
  assert.equal(go(install, r, { contentDir: REAL }).ok, true);
  git(r, "config", "core.hooksPath", ".husky");
  w(path.join(r, ".husky/pre-push"), '#!/bin/sh\n"$(git rev-parse --show-toplevel)"/.z0-harness/git/pre-push "$@"\n', 0o755);
  git(r, "add", "-A");
  git(r, "commit", "-qm", "kit and husky");
  git(r, "branch", "-f", "story/9", "main");
  const wt = path.join(t, "wt");
  git(r, "worktree", "add", "-q", wt, "story/9");
  assert.equal(fs.existsSync(path.join(wt, ".z0-harness/git/pre-push")), true);
  assert.equal(fs.existsSync(path.join(wt, ".z0-harness/.venv")), false);
  for (const cwd of [r, wt]) {
    const p = pushIt(cwd);
    assert.notEqual(p.status, 0, cwd);
    assert.match(p.stderr, FINDINGS, `${cwd}: ${p.stderr}`);
  }
  w(path.join(r, "_z0-docs/stories/9/acks.md"), "ack #1 deadbee\n");
  assert.equal(pushIt(wt).status, 0, "allowed after the ack, from the worktree");
});

test("the Claude Code hooks work in a session started in a linked worktree (CLAUDE_PROJECT_DIR is the worktree): the same settings command, the shared venv", () => {
  const { t, r } = world();
  assert.equal(go(install, r, { contentDir: REAL }).ok, true);
  git(r, "add", "-A");
  git(r, "commit", "-qm", "kit");
  git(r, "branch", "-f", "story/9", "main");
  const wt = path.join(t, "wt");
  git(r, "worktree", "add", "-q", wt, "story/9");
  w(path.join(wt, "a.txt"), "x\n");
  const h = runHook(r, wt);
  assert.equal(h.status, 0, h.stderr);
  assert.equal(h.stdout, "");
  assert.match(rd(path.join(wt, ".z0-harness/state/hooks.log")), /read-narrow allow/);
  const fs2 = fs.existsSync(path.join(r, ".z0-harness/state/hooks.log")) ? rd(path.join(r, ".z0-harness/state/hooks.log")) : "";
  assert.doesNotMatch(fs2, /read-narrow allow/, "the log of the worktree session is the worktree's");
  assert.equal(go(status, wt, { contentDir: REAL }).ok, true, "status from the worktree too");
});

// ---------------------------------------------------------------- older installs: the hook of an older kit (it ran on python3) is replaced by update and removed by uninstall
test("update over an older kit's python3 pre-push replaces it when the manifest's sha and the kit's own text say it is ours; uninstall removes it; a look-alike the manifest merely names stays", () => {
  const OLD = "#!/usr/bin/env python3\n# pre-push of the first kit\nprint('z0-harness pre-push: refused')\n";
  const setup = (text) => {
    const { r } = world();
    assert.equal(go(install, r, { contentDir: REAL }).ok, true);
    const mp = path.join(r, ".z0-harness/manifest.json");
    const man = JSON.parse(rd(mp));
    man.prepush = { state: "installed", sha256: sha(text) };
    w(mp, JSON.stringify(man, null, 2) + "\n");
    w(path.join(r, ".git/hooks/pre-push"), text, 0o755);
    return r;
  };
  let r = setup(OLD);
  assert.match(go(status, r, { contentDir: REAL }).text, /pre-push is the one of an older kit: run npx github:agentum-cloud\/z0-harness update/);
  assert.equal(go(update, r, { contentDir: REAL }).ok, true);
  assert.deepEqual(fs.readFileSync(path.join(r, ".git/hooks/pre-push")), fs.readFileSync(path.join(REAL, "git/pre-push")));
  assert.equal(go(status, r, { contentDir: REAL }).ok, true);
  r = setup(OLD);
  go(uninstall, r, { contentDir: REAL });
  assert.equal(fs.existsSync(path.join(r, ".git/hooks/pre-push")), false);
  const MINE = "#!/bin/sh\necho my own hook\n"; // named by the manifest, but not the kit's text
  r = setup(MINE);
  go(update, r, { contentDir: REAL });
  assert.equal(rd(path.join(r, ".git/hooks/pre-push")), MINE);
  go(uninstall, r, { contentDir: REAL });
  assert.equal(rd(path.join(r, ".git/hooks/pre-push")), MINE);
});

// ---------------------------------------------------------------- the scripts
const LINE = `''''true; p="$HOME/.local/share/z0-harness/venv-3.12/bin/python"; case $p in /*) [ -x "$p" ] && exec "$p" -I -B -X pycache_prefix=/dev/null/z0-harness-none "$0" "$@";; esac; echo "${MISSING}" >&2; exit 1 # '''`;
test("every shipped script re-execs on the shared venv with -I -B and the unusable pycache prefix (the one line, byte for byte), never on a path of the project", () => {
  const files = [...fs.readdirSync(path.join(REAL, "bin")).map((n) => `bin/${n}`), "git/pre-push", ...fs.readdirSync(path.join(REAL, "profiles/go/bin")).map((n) => `profiles/go/bin/${n}`)];
  assert.ok(files.length >= 9);
  for (const f of files) {
    const L = rd(path.join(REAL, f)).split("\n");
    assert.equal(L[0], "#!/bin/sh", f);
    assert.equal(L[5], LINE, f);
    assert.ok(L.slice(0, 8).includes("# ruff: noqa: PGH004, RUF105") && L.slice(0, 8).includes("# fmt: off"), f);
  }
  // the line really starts the venv, passes the flags, and refuses without it (a bad or relative HOME too)
  const home = tmp();
  const bin = path.join(home, ".local/share/z0-harness/venv-3.12/bin");
  fs.mkdirSync(bin, { recursive: true });
  w(path.join(bin, "python"), '#!/bin/sh\nprintf "%s\\n" "$@"\n', 0o755);
  const script = path.join(tmp(), "tool");
  w(script, ["#!/bin/sh", "# c", "# ruff: noqa", "# ruff: noqa: PGH004, RUF105", "# fmt: off", LINE, '"""x"""'].join("\n"), 0o755);
  const ok = spawnSync(script, ["one", "two words"], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: home } });
  assert.equal(ok.stdout, `-I\n-B\n-X\npycache_prefix=/dev/null/z0-harness-none\n${script}\none\ntwo words\n`);
  for (const bad of ["", "relative", path.join(home, "nowhere")]) {
    const r = spawnSync(script, [], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: bad } });
    assert.equal(r.status, 1, bad);
    assert.equal(r.stderr, MISSING + "\n", bad);
  }
});

// ---------------------------------------------------------------- story 25: a working shared venv needs no uv (plane, no network, uv gone)
test("a working shared venv with uv gone or offline is fine: status ok, update changes nothing and asks for no uv; absent, dangling, not 3.12 or not executable still FAILED", () => {
  const nouv = { bin: () => "uv", find: () => null, python: () => { throw new Error("uv was asked for Python"); }, venv: () => { throw new Error("uv was asked for a venv"); } };
  const NOEXEC = tmp();
  const p1 = proj();
  assert.equal(go(install, p1).ok, true);
  const st = go(status, p1, { uv: nouv });
  assert.equal(st.ok, true, st.text);
  assert.doesNotMatch(st.text, /FAILED|UNCHECKED/);
  const up = go(update, p1, { uv: nouv });
  assert.equal(up.ok, true, up.text);
  assert.match(go(status, p1, { uv: nouv }).text, /the kit's Python .* \(python 3\.12/);
  const bads = [
    ["missing", () => fs.rmSync(KITVENV, { recursive: true, force: true }), /is missing/],
    ["a dangling python link", () => (fs.rmSync(KITPY), fs.symlinkSync("/nonexistent/python3.12", KITPY)), /uv cannot say/],
    ["a python that is not executable", () => (fs.rmSync(KITPY), w(path.join(NOEXEC, "python"), "x\n", 0o644), fs.symlinkSync(path.join(NOEXEC, "python"), KITPY)), /uv cannot say/],
    ["a venv of Python 3.13", () => w(path.join(KITVENV, "pyvenv.cfg"), "home = /x\nuv = 0.1.0\nversion_info = 3.13.1\n"), /uv cannot say/],
  ];
  for (const [name, make, re] of bads) {
    ensureKit();
    make();
    const s = go(status, p1, { uv: nouv });
    assert.equal(s.ok, false, name);
    assert.match(s.text, re, name);
    assert.throws(() => go(update, p1, { uv: nouv }), /uv was asked/, name); // it needs uv, and says so
    fs.rmSync(KITVENV, { recursive: true, force: true });
    ensureKit();
  }
});

// ---------------------------------------------------------------- story 25: a relative or empty PATH entry is never searched (a cloned project can hold `uv`, `claude`, `git`, `sh`)
test("PATH = `.:` + absolute folders: a uv, claude, git, sh or tar file in the project is never run by install, update, status, doctor, cache-check or uv.bin", async () => {
  const out = tmp();
  const t = proj();
  for (const n of ["uv", "claude", "git", "sh", "tar"]) w(path.join(t, n), `#!/bin/sh\n: > '${path.join(out, n)}'\nexit 0\n`, 0o755);
  const old = { cwd: process.cwd(), PATH: process.env.PATH };
  const dirs = ["/usr/bin", "/bin"]; // git, sh, tar live here; no real uv or claude
  const L = [];
  const mainRun = (args) => import("../bin/z0-harness.mjs").then((m) => m.main(args, { log: (s) => L.push(s), err: (s) => L.push(s) }));
  try {
    for (const path_ of [[".", ...dirs], ["", ...dirs], ["./", "bin", ...dirs]]) {
      process.env.PATH = path_.join(path.delimiter);
      process.chdir(t);
      // the real uv (no seam): only the relative entry could name a uv here, and the cache and the network are not touched
      assert.throws(() => createUv({ platform: "linux", arch: "x64", home: tmp(), env: { PATH: process.env.PATH, XDG_CACHE_HOME: tmp() }, fetch: () => { throw new Error("offline"); } }).bin(() => {}), /offline/);
      assert.equal(createUv({ home: tmp(), env: { PATH: process.env.PATH, XDG_CACHE_HOME: tmp() } }).find(), null);
      for (const args of [["install", "-t", "claude-code", "-y"], ["update"], ["status"], ["doctor", "--offline"], ["cache-check"], ["uninstall"]]) await mainRun([...args, "--directory", t]);
      process.chdir(old.cwd);
    }
  } finally {
    process.chdir(old.cwd);
    process.env.PATH = old.PATH;
  }
  assert.deepEqual(fs.readdirSync(out), [], `a file of the project ran: ${L.join("\n").slice(0, 600)}`);
  assert.ok(L.some((l) => /claude not found|installed z0-harness|status|ok/.test(l)), "the commands did run");
});

// ---------------------------------------------------------------- story 25 fix: uv 0.13 writes `version_info = 3.12` (no patch)
test("pyvenv.cfg versions: X.Y and X.Y.Z are read (patch 0 when absent); 3.11, `3.12.`, `3.`, `3.12.x`, no uv key are refused", () => {
  const v = (x, uv = "uv = 0.13.12\n") => pyvenvVersion(`home = /x\n${uv}version_info = ${x}\n`);
  assert.deepEqual(v("3.12"), [3, 12, 0]);
  assert.deepEqual(v("3.12.13"), [3, 12, 13]);
  assert.deepEqual(v("3.12.13.final.0"), [3, 12, 13]);
  assert.deepEqual(v("3.13"), [3, 13, 0]);
  assert.deepEqual(v("3.11"), [3, 11, 0]);
  for (const bad of ["3.12.", "3.", "3", "3.12.x", "", "x.y", "3..12"]) assert.equal(v(bad), null, bad);
  assert.equal(v("3.12", ""), null, "not made by uv");
  assert.deepEqual(pyvenvVersion("uv = 1\nversion = 3.12\n"), [3, 12, 0], "the `version` key too");
});

test("a venv that uv wrote with `version_info = 3.12` is adopted: install builds it, status and update are ok, a 3.11 one is refused", () => {
  const t = proj();
  fs.rmSync(KITVENV, { recursive: true, force: true });
  fakeUv.versionInfo = "3.12";
  try {
    const r = go(install, t);
    assert.equal(r.ok, true, r.text);
    assert.match(rd(path.join(KITVENV, "pyvenv.cfg")), /^version_info = 3\.12$/m);
    const st = go(status, t);
    assert.equal(st.ok, true, st.text);
    assert.match(st.text, /python 3\.12\.0, read from pyvenv\.cfg/);
    const n = fakeUv.calls.length;
    assert.equal(go(update, t).ok, true);
    assert.equal(fakeUv.calls.length, n, "update did not rebuild a good venv");
    w(path.join(KITVENV, "pyvenv.cfg"), "home = /x\nuv = 0.13.12\nversion_info = 3.11\n");
    const bad = go(status, t);
    assert.equal(bad.ok, false);
    assert.match(bad.text, /older than 3\.12/);
  } finally {
    fakeUv.versionInfo = undefined;
    fs.rmSync(KITVENV, { recursive: true, force: true });
    ensureKit();
  }
});
