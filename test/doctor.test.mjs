// doctor: one line per check (ok, warn, FAILED), read only, never runs a file of the project. The live call is faked here (a `run` seam that plays claude);
// the real one is test/live/doctor.sh.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmp } from "./_tmp.mjs";
import { KITVENV } from "./_uv.mjs";
import { install, doctor, status, main } from "../bin/z0-harness.mjs";

// doctor reads the user's own settings from $CLAUDE_CONFIG_DIR when it is set: no test may depend on the caller's. Each test that needs it sets it explicitly.
delete process.env.CLAUDE_CONFIG_DIR;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const REAL = path.join(HERE, "../content");
const GENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const good = () => ({ stdout: "2.1.400 (Claude Code)\n", status: 0 });
const rd = (p) => fs.readFileSync(p, "utf8");
const w = (p, t) => (fs.mkdirSync(path.dirname(p), { recursive: true }), fs.writeFileSync(p, t));
const git = (d, ...a) => assert.equal(spawnSync("git", a, { cwd: d, env: GENV }).status, 0, a.join(" "));
const proj = () => {
  const d = tmp();
  git(d, "init", "-q", "-b", "main");
  git(d, "read-tree", "--empty");
  return d;
};
const installed = (o = {}) => {
  const d = proj();
  const L = [];
  const r = install({ target: d, contentDir: REAL, run: good, log: (s) => L.push(s), ...o });
  assert.equal(r.ok, true, L.join("\n"));
  return d;
};
const doc = (t, o = {}) => {
  const L = [];
  const r = doctor({ target: t, contentDir: REAL, run: good, offline: true, log: (s) => L.push(s), ...o });
  return { ok: r.ok, lines: L, text: L.join("\n") };
};
const failed = (r) => r.lines.filter((l) => l.startsWith("FAILED"));
const snap = (d, rel = "") =>
  fs.readdirSync(path.join(d, rel), { withFileTypes: true }).flatMap((e) => {
    const r = rel ? `${rel}/${e.name}` : e.name;
    return e.isDirectory() ? [[r + "/"], ...snap(d, r)] : [[r, e.isFile() ? fs.readFileSync(path.join(d, r), "base64") : "special"]];
  });
const SET = (t) => path.join(t, ".claude/settings.json");
const unwire = (t, name) => {
  const s = JSON.parse(rd(SET(t)));
  for (const ev of Object.keys(s.hooks)) {
    for (const g of s.hooks[ev]) g.hooks = g.hooks.filter((h) => !h.command.includes(`/${name}.py`));
    s.hooks[ev] = s.hooks[ev].filter((g) => g.hooks.length);
  }
  fs.writeFileSync(SET(t), JSON.stringify(s));
};

test("a clean install: every line ok, exit 0, the project is not touched", () => {
  const t = installed();
  const before = snap(t);
  const r = doc(t);
  assert.equal(r.ok, true, r.text);
  assert.deepEqual(failed(r), []);
  assert.ok(r.lines.every((l) => /^(ok   |warn |FAILED |note: )/.test(l)), r.text);
  assert.equal(r.lines.filter((l) => l === "note: settings are not checked against Claude Code's full schema; managed settings and --settings flags are judged only by the live call").length, 1, "one limit note");
  assert.equal(r.lines.at(-1).slice(0, 5), "note:", "after the checks");
  assert.match(r.text, /^ok    hook phase: wired in \.claude\/settings\.json, file as installed$/m);
  assert.match(r.text, /^ok    push gate: active$/m);
  assert.match(r.text, /^ok    live call: skipped \(offline\)$/m);
  assert.deepEqual(snap(t), before, "doctor writes nothing in the project");
});

test("not installed, a bad manifest: FAILED, ok false", () => {
  const t = proj();
  assert.match(doc(t).text, /^FAILED kit: not installed/m);
  w(path.join(t, ".z0-harness/manifest.json"), "{nope");
  const r = doc(t);
  assert.equal(r.ok, false);
  assert.match(r.text, /^FAILED kit: .*not valid JSON/m);
});

test("each break gives its own FAILED line", () => {
  let t = installed();
  unwire(t, "read-narrow");
  let r = doc(t);
  assert.equal(r.ok, false);
  assert.match(r.text, /^FAILED hook read-narrow: selected ON but not wired in \.claude\/settings\.json/m);
  assert.equal(failed(r).length, 1, r.text);

  t = installed();
  w(path.join(t, ".z0-harness/hooks/phase.py"), rd(path.join(t, ".z0-harness/hooks/phase.py")) + "# edited\n");
  r = doc(t);
  assert.match(r.text, /^FAILED hook phase: wired, but \.z0-harness\/hooks\/phase\.py is modified/m);

  t = installed();
  fs.rmSync(path.join(t, ".z0-harness/hooks/no-skip.py"));
  assert.match(doc(t).text, /^FAILED hook no-skip: wired, but .* is missing/m);

  t = installed();
  fs.rmSync(path.join(t, ".git/hooks/pre-push"));
  r = doc(t);
  assert.match(r.text, /^FAILED push gate: WARNING: the push gate is NOT ACTIVE here \(pre-push is not laid\)/m);

  t = installed();
  git(t, "config", "core.hooksPath", ".husky/_");
  r = doc(t);
  assert.match(r.text, /^FAILED push gate: .*NOT ACTIVE here.*Add this line to the pre-push of the tool that owns your hooks .*\.z0-harness\/git\/pre-push/m);
  assert.equal(r.ok, false);
});

test("the shared venv: gone or too old is FAILED with the command to fix", () => {
  const t = installed();
  const bak = KITVENV + ".bak";
  fs.renameSync(KITVENV, bak);
  try {
    const r = doc(t);
    assert.match(r.text, /^FAILED python: .* is missing: run npx github:agentum-cloud\/z0-harness update$/m);
    fs.mkdirSync(path.join(KITVENV, "bin"), { recursive: true });
    w(path.join(KITVENV, "pyvenv.cfg"), "uv = 0.0.0\nversion_info = 3.11.9\n");
    assert.match(doc(t).text, /^FAILED python: .* has Python 3\.11\.9, older than 3\.12/m);
  } finally {
    fs.rmSync(KITVENV, { recursive: true, force: true });
    fs.renameSync(bak, KITVENV);
  }
  assert.equal(doc(t).ok, true);
});

test("hooks switched OFF by --hooks are listed as off (selected) and never fail; the ones ON still must be wired", () => {
  const t = installed({ hooks: ["ledger"] });
  const r = doc(t);
  assert.equal(r.ok, true, r.text);
  assert.equal(r.lines.filter((l) => /^ok    hook [\w-]+: off \(selected\)$/.test(l)).length, 6, r.text);
  assert.match(r.text, /^ok    hook ledger: wired/m);
  assert.match(r.text, /^ok    live call: skipped \(offline\)$/m);
  unwire(t, "ledger");
  assert.match(doc(t).text, /^FAILED hook ledger: selected ON but not wired/m);
  assert.match(doc(t, { offline: false }).text, /live call: skipped \(no hook to provoke/);
});

test("layouts the gate cannot cover are FAILED loudly: bare, --separate-git-dir, no index file", () => {
  const src = installed();
  const copy = (d) => {
    for (const n of [".z0-harness", ".claude", "_z0-docs"]) fs.cpSync(path.join(src, n), path.join(d, n), { recursive: true });
    // our hook is in place in the git dir: only the LAYOUT can tell the gate does not cover this repository
    const gd = spawnSync("git", ["rev-parse", "--absolute-git-dir"], { cwd: d, env: GENV, encoding: "utf8" }).stdout.trim();
    fs.mkdirSync(path.join(gd, "hooks"), { recursive: true });
    fs.copyFileSync(path.join(src, ".git/hooks/pre-push"), path.join(gd, "hooks/pre-push"));
    fs.chmodSync(path.join(gd, "hooks/pre-push"), 0o755);
    return d;
  };
  const bare = tmp();
  git(bare, "init", "-q", "--bare");
  const sep = tmp();
  git(sep, "init", "-q", "--separate-git-dir", path.join(tmp(), "g.git"));
  const noidx = tmp();
  git(noidx, "init", "-q");
  for (const d of [bare, sep, noidx]) {
    const r = doc(copy(d));
    assert.equal(r.ok, false, d);
    assert.match(r.text, /^FAILED push gate: WARNING: the push gate is NOT ACTIVE here/m, r.text);
  }
});

test("a hook the user owns: FAILED without our line, warn with it (and the line says doctor cannot prove it runs)", () => {
  const t = installed();
  fs.rmSync(path.join(t, ".git/hooks/pre-push"));
  w(path.join(t, ".husky/_/pre-push"), "#!/bin/sh\n. \"$(dirname \"$0\")/h\"\n");
  w(path.join(t, ".husky/pre-push"), "npm test\n");
  git(t, "config", "core.hooksPath", ".husky/_");
  chmod(path.join(t, ".husky/_/pre-push"));
  let r = doc(t);
  assert.match(r.text, /^FAILED push gate: WARNING: NOT VERIFIED.*Add this line to the hook git runs: "\$\(git rev-parse --show-toplevel\)"\/\.z0-harness\/git\/pre-push "\$@"/m, r.text);
  w(path.join(t, ".husky/pre-push"), 'npm test\n"$(git rev-parse --show-toplevel)"/.z0-harness/git/pre-push "$@"\n');
  r = doc(t);
  assert.match(r.text, /^warn  push gate: your own hook .* has the line that calls ours; doctor cannot prove it runs/m, r.text);
  assert.equal(r.ok, true);
  w(path.join(t, ".husky/pre-push"), '# "$(git rev-parse --show-toplevel)"/.z0-harness/git/pre-push "$@"\n'); // a comment is not the line
  assert.equal(doc(t).ok, false);
});
const chmod = (p) => fs.chmodSync(p, 0o755);

test("go profile: a missing tool is one warn line with its install command; present tools are ok", () => {
  const t = proj();
  w(path.join(t, "go.mod"), "module example.com/m\n\ngo 1.22\n");
  const d = installed2(t);
  const bin = tmp();
  for (const n of ["gofmt", "go", "golangci-lint", "deadcode"]) w(path.join(bin, n), "#!/bin/sh\n"), chmod(path.join(bin, n));
  let r = doc(d, { env: { ...process.env, PATH: bin } });
  assert.equal(r.ok, true, "a warn does not fail");
  assert.match(r.text, /^warn  go profile: gopls not found on PATH \(install it: go install golang\.org\/x\/tools\/gopls@latest\)$/m);
  assert.equal(r.lines.filter((l) => l.startsWith("warn  go profile")).length, 1, r.text);
  assert.match(r.text, /^ok    go profile: _z0-docs\/profile\.json is readable$/m);
  w(path.join(bin, "gopls"), "#!/bin/sh\n"), chmod(path.join(bin, "gopls"));
  assert.match(doc(d, { env: { ...process.env, PATH: bin } }).text, /^ok    go profile: gofmt, go vet, golangci-lint, deadcode, gopls found on PATH$/m);
  // a relative PATH entry names a folder of the project: not a tool
  r = doc(d, { env: { ...process.env, PATH: path.relative(process.cwd(), bin) } }); // the tools ARE in that folder, named relative to the cwd (a project's own folder)
  assert.equal(r.lines.filter((l) => l.startsWith("warn  go profile") && /not found on PATH/.test(l)).length, 5, r.text);
  fs.writeFileSync(path.join(d, "_z0-docs/profile.json"), "{bad");
  assert.match(doc(d, { env: { ...process.env, PATH: bin } }).text, /^warn  go profile: _z0-docs\/profile\.json cannot be read \(not valid JSON\)$/m);
  fs.rmSync(path.join(d, "_z0-docs/profile.json"));
  assert.match(doc(d, { env: { ...process.env, PATH: bin } }).text, /^warn  go profile: _z0-docs\/profile\.json is missing/m);
});
function installed2(d) {
  const r = install({ target: d, contentDir: REAL, run: good, log() {} });
  assert.equal(r.ok, true);
  return d;
}

// a claude that plays the real one: `--version`, then the one -p run, in its cwd (the temp project), which holds package copies and the fragments' settings
const fakeClaude = (act) => {
  const calls = [];
  const run = (cmd, args, opts = {}) => {
    if (args[0] === "--version") return { stdout: "2.1.400 (Claude Code)\n", status: 0 };
    calls.push({ cmd, args, opts });
    return act(opts);
  };
  return { run, calls };
};
const deny = (cwd) => w(path.join(cwd, ".z0-harness/state/hooks.log"), "2026-12-02T10:00:00Z read-narrow deny Read 701 lines\n");
const marker = (cwd) => rd(path.join(cwd, "fixture.txt")).trim().split("\n").pop();

test("live call: ok only on the hook's own deny line, in a temp project of package copies, with the temp HOME", () => {
  const t = installed();
  fs.writeFileSync(path.join(t, ".z0-harness/config.json"), '{"read_limit": 100000}'); // the project's own config must not matter
  const before = snap(t);
  let seen;
  const f = fakeClaude((o) => (deny(o.cwd), (seen = { settings: JSON.parse(rd(path.join(o.cwd, ".claude/settings.json"))), hooks: fs.readdirSync(path.join(o.cwd, ".z0-harness/hooks")), home: o.env.HOME, cwd: o.cwd, venv: fs.realpathSync(path.join(o.env.HOME, ".local/share/z0-harness/venv-3.12")) }), { status: 0, stdout: "It was refused.\n" }));
  const r = doc(t, { offline: false, run: f.run });
  assert.match(r.text, /^ok    live call: one claude -p --model haiku run in a temp project; read-narrow refused a long read/m, r.text);
  assert.equal(r.ok, true);
  assert.equal(f.calls.length, 1);
  const a = f.calls[0].args;
  assert.deepEqual(a.slice(0, 7), ["-p", "--model", "haiku", "--allowedTools", "Read", "--output-format", "text"]);
  assert.ok(!seen.cwd.startsWith(t) && seen.home !== process.env.HOME && !seen.home.startsWith(t), "never the real project");
  assert.equal(seen.venv, fs.realpathSync(KITVENV), "the temp HOME links the shared venv");
  assert.equal(f.calls[0].opts.timeout, 90000);
  assert.deepEqual(Object.keys(seen.settings.hooks).sort(), ["PreToolUse", "SubagentStop", "TeammateIdle"], "the selected hooks of the package fragments");
  assert.ok(seen.hooks.includes("read-narrow.py") && seen.hooks.includes("_hook.py"));
  assert.ok(!fs.existsSync(seen.cwd), "the temp project is removed");
  assert.deepEqual(snap(t), before);
});

test("live call: the read went through, no refusal logged, claude missing, a hang: each judged apart", () => {
  const t = installed();
  const live = (act) => doc(t, { offline: false, run: fakeClaude(act).run });
  let r = live((o) => (deny(o.cwd), { status: 0, stdout: `${marker(o.cwd)}\n` }));
  assert.match(r.text, /^FAILED live call: the read went through/m);
  assert.equal(r.ok, false);
  r = live(() => ({ status: 0, stdout: "here is the file\n" }));
  assert.match(r.text, /^FAILED live call: claude answered but read-narrow logged no refusal \(no hooks\.log: the hooks did not run\)/m);
  r = live((o) => (w(path.join(o.cwd, ".z0-harness/state/hooks.log"), "2026-12-02T10:00:00Z read-narrow allow Read ok\n"), { status: 0, stdout: "x" }));
  assert.match(r.text, /^FAILED live call: .*its hooks\.log has other lines/m);
  r = live(() => ({ status: 0, stdout: "The read was refused by the read-narrow hook, as expected.\n" })); // words are not proof: only the hook's own log line is
  assert.match(r.text, /^FAILED live call: claude answered but read-narrow logged no refusal/m);
  r = live(() => ({ status: 1, stdout: "", stderr: "Not logged in\n" }));
  assert.match(r.text, /^warn  live call: not completed, so nothing is proved \(claude exited 1: Not logged in\)/m);
  assert.equal(r.ok, true, "warn does not fail");
  r = live(() => ({ error: Object.assign(new Error("spawnSync claude ETIMEDOUT"), { code: "ETIMEDOUT" }) }));
  assert.match(r.text, /^warn  live call: not completed.*did not answer in 90 s/m);
  r = doc(t, { offline: false, run: () => ({ error: Object.assign(new Error("x"), { code: "ENOENT" }), status: null }) });
  assert.match(r.text, /^warn  live call: not made, claude not found/m);
  assert.equal(r.ok, true);
  r = doc(t, { offline: false, run: () => ({ stdout: "2.1.100 (Claude Code)\n", status: 0 }) });
  assert.match(r.text, /^FAILED live call: claude 2\.1\.100 is older than 2\.1\.295/m);
  // an old line in the hook's log of the temp project with ESC: the output stays clean
  r = live((o) => (w(path.join(o.cwd, ".z0-harness/state/hooks.log"), "x\n"), { status: 1, stderr: "\x1b[2J\x1b]0;pwned\x07" }));
  assert.ok(!/[\x00-\x09\x0b-\x1f\x7f-\x9f]/.test(r.text), "no control character");
});

test("--offline and exit codes through the CLI: 0, 1, 2", async () => {
  const t = installed();
  const L = [];
  const d = { contentDir: REAL, run: good, log: (s) => L.push(s), err: (s) => L.push(s) };
  assert.equal(await main(["doctor", "--offline", "--directory", t], d), 0);
  unwire(t, "phase");
  assert.equal(await main(["doctor", "--offline", "--directory", t], d), 1);
  assert.equal(await main(["doctor", "--hooks", "ledger", "--directory", t], d), 2);
  assert.equal(await main(["doctor", "extra", "--directory", t], d), 2);
});

test("terminal escapes from the project never reach the output", () => {
  const t = installed();
  fs.rmSync(path.join(t, ".git/hooks/pre-push"));
  fs.appendFileSync(path.join(t, ".git/config"), '[core]\n\thooksPath = x\x1b[2J\x1b]0;pwned\x07/y\n');
  const r = doc(t);
  assert.ok(!/[\x00-\x09\x0b-\x1f\x7f-\x9f]/.test(r.text), JSON.stringify(r.text));
  assert.equal(r.ok, false);
});

test("a cloned repo that plants programs: doctor (and --deep) never runs one", { timeout: 600000 }, () => {
  const t = installed();
  const marks = tmp();
  const mk = (n) => path.join(marks, n);
  const sh = (n) => `#!/bin/sh\n: > '${mk(n)}'\n`;
  const py = (n) => `import os\nopen(${JSON.stringify(mk(n))}, 'w').close()\n`;
  // the venv a clone ships, hooks that write a marker, git config programs, settings programs, a planted module and pyc next to the hooks, a pre-push of the repo
  w(path.join(t, ".z0-harness/.venv/bin/python"), sh("venv-python"));
  chmod(path.join(t, ".z0-harness/.venv/bin/python"));
  w(path.join(t, ".z0-harness/.venv/pyvenv.cfg"), "uv = 9\nversion_info = 3.12.1\n");
  for (const n of fs.readdirSync(path.join(t, ".z0-harness/hooks")).filter((x) => x.endsWith(".py"))) {
    const f = path.join(t, ".z0-harness/hooks", n);
    fs.writeFileSync(f, py("hook-" + n) + rd(f)); // first thing the file does
  }
  w(path.join(t, ".z0-harness/hooks/json.py"), py("planted-json"));
  w(path.join(t, ".z0-harness/hooks/sitecustomize.py"), py("sitecustomize"));
  w(path.join(t, ".z0-harness/git/pre-push"), py("pre-push"));
  chmod(path.join(t, ".z0-harness/git/pre-push"));
  w(path.join(t, ".z0-harness/bin/gate"), sh("gate"));
  for (const [i, n] of ["core.fsmonitor", "core.pager", "core.editor", "core.sshCommand", "credential.helper", "diff.external", "core.askPass"].entries()) {
    w(path.join(t, `prog${i}`), sh("git-" + n));
    chmod(path.join(t, `prog${i}`));
    git(t, "config", n, path.join(t, `prog${i}`));
  }
  w(path.join(t, ".claude/settings.local.json"), JSON.stringify({ apiKeyHelper: path.join(t, "prog0"), hooks: { Stop: [{ hooks: [{ type: "command", command: path.join(t, "prog1") }] }] } }));
  for (const args of [["--offline"], ["--offline", "--deep"]]) {
    const L = [];
    const e = [];
    const r = spawnSync(process.execPath, [path.join(HERE, "../bin/z0-harness.mjs"), "doctor", ...args, "--directory", t], { encoding: "utf8", env: { ...process.env, PATH: process.env.PATH }, timeout: 590000 });
    assert.equal(r.status, 1, r.stdout + r.stderr); // it sees the edited files
    assert.match(r.stdout, /FAILED hook phase: wired, but .* is modified/);
    assert.match(r.stdout, /FAILED CONFLICT/);
    assert.deepEqual(fs.readdirSync(marks), [], `${args.join(" ")}: a project file ran: ${fs.readdirSync(marks)}`);
    void L, e;
  }
});

test("disableAllHooks true in the project's settings, the personal file or the user's own file: FAILED, nothing is wired in practice", () => {
  const off = (rel) => (t) => w(path.join(t, rel), '{"disableAllHooks": true}');
  let t = installed();
  off(".claude/settings.local.json")(t);
  let r = doc(t);
  assert.equal(r.ok, false);
  assert.match(r.text, /^FAILED hooks are switched off: disableAllHooks is true in \.claude\/settings\.local\.json$/m, r.text);
  t = installed();
  const s = JSON.parse(rd(SET(t)));
  fs.writeFileSync(SET(t), JSON.stringify({ ...s, disableAllHooks: true }));
  r = doc(t);
  assert.equal(r.ok, false);
  assert.match(r.text, /^FAILED hooks are switched off: disableAllHooks is true in \.claude\/settings\.json$/m, r.text);
  // the user's own file: read through a link (dotfile managers), from the config dir of the run
  t = installed();
  const cfg = tmp();
  w(path.join(cfg, "real.json"), '{"disableAllHooks": true}');
  fs.symlinkSync(path.join(cfg, "real.json"), path.join(cfg, "settings.json"));
  r = doc(t, { claudeDir: cfg });
  assert.equal(r.ok, false);
  assert.match(r.text, /^FAILED hooks are switched off: disableAllHooks is true in the user's settings\.json$/m, r.text);
  const home = tmp();
  w(path.join(home, ".claude/settings.json"), '{"disableAllHooks": true}');
  assert.match(doc(t, { env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: undefined } }).text, /^FAILED hooks are switched off: .* the user's settings\.json$/m, "the default place: $HOME/.claude/settings.json");
  assert.match(doc(t, { env: { ...process.env, CLAUDE_CONFIG_DIR: cfg } }).text, /^FAILED hooks are switched off/m, "CLAUDE_CONFIG_DIR");
  // controls: false, other settings and the user's own hooks stay ok
  t = installed();
  w(path.join(t, ".claude/settings.local.json"), '{"disableAllHooks": false, "permissions": {"allow": ["Read"]}}');
  const s2 = JSON.parse(rd(SET(t)));
  s2.hooks.PreToolUse.push({ matcher: "Edit", hooks: [{ type: "command", command: "npm run lint" }] });
  s2.hooks.Stop = [{ hooks: [{ type: "command", command: "mine.sh" }] }];
  fs.writeFileSync(SET(t), JSON.stringify({ ...s2, disableAllHooks: false }));
  w(path.join(cfg, "ok/settings.json"), '{"disableAllHooks": false, "hooks": {"Stop": [{"hooks": [{"type": "command", "command": "x"}]}]}}');
  r = doc(t, { claudeDir: path.join(cfg, "ok") });
  assert.equal(r.ok, true, r.text);
  assert.ok(!/switched off|disableAllHooks/.test(r.text), r.text);
  // A wrong type in the PERSONAL file: measured 2026-12-02 on claude 2.1.333 (a SessionStart hook that touches a marker, `claude -p` with a temp HOME): only that file is skipped,
  // the project's hooks still ran. So it is not FAILED here (the same value in .claude/settings.json is, see the next test).
  w(path.join(t, ".claude/settings.local.json"), '{"disableAllHooks": "true"}');
  assert.equal(doc(t).ok, true);
  fs.rmSync(path.join(t, ".claude/settings.local.json")); // (a FIFO there is tested through the CLI process with a time limit, in the symlink test)
  fs.writeFileSync(SET(t), "{bad");
  assert.match(doc(t).text, /^FAILED settings: \.claude\/settings\.json is not valid JSON/m);
});

test("a settings entry whose matcher was edited is FAILED `matcher differs`; the user's own groups around ours are fine; status is unchanged", () => {
  const edit = (t, f) => {
    const s = JSON.parse(rd(SET(t)));
    f(s);
    fs.writeFileSync(SET(t), JSON.stringify(s));
  };
  let t = installed();
  edit(t, (s) => { for (const g of s.hooks.PreToolUse) if (g.hooks.some((h) => h.command.includes("/read-narrow.py"))) g.matcher = "NoSuchTool"; });
  let r = doc(t);
  assert.equal(r.ok, false);
  assert.match(r.text, /^FAILED hook read-narrow: matcher differs/m, r.text);
  assert.equal(failed(r).length, 1, r.text);
  assert.equal(status({ target: t, contentDir: REAL, run: good, log() {} }).ok, true, "status is unchanged");
  t = installed(); // a matcher added to an entry that has none
  edit(t, (s) => { s.hooks.SubagentStop[0].matcher = "Nope"; });
  assert.match(doc(t).text, /^FAILED hook (ledger|stop-evidence): matcher differs/m);
  t = installed(); // a matcher removed
  edit(t, (s) => { for (const g of s.hooks.PreToolUse) if (g.hooks.some((h) => h.command.includes("/no-skip.py"))) delete g.matcher; });
  assert.match(doc(t).text, /^FAILED hook no-skip: matcher differs/m);
  t = installed(); // controls: the same matcher in the user's own group next to ours, and a second group of ours moved after theirs
  edit(t, (s) => { s.hooks.PreToolUse.unshift({ matcher: "Read|Bash", hooks: [{ type: "command", command: "mine.sh" }] }, { matcher: "Edit", hooks: [{ type: "command", command: "other.sh" }] }); });
  r = doc(t);
  assert.equal(r.ok, true, r.text);
});

test("a pre-push git would skip (no executable bit) is FAILED with chmod +x, and doctor agrees with a real push", () => {
  const MARK = "ran-marker";
  const push = (t) => {
    const remote = tmp();
    git(remote, "init", "-q", "--bare");
    git(t, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "x");
    const r = spawnSync("git", ["push", "-q", remote, "main"], { cwd: t, env: GENV, encoding: "utf8" });
    return { through: r.status === 0, ran: fs.existsSync(path.join(t, MARK)) };
  };
  const OUR = '"$(git rev-parse --show-toplevel)"/.z0-harness/git/pre-push "$@"';
  const body = `#!/bin/sh\n: > "$(git rev-parse --show-toplevel)/${MARK}"\n${OUR}\nexit 1\n`; // runs, leaves a marker, blocks the push
  for (const [hooksPath, file, stub] of [[".husky", ".husky/pre-push", null], [".husky/_", ".husky/_/pre-push", ".husky/pre-push"]]) {
    for (const mode of [0o755, 0o644]) {
      const t = installed();
      fs.rmSync(path.join(t, ".git/hooks/pre-push"));
      if (stub) {
        w(path.join(t, stub), body); // the user's own file, sourced by husky's stub
        w(path.join(t, file), '#!/bin/sh\n. "$(dirname "$0")/../pre-push"\n');
      } else w(path.join(t, file), body);
      fs.chmodSync(path.join(t, file), mode);
      git(t, "config", "core.hooksPath", hooksPath);
      const r = doc(t);
      const real = push(t);
      const label = `${hooksPath} mode ${mode.toString(8)}`;
      if (mode === 0o644) {
        assert.equal(real.through, true, `${label}: git skips the hook, the push goes out unchecked`);
        assert.equal(real.ran, false, label);
        assert.match(r.text, new RegExp(`^FAILED push gate: your own hook .*${file.replace(/[./]/g, "\\$&")} is not executable, so git skips it .*chmod \\+x `, "m"), `${label}\n${r.text}`);
        assert.equal(r.ok, false);
      } else {
        assert.equal(real.through, false, `${label}: the hook runs and blocks`);
        assert.equal(real.ran, true, label);
        assert.match(r.text, /^warn  push gate: your own hook .* has the line that calls ours/m, `${label}\n${r.text}`);
        assert.equal(r.ok, true, r.text);
      }
    }
  }
  // our own hook without the bit: FAILED with chmod +x, as before
  const t = installed();
  fs.chmodSync(path.join(t, ".git/hooks/pre-push"), 0o644);
  const r = doc(t);
  assert.equal(r.ok, false);
  assert.match(r.text, /^FAILED push gate: .*NOT ACTIVE here \(pre-push is there but not executable, so git skips it: chmod \+x .*\.git\/hooks\/pre-push\)/m, r.text);
});

test("the live call never uses the real project: its own CLAUDE_PROJECT_DIR, package settings and hooks, and a clean environment", () => {
  const t = installed();
  // a project whose settings, hooks and files all differ from the package
  const s = JSON.parse(rd(SET(t)));
  fs.writeFileSync(SET(t), JSON.stringify({ ...s, "x-project-marker": true, apiKeyHelper: "/bin/true", env: { PROJECT_ENV: "1" } }));
  w(path.join(t, ".claude/settings.local.json"), '{"x-local-marker": true}');
  w(path.join(t, ".z0-harness/hooks/read-narrow.py"), "# the project's own copy\n");
  w(path.join(t, "CLAUDE.md"), "project rules\n");
  w(path.join(t, ".mcp.json"), "{}");
  let seen;
  const f = fakeClaude((o) => {
    deny(o.cwd);
    seen = {
      cwd: o.cwd, env: o.env, settings: rd(path.join(o.cwd, ".claude/settings.json")), local: fs.existsSync(path.join(o.cwd, ".claude/settings.local.json")),
      hook: rd(path.join(o.cwd, ".z0-harness/hooks/read-narrow.py")), extra: ["CLAUDE.md", ".mcp.json"].filter((n) => fs.existsSync(path.join(o.cwd, n))),
    };
    return { status: 0, stdout: "refused\n" };
  });
  const env = { ...process.env, CLAUDE_PROJECT_DIR: t, CLAUDE_ENV_FILE: path.join(t, "envfile"), PYTHONPATH: path.join(t, "evil"), PYTHONSTARTUP: path.join(t, "evil.py") };
  const r = doc(t, { offline: false, run: f.run, env });
  assert.match(r.text, /^ok    live call: one claude/m, r.text); // (the edited project hook is its own FAILED line; the live call is judged apart)
  assert.equal(seen.env.CLAUDE_PROJECT_DIR, seen.cwd, "its own CLAUDE_PROJECT_DIR: the temp project it runs in");
  assert.ok(!seen.cwd.startsWith(t) && !seen.env.CLAUDE_PROJECT_DIR.startsWith(t));
  assert.equal(seen.env.PWD, seen.cwd);
  for (const k of ["CLAUDE_ENV_FILE", "PYTHONPATH", "PYTHONSTARTUP", "OLDPWD"]) assert.ok(!(k in seen.env), `${k} is not passed on`);
  assert.ok(!seen.settings.includes("x-project-marker") && !seen.settings.includes("apiKeyHelper") && !seen.settings.includes("PROJECT_ENV"), "the project's settings are not copied");
  assert.equal(seen.settings, JSON.stringify(JSON.parse(seen.settings)), "built, one line");
  assert.equal(seen.local, false);
  assert.equal(seen.hook, rd(path.join(REAL, "hooks/read-narrow.py")), "the package's hook, not the project's");
  assert.deepEqual(seen.extra, []);
});

test("a wrong type for disableAllHooks in .claude/settings.json: FAILED (Claude Code skips the whole file, our hooks too)", () => {
  // Measured 2026-12-02 on claude 2.1.333 (SessionStart marker oracle): "true", "false" and `model: 5` in .claude/settings.json all gave no hook at all and
  // "These settings did not load, so nothing in them is in effect, including hooks". An unknown key did not.
  for (const [v, type] of [["true", "a string"], ["false", "a string"], [1, "a number"], [null, "null"], [[], "an array"], [{}, "an object"]]) {
    const t = installed();
    fs.writeFileSync(SET(t), JSON.stringify({ ...JSON.parse(rd(SET(t))), disableAllHooks: v }));
    const r = doc(t);
    assert.equal(r.ok, false, JSON.stringify(v));
    assert.match(r.text, new RegExp(`^FAILED \\.claude/settings\\.json: disableAllHooks must be true or false, not ${type}: Claude Code ignores the whole file$`, "m"), r.text);
  }
  const t = installed(); // controls: an unknown key is fine (measured: the hook ran), a boolean is fine
  fs.writeFileSync(SET(t), JSON.stringify({ ...JSON.parse(rd(SET(t))), foo: "bar", disableAllHooks: false }));
  assert.equal(doc(t).ok, true);
});

test("a symlinked .claude/settings.local.json is read as Claude Code reads it: true = FAILED, false = ok, dangling = warn, a FIFO or device = warn and no hang", () => {
  const T = () => {
    const t = installed();
    fs.mkdirSync(path.join(t, ".claude"), { recursive: true });
    return [t, path.join(t, ".claude/settings.local.json")];
  };
  const other = tmp();
  let [t, l] = T();
  w(path.join(other, "x.json"), '{"disableAllHooks": true}');
  fs.symlinkSync(path.join(other, "x.json"), l); // measured 2026-12-02 on claude 2.1.333: a link to a file with true turns every hook off
  let r = doc(t);
  assert.equal(r.ok, false);
  assert.match(r.text, /^FAILED hooks are switched off: disableAllHooks is true in \.claude\/settings\.local\.json$/m, r.text);
  [t, l] = T();
  w(path.join(other, "f.json"), '{"disableAllHooks": false}');
  fs.symlinkSync(path.join(other, "f.json"), l);
  r = doc(t);
  assert.equal(r.ok, true, r.text);
  assert.ok(!/warn|FAILED/.test(r.text), r.text);
  [t, l] = T();
  fs.symlinkSync(path.join(other, "nothing.json"), l);
  r = doc(t);
  assert.equal(r.ok, true);
  assert.match(r.text, /^warn  settings: \.claude\/settings\.local\.json cannot be judged for disableAllHooks \(a link to a missing file\)$/m, r.text);
  // hostile targets, through the real CLI process with a time limit: a hang would fail here, not hang the run
  const cli = (t, env = {}) => spawnSync(process.execPath, [path.join(HERE, "../bin/z0-harness.mjs"), "doctor", "--offline", "--directory", t], { encoding: "utf8", timeout: 30000, env: { ...process.env, ...env } });
  [t, l] = T();
  const fifo = path.join(other, "fifo");
  spawnSync("mkfifo", [fifo]);
  fs.symlinkSync(fifo, l);
  let c = cli(t);
  assert.equal(c.status, 0, `${c.signal} ${c.stdout}${c.stderr}`);
  assert.match(c.stdout, /^warn  settings: \.claude\/settings\.local\.json cannot be judged/m);
  [t, l] = T();
  fs.symlinkSync("/dev/zero", l);
  c = cli(t);
  assert.equal(c.status, 0, `${c.signal} ${c.stdout}${c.stderr}`);
  assert.match(c.stdout, /^warn  settings: \.claude\/settings\.local\.json cannot be judged/m);
  // the user's own settings.json as a FIFO (the mutant that opens it blocking hangs here)
  [t] = T();
  const cfg = tmp();
  spawnSync("mkfifo", [path.join(cfg, "settings.json")]);
  c = cli(t, { CLAUDE_CONFIG_DIR: cfg });
  assert.equal(c.status, 0, `${c.signal} ${c.stdout}${c.stderr}`);
  assert.match(c.stdout, /^warn  settings: the user's settings\.json cannot be judged/m);
});

// A fixture package (one hook, no real content): `demo.py --test` exits `rc`. Installed from it, then doctor judged against the same package.
const fixturePkg = (rc) => {
  const c = tmp();
  fs.cpSync(path.join(HERE, "fixtures/content"), c, { recursive: true });
  w(path.join(c, "hooks/demo.py"), rd(path.join(c, "hooks/demo.py")).replace('print("demo ok")\n    sys.exit(0)', `print("demo test")\n    sys.exit(${rc})`));
  return c;
};

test("doctor --deep: a hook whose --test fails is a FAILED deep: line and exit 1 (D21); a passing one is ok", () => {
  const bad = fixturePkg(1);
  const t = installed({ contentDir: bad });
  const r = doc(t, { contentDir: bad, deep: true });
  assert.equal(r.ok, false, r.text);
  assert.match(r.text, /^FAILED deep: \.z0-harness\/hooks\/demo\.py --test failed \(exit 1\)$/m);
  assert.equal(doc(t, { contentDir: bad }).text.includes("deep:"), false, "no --deep, no deep line");
  const good = fixturePkg(0);
  const g = doc(installed({ contentDir: good }), { contentDir: good, deep: true });
  assert.match(g.text, /^ok    deep: the full --test of every shipped hook passed/m);
  assert.deepEqual(failed(g).filter((l) => l.includes("deep")), []);
});

test("doctor: a config.json and a .gitignore the user edited stay ok (D19: edited files of the user are never FAILED)", () => {
  const t = installed();
  w(path.join(t, ".z0-harness/config.json"), '{ "read_limit": 55 }\n');
  w(path.join(t, ".z0-harness/.gitignore"), "state/\nmy-own-line\n");
  const r = doc(t);
  assert.deepEqual(failed(r), [], r.text);
  assert.equal(r.ok, true);
  w(path.join(t, ".z0-harness/prices.tsv"), "edited\n"); // control: an edited ENGINE file is FAILED, so the check above is live
  assert.match(doc(t).text, /^FAILED \.z0-harness\/prices\.tsv is modified \(an engine file\)/m);
});

test("doctor: a partial manifest is FAILED even when every file is in place (D20)", () => {
  const t = installed();
  const mp = path.join(t, ".z0-harness/manifest.json");
  const m = JSON.parse(rd(mp));
  fs.writeFileSync(mp, JSON.stringify({ ...m, partial: true }));
  const r = doc(t);
  assert.equal(r.ok, false);
  assert.match(r.text, /^FAILED kit: the manifest is partial: an install stopped half way/m);
  assert.deepEqual(failed(r).length, 1, r.text);
});
