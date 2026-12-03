import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmp } from "./_tmp.mjs";
import { PY312, KITVENV, ensureKit, fakeUv, brokenUv, realUv } from "./_uv.mjs";
import { install, update, uninstall, status, deepVerify, main, clean, _put, _rand, _gate, _limits, mergeSettings, plan, loadAssistants, checkClaude, checkNode } from "../bin/z0-harness.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.join(HERE, "fixtures/content");
const CLI = path.join(HERE, "../bin/z0-harness.mjs");
const REAL = path.join(HERE, "../content");
const rows = loadAssistants();
const good = (cmd) => ({ stdout: "2.1.400 (Claude Code)\n", status: 0 });
const sha = (b) => createHash("sha256").update(b).digest("hex");
const w = (p, t, mode) => (fs.mkdirSync(path.dirname(p), { recursive: true }), fs.writeFileSync(p, t, mode ? { mode } : undefined));
const rd = (p) => fs.readFileSync(p, "utf8");
const json = (p) => JSON.parse(rd(p));
const content = () => {
  const d = tmp();
  fs.cpSync(FIX, d, { recursive: true });
  return d;
};
const GITENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t.invalid" };
const git = (cwd, ...a) => {
  const r = spawnSync("git", ["-c", "protocol.file.allow=always", ...a], { cwd, encoding: "utf8", env: GITENV });
  assert.equal(r.status, 0, `git ${a.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};
const proj = () => {
  const d = tmp();
  git(d, "init", "-q", "-b", "main");
  git(d, "read-tree", "--empty"); // a normal checkout has an index: without one the push gate is not laid
  return d;
};
const run = (fn, target, o = {}) => {
  const L = [];
  const r = fn({ target, contentDir: FIX, run: good, log: (s) => L.push(s), ...o });
  return { ...r, L, text: L.join("\n") };
};
// a tree listing, to see that nothing was written or that a dir is as before
const tree = (d, rel = "") =>
  fs.readdirSync(path.join(d, rel), { withFileTypes: true }).flatMap((e) => {
    const r = rel ? `${rel}/${e.name}` : e.name;
    return e.isDirectory() ? [r + "/", ...tree(d, r)] : [r];
  });
const PYV = '"$HOME/.local/share/z0-harness/venv-3.12/bin/python"'; // the one interpreter of the hook commands: the user's shared venv
const cmdOf = (n) => `${PYV} -I -B -X pycache_prefix=/dev/null/z0-harness-none "\${CLAUDE_PROJECT_DIR}/.z0-harness/hooks/${n}"`;

test("fresh install: files, manifest, settings entry, config, ledger header, skips", () => {
  const c = content();
  fs.mkdirSync(path.join(c, "hooks/__pycache__"));
  w(path.join(c, "hooks/__pycache__/x.pyc"), "x");
  w(path.join(c, ".DS_Store"), "x");
  const t = proj();
  const r = run(install, t, { contentDir: c, gate: "npm test" });
  assert.equal(r.ok, true, r.text);
  assert.match(r.text, /^installed z0-harness /m);
  const files = tree(t).filter((f) => !f.endsWith("/"));
  for (const f of [
    ".z0-harness/hooks/_hook.py", ".z0-harness/hooks/demo.py", ".z0-harness/bin/tool.py", ".z0-harness/git/pre-push", ".z0-harness/prices.tsv",
    ".claude/agents/implementer.md", ".claude/skills/process/SKILL.md", "_z0-docs/templates/brief.md", "_z0-docs/process.md",
    ".z0-harness/config.json", ".z0-harness/.gitignore", ".z0-harness/manifest.json", ".claude/settings.json", ".git/hooks/pre-push",
    "_z0-docs/ledger.tsv", "_z0-docs/stories/.gitkeep", "_z0-docs/round-tables/.gitkeep",
  ]) assert.ok(files.includes(f), `missing ${f}`);
  assert.ok(!files.some((f) => /pycache|lean|fragment|DS_Store/.test(f)), files.join());
  assert.equal(fs.statSync(path.join(t, ".z0-harness/hooks/demo.py")).mode & 0o111, 0, "a hook is started by the venv python: no exec bit"); // fixture source is 0644
  assert.equal(fs.statSync(path.join(t, ".z0-harness/bin/tool.py")).mode & 0o100, 0o100, "bin tools and git hooks are run as files");
  assert.deepEqual(json(path.join(t, ".z0-harness/config.json")), { gate: "npm test", read_limit: 120, phase_calls: 40, phase_context: 120000, story_branch: "story/{id}" });
  assert.equal(rd(path.join(t, "_z0-docs/ledger.tsv")), "date\tstory\trole\tagent\tmodel\tinput\tcache_read\twrite_5m\twrite_1h\toutput\tcalls\tunits\tnote\n");
  assert.equal(rd(path.join(t, ".z0-harness/.gitignore")), "state/\n__pycache__/\n");
  assert.equal(json(path.join(t, ".claude/settings.json")).hooks.PreToolUse[0].hooks[0].command, cmdOf("demo.py"));
  const m = json(path.join(t, ".z0-harness/manifest.json"));
  assert.deepEqual(m.assistants, ["claude-code"]);
  assert.deepEqual(m.settings, [{ file: ".claude/settings.json", event: "PreToolUse", command: cmdOf("demo.py") }]);
  assert.deepEqual(m.created, { hooks: true, events: ["PreToolUse"], file: true });
  assert.equal(m.prepush.state, "installed");
  const e = m.files.find((f) => f.path === ".claude/agents/implementer.md");
  assert.equal(e.sha256, sha("fixture implementer\n"));
  assert.ok(m.files.every((f) => !f.path.startsWith("/") && !f.path.includes("\\") && !/manifest|ledger|gitkeep/.test(f.path)));
});

test("install over a settings.json with the user's lint hook: kept, ours added", () => {
  const t = proj();
  const lint = { matcher: "Edit", hooks: [{ type: "command", command: "npm run lint" }] };
  w(path.join(t, ".claude/settings.json"), JSON.stringify({ permissions: { allow: ["Bash(ls)"] }, hooks: { PreToolUse: [lint] } }));
  const r = run(install, t);
  assert.equal(r.ok, true, r.text);
  const s = json(path.join(t, ".claude/settings.json"));
  assert.deepEqual(s.permissions, { allow: ["Bash(ls)"] });
  assert.deepEqual(s.hooks.PreToolUse[0], lint);
  assert.equal(s.hooks.PreToolUse[1].hooks[0].command, cmdOf("demo.py"));
  assert.match(r.text, /settings \+ PreToolUse /);
});

test("invalid settings JSON: refused, nothing written", () => {
  const t = proj();
  w(path.join(t, ".claude/settings.json"), "{ not json");
  const before = tree(t);
  assert.throws(() => run(install, t), /settings\.json.*nothing written/);
  assert.deepEqual(tree(t), before);
  assert.equal(rd(path.join(t, ".claude/settings.json")), "{ not json");
});

test("install twice = once (manifest and settings identical, no .new)", () => {
  const t = proj();
  run(install, t);
  const a = [rd(path.join(t, ".z0-harness/manifest.json")), rd(path.join(t, ".claude/settings.json"))];
  const r = run(install, t);
  assert.equal(r.ok, true, r.text);
  assert.deepEqual([rd(path.join(t, ".z0-harness/manifest.json")), rd(path.join(t, ".claude/settings.json"))], a);
  assert.ok(!tree(t).some((f) => f.endsWith(".new")));
  assert.doesNotMatch(r.text, /settings [+-]/);
});

test("update: edited file kept with .new, changed file replaced, vanished engine file removed, vanished edited one stays listed", () => {
  const t = proj();
  const c = content();
  w(path.join(c, "bin/old.py"), "old\n");
  w(path.join(c, "skills/gone/SKILL.md"), "gone skill\n");
  run(install, t, { contentDir: c });
  w(path.join(t, ".claude/agents/implementer.md"), "my edit\n"); // edited
  w(path.join(t, ".z0-harness/prices.tsv"), "my prices\n"); // edited, and it will leave the kit
  w(path.join(c, "templates/brief.md"), "brief v2\n"); // changed upstream, unedited locally
  w(path.join(c, "agents/implementer.md"), "implementer v2\n");
  for (const f of ["bin/old.py", "prices.tsv", "skills/gone"]) fs.rmSync(path.join(c, f), { recursive: true });
  const r = run(update, t, { contentDir: c });
  assert.equal(r.ok, true, r.text);
  assert.equal(rd(path.join(t, ".claude/agents/implementer.md")), "my edit\n");
  assert.equal(rd(path.join(t, ".claude/agents/implementer.md.new")), "implementer v2\n");
  assert.deepEqual(r.kept, [".claude/agents/implementer.md"]);
  assert.equal(rd(path.join(t, "_z0-docs/templates/brief.md")), "brief v2\n");
  assert.ok(!fs.existsSync(path.join(t, ".z0-harness/bin/old.py")), "unedited, left the kit, in the engine folder: removed");
  assert.equal(rd(path.join(t, ".z0-harness/prices.tsv")), "my prices\n");
  assert.deepEqual(r.left, [".z0-harness/prices.tsv"]);
  // outside the engine folder a file that left the kit is not removed on a manifest's word
  assert.equal(rd(path.join(t, ".claude/skills/gone/SKILL.md")), "gone skill\n");
  assert.match(r.text, /ignored \(not in the plan\): \.claude\/skills\/gone\/SKILL\.md/);
  const m = json(path.join(t, ".z0-harness/manifest.json"));
  assert.equal(m.files.find((f) => f.path === ".claude/agents/implementer.md").sha256, sha("fixture implementer\n")); // still the old sha: status says modified
  assert.ok(m.files.some((f) => f.path === ".z0-harness/prices.tsv") && !m.files.some((f) => f.path === ".z0-harness/bin/old.py"), "the edited one stays listed");
  const st = run(status, t, { contentDir: c });
  assert.equal(st.ok, false);
  assert.match(st.text, /^modified {1,}\.z0-harness\/prices\.tsv/m);
  const u = run(uninstall, t, { contentDir: c });
  assert.match(u.text, /left: \.z0-harness\/prices\.tsv \(edited\)/);
  assert.equal(rd(path.join(t, ".z0-harness/prices.tsv")), "my prices\n");
  // an engine-folder file that left the kit but was edited is a CONFLICT (python would import it): refused before any write
  const t2 = proj();
  const c2 = content();
  w(path.join(c2, "bin/old2.py"), "old2\n");
  run(install, t2, { contentDir: c2 });
  w(path.join(t2, ".z0-harness/bin/old2.py"), "my edit\n");
  fs.rmSync(path.join(c2, "bin/old2.py"));
  w(path.join(c2, "templates/brief.md"), "v2\n");
  const r2 = run(update, t2, { contentDir: c2 });
  assert.equal(r2.ok, false);
  assert.match(r2.text, /FAILED: CONFLICT: \.z0-harness\/bin\/old2\.py\nnothing written; move or delete \.z0-harness\/bin\/old2\.py \(not ours, or edited by you\), then run update again/);
  assert.equal(rd(path.join(t2, "_z0-docs/templates/brief.md")), "fixture brief\n");
});

test("update without a manifest refuses", () => {
  assert.throws(() => run(update, proj()), /nothing to update/);
});

test("update keeps the first install's `created` and adds the events created later", () => {
  const t = proj();
  const c = content();
  const orig = { a: 1 };
  w(path.join(t, ".claude/settings.json"), JSON.stringify(orig));
  run(install, t, { contentDir: c });
  assert.deepEqual(json(path.join(t, ".z0-harness/manifest.json")).created, { hooks: true, events: ["PreToolUse"] });
  w(path.join(c, "hooks/stop.fragment.json"), JSON.stringify({ hooks: { SubagentStop: [{ hooks: [{ type: "command", command: cmdOf("demo.py") }] }] } }));
  run(update, t, { contentDir: c });
  run(update, t, { contentDir: c });
  assert.deepEqual(json(path.join(t, ".z0-harness/manifest.json")).created, { hooks: true, events: ["PreToolUse", "SubagentStop"] });
  const r = run(uninstall, t);
  assert.equal(r.ok, true);
  assert.deepEqual(json(path.join(t, ".claude/settings.json")), orig);
});

test("uninstall removes ours, leaves the user's hook, an edited file and _z0-docs/", () => {
  const t = proj();
  const lint = { matcher: "Edit", hooks: [{ type: "command", command: "npm run lint" }] };
  w(path.join(t, ".claude/settings.json"), JSON.stringify({ hooks: { PreToolUse: [lint] } }));
  w(path.join(t, "README.md"), "mine\n");
  run(install, t);
  w(path.join(t, ".claude/agents/implementer.md"), "my edit\n");
  w(path.join(t, ".z0-harness/state/hooks.log"), "x\n");
  w(path.join(t, "_z0-docs/stories/1/brief.md"), "my work\n");
  const r = run(uninstall, t);
  assert.equal(r.ok, true, r.text);
  assert.deepEqual(json(path.join(t, ".claude/settings.json")), { hooks: { PreToolUse: [lint] } });
  assert.equal(rd(path.join(t, ".claude/agents/implementer.md")), "my edit\n");
  assert.match(r.text, /left: \.claude\/agents\/implementer\.md \(edited\)/);
  assert.equal(rd(path.join(t, "_z0-docs/stories/1/brief.md")), "my work\n");
  assert.ok(fs.existsSync(path.join(t, "_z0-docs/templates/brief.md")) && fs.existsSync(path.join(t, "_z0-docs/ledger.tsv")));
  assert.ok(!fs.existsSync(path.join(t, ".z0-harness")), "engine folder gone, state included");
  assert.ok(!fs.existsSync(path.join(t, ".claude/skills")) && !fs.existsSync(path.join(t, ".git/hooks/pre-push")));
  assert.ok(fs.existsSync(path.join(t, ".git/hooks")), "folders under .git stay");
});

test("uninstall of a clean install leaves the project as before, except _z0-docs/", () => {
  const t = proj();
  w(path.join(t, "src/a.txt"), "a");
  const before = tree(t);
  run(install, t);
  run(uninstall, t);
  assert.deepEqual(tree(t).filter((f) => !f.startsWith("_z0-docs")), before);
});

test("uninstall stops with nothing removed when settings.json is not valid JSON", () => {
  const t = proj();
  run(install, t);
  w(path.join(t, ".claude/settings.json"), "{ broken");
  const before = tree(t);
  assert.throws(() => uninstall({ target: t, log() {} }), /nothing removed/);
  assert.deepEqual(tree(t), before);
});

test("a fragment that points to a missing hook: exit 1, never `installed`", () => {
  const c = content();
  w(path.join(c, "hooks/ghost.fragment.json"), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: cmdOf("ghost.py") }] }] } }));
  const t = proj();
  const before = tree(t);
  assert.throws(() => run(install, t, { contentDir: c }), /\.z0-harness\/hooks\/ghost\.py is not a hook of this install \(wired by Stop\); nothing written/);
  assert.deepEqual(tree(t), before);
});

// A second, good hook next to demo.py, so a test can see that the rest of the install is reported correctly when one hook is broken.
const withSecond = (c) => {
  fs.copyFileSync(path.join(c, "hooks/demo.py"), path.join(c, "hooks/second.py"));
  w(path.join(c, "hooks/second.fragment.json"), rd(path.join(c, "hooks/demo.fragment.json")).replace("demo.py", "second.py"));
  return c;
};
const DEMO = rd(path.join(FIX, "hooks/demo.py"));

test("smoke: a broken hook is FAILED by name (syntax error, exit 1, stderr, silence, a refusal, no _hook.py); the others and the files are reported right", () => {
  const broken = {
    "a syntax error": ["demo.py", "def (:\n", /exit 1: .*SyntaxError/s],
    "exit 1 after a good answer": ["demo.py", DEMO + "sys.exit(1)\n", /exit 1/],
    "exit 0 but a traceback on stderr": ["demo.py", DEMO + "import sys\nsys.stderr.write('Traceback (most recent call last):\\n')\n", /stderr: Traceback/],
    "exit 0, no log line (what `true` does)": ["demo.py", "import sys\nsys.stdin.read()\n", /did not log `allow`/],
    "asks instead of allowing": ["demo.py", DEMO + "print('{\"hookSpecificOutput\": {\"permissionDecision\": \"ask\"}}')\n", /refused a plain Read/],
    "stops the session": ["demo.py", DEMO + "print('{\"continue\": false}')\n", /refused a plain Read/],
    "refuses a plain Read": ["demo.py", DEMO + "print('{\"decision\": \"block\", \"reason\": \"x\"}')\n", /refused a plain Read/],
    "prints text": ["demo.py", DEMO + "print('hello')\n", /stdout is not JSON/],
  };
  for (const [name, [file, src, re]] of Object.entries(broken)) {
    const c = withSecond(content());
    w(path.join(c, "hooks", file), src);
    const t = proj();
    const r = run(install, t, { contentDir: c });
    assert.equal(r.ok, false, name);
    assert.match(r.text, new RegExp(`FAILED: \\.z0-harness/hooks/demo\\.py smoke failed \\(`), name);
    assert.match(r.text, re, name);
    assert.doesNotMatch(r.text, /second\.py smoke failed/, name);
    assert.doesNotMatch(r.text, /\binstalled\b/, name);
    assert.ok(fs.existsSync(path.join(t, ".z0-harness/manifest.json")) && fs.existsSync(path.join(t, ".z0-harness/hooks/second.py")), `${name}: the files are laid and listed`);
    assert.equal(json(path.join(t, ".claude/settings.json")).hooks.PreToolUse.length, 2, name);
  }
  const c = withSecond(content());
  fs.rmSync(path.join(c, "hooks/_hook.py")); // demo.py and second.py both import it
  const r = run(install, proj(), { contentDir: c });
  assert.match(r.text, /FAILED: \.z0-harness\/hooks\/demo\.py smoke failed \(exit 1: .*ModuleNotFoundError/s);
  assert.match(r.text, /FAILED: \.z0-harness\/hooks\/second\.py smoke failed/);
  const ok = run(install, proj(), { contentDir: withSecond(content()) }); // the control: both fine
  assert.equal(ok.ok, true, ok.text);
  assert.match(ok.text, /^installed z0-harness .* 2 hook entries/m);
});

test("smoke: the hook is started by the shipped command with CLAUDE_PROJECT_DIR = a temp project, never the target; the temp project is removed", () => {
  const c = content();
  const mark = path.join(tmp(), "seen.json");
  w(path.join(c, "hooks/demo.py"), DEMO + `import json\nopen(${JSON.stringify(mark)}, "w").write(json.dumps({"dir": os.environ["CLAUDE_PROJECT_DIR"], "cwd": os.getcwd(), "py": [k for k in os.environ if k.startswith("PYTHON")]}))\n`);
  const t = proj();
  const before = tree(t);
  process.env.PYTHONSTARTUP = "/nonexistent";
  let r;
  try {
    r = run(install, t, { contentDir: c });
  } finally {
    delete process.env.PYTHONSTARTUP;
  }
  assert.equal(r.ok, true, r.text);
  const seen = json(mark);
  assert.notEqual(seen.dir, t);
  assert.equal(path.basename(seen.cwd), path.basename(seen.dir), "the hook runs in the temp project");
  assert.ok(!seen.py.includes("PYTHONSTARTUP"), "a PYTHON* variable of the caller does not reach the hook");
  assert.ok(!fs.existsSync(seen.dir), "the temp project is removed");
  assert.ok(!tree(t).some((f) => f.includes("state")), "nothing written into the target by the check: " + tree(t).filter((f) => f.includes("state")));
  assert.ok(before.length < tree(t).length);
});

test("smoke: a hook that hangs is FAILED within its time, the next ones are still tried; hooks left without time are FAILED too; bounded in total", () => {
  const c = withSecond(content());
  w(path.join(c, "hooks/demo.py"), "import time\ntime.sleep(60)\n");
  const t = proj();
  const t0 = Date.now();
  const r = child(`const L = []; const r = z.install({ target: ${JSON.stringify(t)}, contentDir: ${JSON.stringify(c)}, run: good, smokeMs: 700, log: (s) => L.push(s) }); console.log(JSON.stringify({ ok: r.ok, L }));`);
  assert.equal(r.status, 0, `no answer in time: ${r.stderr}`);
  assert.ok(Date.now() - t0 < 15000);
  const out = JSON.parse(r.stdout);
  assert.equal(out.ok, false);
  assert.match(out.L.join("\n"), /demo\.py smoke failed \(no answer in 0\.7 s\)/);
  assert.doesNotMatch(out.L.join("\n"), /second\.py smoke failed/);
  // total budget: three hooks that hang, 800 ms each but 1.2 s in all
  const c3 = withSecond(content());
  fs.copyFileSync(path.join(c3, "hooks/second.py"), path.join(c3, "hooks/third.py"));
  w(path.join(c3, "hooks/third.fragment.json"), rd(path.join(c3, "hooks/demo.fragment.json")).replace("demo.py", "third.py"));
  for (const n of ["demo", "second", "third"]) w(path.join(c3, `hooks/${n}.py`), "import time\ntime.sleep(60)\n");
  const t1 = Date.now();
  const r3 = child(`const L = []; const r = z.install({ target: ${JSON.stringify(proj())}, contentDir: ${JSON.stringify(c3)}, run: good, smokeMs: 800, smokeTotalMs: 1200, log: (s) => L.push(s) }); console.log(JSON.stringify({ ok: r.ok, L }));`);
  assert.equal(r3.status, 0, r3.stderr);
  assert.ok(Date.now() - t1 < 10000);
  const o3 = JSON.parse(r3.stdout).L.join("\n");
  assert.match(o3, /demo\.py smoke failed \(no answer in 0\.8 s\)/);
  assert.match(o3, /second\.py smoke failed \(no answer in 0\.4 s\)/);
  assert.match(o3, /third\.py smoke not run \(the 1\.2 s budget/);
});

test("smoke: the real hooks pass; install of the real content takes seconds, not minutes (measured, bound 60 s)", () => {
  const t = proj();
  const t0 = Date.now();
  const r = run(install, t, { contentDir: REAL });
  const ms = Date.now() - t0;
  console.log(`# install of the real content: ${ms} ms`);
  assert.equal(r.ok, true, r.text);
  assert.ok(ms < 60000, `${ms} ms`);
  assert.ok(!tree(t).some((f) => f.includes("__pycache__") || f.startsWith(".z0-harness/state")), "the check leaves nothing in the project");
});

test("--deep: deepVerify runs the full --test of each PACKAGE hook, reports each failure, a differing installed hook is reported (not run); install/update/status take the flag", () => {
  const c = withSecond(content());
  w(path.join(c, "hooks/demo.py"), DEMO.replace('print("demo ok")\n    sys.exit(0)', 'sys.stderr.write("selftest says no\\n")\n    sys.exit(7)'));
  const t = proj();
  assert.equal(run(install, t, { contentDir: c }).ok, true); // the smoke does not run --test
  let bad = deepVerify(t, { contentDir: c });
  assert.equal(bad.length, 1, bad.join("\n"));
  assert.match(bad[0], /^\.z0-harness\/hooks\/demo\.py --test failed \(exit 7\)$/);
  const r = run(install, proj(), { contentDir: c, deep: true });
  assert.equal(r.ok, false);
  assert.match(r.text, /FAILED: \.z0-harness\/hooks\/demo\.py --test failed \(exit 7\)/);
  assert.doesNotMatch(r.text, /second\.py --test failed/);
  assert.match(run(status, t, { contentDir: c, deep: true }).text, /FAILED: \.z0-harness\/hooks\/demo\.py --test failed/);
  assert.equal(run(status, t, { contentDir: c }).ok, true, "without the flag status does not run the suites");
  // an edited installed hook is reported and not run (the package copy is what runs)
  w(path.join(t, ".z0-harness/hooks/second.py"), "import time\ntime.sleep(60)\n");
  assert.match(deepVerify(t, { contentDir: c }).join("\n"), /second\.py is modified in the project/);
  // a hang is stopped by ms
  const c2 = content();
  w(path.join(c2, "hooks/demo.py"), DEMO.replace('print("demo ok")', "import time; time.sleep(60)"));
  const t2 = proj();
  run(install, t2, { contentDir: c2 });
  const t0 = Date.now();
  assert.match(deepVerify(t2, { ms: 500, contentDir: c2 }).join("\n"), /demo\.py --test failed \(.*ETIMEDOUT/);
  assert.ok(Date.now() - t0 < 10000);
  assert.throws(() => deepVerify(proj(), { contentDir: c }), /not installed/);
  // the good control
  const c3 = withSecond(content());
  const t3 = proj();
  run(install, t3, { contentDir: c3 });
  assert.deepEqual(deepVerify(t3, { contentDir: c3 }), []);
});

test("--deep never runs a file of the project: a planted hook whose sha is in the manifest, a planted unchecked pyc, with the flags that shipped", () => {
  for (const kind of ["manifest-matching hook", "planted pyc"]) {
    const marks = tmp();
    const mark = path.join(marks, "m");
    const c = content();
    const t = proj();
    assert.equal(run(install, t, { contentDir: c }).ok, true);
    if (kind === "planted pyc") {
      // what python -B (no pycache_prefix) would load for `import _hook`: a pyc with no source check; the fixture's real pyc is replaced by one that writes the mark
      const dir = path.join(t, ".z0-harness/hooks/__pycache__");
      fs.mkdirSync(dir, { recursive: true });
      const gen = spawnSync(PY312, ["-c", `import py_compile, sys, os; d = sys.argv[2]; f = os.path.join(d, "_hook.py"); open(f, "w").write(${JSON.stringify(py(mark))}); py_compile.compile(f, cfile=sys.argv[1], invalidation_mode=py_compile.PycInvalidationMode.UNCHECKED_HASH)`, path.join(dir, `_hook.cpython-${spawnSync(PY312, ["-c", "import sys; print('%d%d' % sys.version_info[:2])"], { encoding: "utf8" }).stdout.trim()}.pyc`), tmp()], { encoding: "utf8" });
      assert.equal(gen.status, 0, gen.stderr);
    } else {
      const p = path.join(t, ".z0-harness/hooks/demo.py");
      w(p, py(mark) + "import sys\nsys.exit(0)\n");
      const m = json(path.join(t, ".z0-harness/manifest.json"));
      m.files.find((f) => f.path === ".z0-harness/hooks/demo.py").sha256 = sha(fs.readFileSync(p));
      w(path.join(t, ".z0-harness/manifest.json"), JSON.stringify(m));
    }
    for (const [name, fn] of [["status", status], ["update", update], ["install", install]]) {
      const x = run(fn, t, { contentDir: c, deep: true });
      assert.deepEqual(fs.readdirSync(marks), [], `${kind}: ${name} ran a file of the project:\n${x.text}`);
    }
  }
});

test("--deep runs the package copy in a temp project: cwd and CLAUDE_PROJECT_DIR are the temp dir, no PYTHON* variable of the caller, the whole .z0-harness/ is there", () => {
  const c = content();
  w(path.join(c, "prices.tsv"), "*\t5\t0.1\n");
  const mark = path.join(tmp(), "seen.json");
  w(path.join(c, "hooks/demo.py"), DEMO.replace('print("demo ok")', `import json; json.dump({"dir": os.environ["CLAUDE_PROJECT_DIR"], "cwd": os.getcwd(), "env": [k for k in os.environ if k.startswith("PYTHON")], "prices": os.path.exists(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "prices.tsv")), "tool": os.path.exists(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "bin", "tool.py"))}, open(${JSON.stringify(mark)}, "w")); print("demo ok")`));
  const t = proj();
  assert.equal(run(install, t, { contentDir: c }).ok, true);
  process.env.PYTHONSTARTUP = "/nonexistent";
  let bad;
  try {
    bad = deepVerify(t, { contentDir: c });
  } finally {
    delete process.env.PYTHONSTARTUP;
  }
  assert.deepEqual(bad, []);
  const seen = json(mark);
  assert.ok(!seen.env.includes("PYTHONSTARTUP"), "no PYTHON* variable of the caller reaches the --test");
  assert.equal(path.basename(seen.cwd), path.basename(seen.dir), "cwd is the temp project");
  assert.ok(!seen.dir.startsWith(t) && !seen.cwd.includes(path.basename(t)), "not the target");
  assert.ok(seen.prices && seen.tool, "prices.tsv and bin/ sit next to hooks/, as installed");
});

test("--deep on the real content runs every full hook suite (slow: skipped unless Z0_DEEP=1, which bin/check sets for its one node run)", { skip: process.env.Z0_DEEP !== "1" }, () => {
  const t = proj();
  assert.equal(run(install, t, { contentDir: REAL }).ok, true);
  assert.deepEqual(deepVerify(t, { ms: 300000, contentDir: REAL }), []);
});

test("the CLI flag --deep: usage lists it, status and install run the suites", async () => {
  const c = content();
  w(path.join(c, "hooks/demo.py"), DEMO.replace('print("demo ok")\n    sys.exit(0)', "sys.exit(7)"));
  const t = proj();
  const E = [];
  const L = [];
  assert.equal(await main(["install", "-y", "--deep", "--directory", t], { contentDir: c, run: good, log: (x) => L.push(x), err: (x) => E.push(x) }), 1);
  assert.match(L.join("\n"), /demo\.py --test failed \(exit 7\)/);
  assert.equal(await main(["status", "--deep", "--directory", t], { contentDir: c, log: (x) => L.push(x), err() {} }), 1);
  assert.equal(await main(["status", "--directory", t], { contentDir: c, log() {}, err() {} }), 0);
  assert.equal(await main(["bogus", "--directory", t], { err: (x) => E.push(x) }), 2);
  assert.match(E.join(""), /--deep/);
});

test("pre-push: laid only if absent; an existing one or core.hooksPath is not touched", () => {
  const mine = "#!/bin/sh\necho mine\n";
  let t = proj();
  w(path.join(t, ".git/hooks/pre-push"), mine);
  let r = run(install, t);
  assert.equal(rd(path.join(t, ".git/hooks/pre-push")), mine);
  assert.match(r.text, /add this line to your pre-push hook: .*\.z0-harness\/git\/pre-push/);
  assert.equal(json(path.join(t, ".z0-harness/manifest.json")).prepush.state, "present");
  run(uninstall, t);
  assert.equal(rd(path.join(t, ".git/hooks/pre-push")), mine);

  t = proj();
  w(path.join(t, ".git/config"), "[core]\n\thooksPath = .husky\n");
  r = run(install, t);
  assert.ok(!fs.existsSync(path.join(t, ".git/hooks/pre-push")));
  assert.match(r.text, /add this line/);
  assert.equal(json(path.join(t, ".z0-harness/manifest.json")).prepush.state, "hooks-path");

  t = tmp(); // no .git at all
  assert.match(run(install, t).text, /pre-push not laid \(no \.git here: not a git repository\)/);

  t = proj(); // ours, then edited: not removed by uninstall
  run(install, t);
  assert.equal(rd(path.join(t, ".git/hooks/pre-push")), rd(path.join(FIX, "git/pre-push")));
  w(path.join(t, ".git/hooks/pre-push"), "edited\n");
  assert.match(run(uninstall, t).text, /left: \.git\/hooks\/pre-push \(edited\)/);
  assert.equal(rd(path.join(t, ".git/hooks/pre-push")), "edited\n");
});

test("-t cursor alone says that no skill is laid; with claude-code, or for codex, the old message", () => {
  const r = run(install, proj(), { tools: ["cursor"] });
  assert.equal(r.ok, true, r.text);
  assert.match(r.text, /cursor: no skill laid \(add -t claude-code to lay \.claude\/skills, which Cursor also reads\); process not enforced/);
  assert.doesNotMatch(r.text, /relies on the agent obeying the skill/);
  const r2 = run(install, proj(), { tools: ["cursor", "codex"] });
  assert.match(r2.text, /cursor: no skill laid/);
  assert.match(r2.text, /process not enforced on codex: it relies on the agent obeying the skill/);
  const r3 = run(install, proj(), { tools: ["cursor", "claude-code"] });
  assert.match(r3.text, /process not enforced on cursor: it relies on the agent obeying the skill/);
  assert.doesNotMatch(r3.text, /no skill laid/);
});

test("-t codex: skills in .agents/skills, no settings change, the advice label; cursor gets no skills copy", () => {
  const t = proj();
  const r = run(install, t, { tools: ["codex"] });
  assert.equal(r.ok, true, r.text);
  assert.match(r.text, /process not enforced on codex: it relies on the agent obeying the skill/);
  assert.ok(fs.existsSync(path.join(t, ".agents/skills/process/SKILL.md")));
  assert.ok(fs.existsSync(path.join(t, "_z0-docs/process.md")) && fs.existsSync(path.join(t, "_z0-docs/templates/brief.md")));
  assert.ok(!fs.existsSync(path.join(t, ".claude")) && !fs.existsSync(path.join(t, ".z0-harness/hooks")) && !fs.existsSync(path.join(t, ".git/hooks/pre-push")));
  assert.deepEqual(json(path.join(t, ".z0-harness/manifest.json")).assistants, ["codex"]);
  const p = plan(FIX, rows.filter((x) => x.id === "cursor")).map((e) => e.rel);
  assert.ok(!p.some((x) => x.includes("skills")) && p.includes("_z0-docs/process.md"));
  assert.throws(() => run(install, proj(), { tools: ["nope"] }), /unknown assistant: nope/);
  // a later claude-code install keeps codex
  const r2 = run(install, t, { tools: ["claude-code"] });
  assert.deepEqual(json(path.join(t, ".z0-harness/manifest.json")).assistants, ["codex", "claude-code"]);
  assert.ok(fs.existsSync(path.join(t, ".claude/skills/process/SKILL.md")) && r2.ok);
});

test("--list-tools, --help, doctor and cache", async () => {
  const L = [];
  const E = [];
  assert.equal(await main(["--list-tools"], { log: (s) => L.push(s), err: (s) => E.push(s) }), 0);
  assert.equal(L.length, 5);
  assert.match(L[0], /^claude-code .*enforced/);
  assert.ok(L.slice(1).every((l) => /hooks: none/.test(l)));
  assert.equal(await main(["--help"], { log: (s) => L.push(s) }), 0);
  E.length = 0;
  const empty = tmp();
  const D = [];
  assert.equal(await main(["doctor", "--offline", "--directory", empty], { log: (s) => D.push(s), err: (s) => E.push(s) }), 1); // nothing installed there
  assert.match(D.join("\n"), /^FAILED kit: not installed/);
  assert.equal(E.length, 0);
  E.length = 0;
  assert.equal(await main(["cache"], { err: (s) => E.push(s) }), 2); // story 10: needs 1h or 5m
  assert.match(E[0], /cache needs 1h or 5m/);
  assert.equal(await main(["frobnicate"], { err() {} }), 2);
});

test("hostile manifest paths are refused, nothing outside the target is touched", () => {
  for (const bad of ["../x", "a/../../x", "/etc/hostname-x", "a\\..\\x", ""]) {
    const base = tmp();
    const t = path.join(base, "p");
    fs.mkdirSync(t);
    w(path.join(base, "x"), "outside\n");
    w(path.join(t, ".z0-harness/manifest.json"), JSON.stringify({ version: "1", assistants: ["claude-code"], files: [{ path: bad, sha256: sha("outside\n") }] }));
    for (const fn of [uninstall, status, update]) assert.throws(() => fn({ target: t, contentDir: FIX, run: good, log() {} }), /manifest path refused/, bad);
    assert.equal(rd(path.join(base, "x")), "outside\n");
  }
});

test("symlinks: settings.json and .claude are not written through; a symlinked kit file is skipped", () => {
  let base = tmp();
  let t = path.join(base, "p");
  fs.mkdirSync(path.join(t, ".claude"), { recursive: true });
  w(path.join(base, "victim.json"), "{}\n");
  fs.symlinkSync(path.join(base, "victim.json"), path.join(t, ".claude/settings.json"));
  assert.throws(() => run(install, t), /symlink at \.claude\/settings\.json; nothing written/);
  assert.equal(rd(path.join(base, "victim.json")), "{}\n");
  assert.ok(!fs.existsSync(path.join(t, ".z0-harness")));

  base = tmp();
  t = path.join(base, "p");
  fs.mkdirSync(t);
  fs.mkdirSync(path.join(base, "elsewhere"));
  fs.symlinkSync(path.join(base, "elsewhere"), path.join(t, ".claude"));
  assert.throws(() => run(install, t), /symlink at \.claude/);
  assert.deepEqual(fs.readdirSync(path.join(base, "elsewhere")), []);

  base = tmp();
  t = path.join(base, "p");
  fs.mkdirSync(path.join(t, ".claude/agents"), { recursive: true });
  w(path.join(base, "victim.md"), "victim\n");
  fs.symlinkSync(path.join(base, "victim.md"), path.join(t, ".claude/agents/implementer.md"));
  const r = run(install, t);
  assert.equal(r.ok, false);
  assert.match(r.text, /FAILED: CONFLICT: \.claude\/agents\/implementer\.md is a symlink to .*victim\.md; remove the link yourself, then run install again\nnothing written$/m);
  assert.ok(!fs.existsSync(path.join(t, ".z0-harness")), "refused before any write");
  assert.equal(rd(path.join(base, "victim.md")), "victim\n");
  assert.ok(!fs.existsSync(path.join(t, ".claude/agents/implementer.md.new")));
});

test("uninstall does not remove through a symlinked folder", () => {
  const base = tmp();
  const t = path.join(base, "p");
  fs.mkdirSync(t);
  run(install, t);
  fs.renameSync(path.join(t, ".claude/skills"), path.join(base, "moved"));
  fs.symlinkSync(path.join(base, "moved"), path.join(t, ".claude/skills"));
  const r = run(uninstall, t);
  assert.match(r.text, /left: \.claude\/skills\/process\/SKILL\.md \(symlink at/);
  assert.equal(rd(path.join(base, "moved/process/SKILL.md")), "fixture skill\n");
});

test("status: ok, then modified, missing file, missing settings entry", () => {
  const t = proj();
  run(install, t);
  let r = run(status, t);
  assert.equal(r.ok, true);
  assert.match(r.text, /^z0-harness .*claude-code/);
  assert.match(r.text, /present {2}PreToolUse /);
  w(path.join(t, ".z0-harness/bin/tool.py"), "changed\n");
  fs.unlinkSync(path.join(t, ".claude/skills/process/SKILL.md"));
  fs.writeFileSync(path.join(t, ".claude/settings.json"), "{}\n");
  r = run(status, t);
  assert.equal(r.ok, false);
  assert.match(r.text, /^modified {1,}\.z0-harness\/bin\/tool\.py/m);
  assert.match(r.text, /^missing {1,}\.claude\/skills\/process\/SKILL\.md/m);
  assert.match(r.text, /^missing {2}PreToolUse /m);
});

test("without -y and without a terminal: refuses with a usage line, writes nothing", async () => {
  const t = tmp();
  const E = [];
  assert.equal(await main(["install", "--directory", t], { err: (s) => E.push(s), isTTY: false, ask: async () => { throw new Error("asked"); } }), 2);
  assert.match(E.join("\n"), /pass -y.*\nusage:/);
  assert.deepEqual(fs.readdirSync(t), []);
  const r = spawnSync("node", [CLI, "install", "--directory", t], { encoding: "utf8", input: "", timeout: 10000 });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage:/);
  assert.deepEqual(fs.readdirSync(t), []);
});

test("with a terminal and no -y: asks assistants and gate (defaults on empty answers)", async () => {
  const t = proj();
  const asked = [];
  const answers = ["codex,claude-code", "npm run ci"];
  const code = await main(["--directory", t], { contentDir: FIX, run: good, log() {}, err() {}, isTTY: true, ask: async (q) => (asked.push(q), answers.shift()) });
  assert.equal(code, 0);
  assert.equal(asked.length, 2);
  assert.equal(json(path.join(t, ".z0-harness/config.json")).gate, "npm run ci");
  assert.deepEqual(json(path.join(t, ".z0-harness/manifest.json")).assistants, ["codex", "claude-code"]);
  const t2 = proj();
  await main(["--directory", t2], { contentDir: FIX, run: good, log() {}, err() {}, isTTY: true, ask: async () => "" });
  assert.equal(json(path.join(t2, ".z0-harness/config.json")).gate, "make check");
  assert.deepEqual(json(path.join(t2, ".z0-harness/manifest.json")).assistants, ["claude-code"]);
});

test("main: -y with -t, exit codes", async () => {
  const t = proj();
  assert.equal(await main(["install", "-t", "claude-code", "-y", "--directory", t], { contentDir: FIX, run: good, log() {}, err() {} }), 0);
  assert.equal(await main(["status", "--directory", t], { contentDir: FIX, log() {}, err() {} }), 0);
  assert.equal(await main(["uninstall", "--directory", t], { contentDir: FIX, log() {}, err() {} }), 0);
  assert.equal(await main(["status", "--directory", t], { contentDir: FIX, log() {}, err() {} }), 1);
  assert.equal(await main(["install", "-y", "--directory", path.join(t, "nope")], { err() {} }), 1);
});

test("version checks on fake --version outputs", () => {
  const fake = (out) => () => ({ stdout: out, stderr: "", status: 0 });
  const missing = () => ({ error: new Error("ENOENT"), status: null });
  const junk = (out, status = 0) => () => ({ stdout: out, stderr: "", status });
  assert.equal(checkClaude(fake("2.1.295 (Claude Code)\n")).ok, true);
  assert.equal(checkClaude(fake("2.1.294 (Claude Code)\n")).ok, false);
  assert.equal(checkClaude(fake("2.0.999 (Claude Code)\n")).ok, false);
  assert.equal(checkClaude(fake("3.0.0\n")).ok, true);
  assert.equal(checkClaude(fake("2.1.1000 (Claude Code)\n")).ok, true);
  assert.equal(checkClaude(missing).ok, null);
  // exit status and the start of the output decide: a later v8.9.1 in an error text is not a version
  assert.equal(checkClaude(junk("Error: cannot find module /x/v8.9.1\n", 1)).ok, null);
  assert.equal(checkClaude(junk("Error: cannot find module /x/v8.9.1\n")).ok, null);
  assert.equal(checkClaude(junk("2.1.300 (Claude Code)", 1)).ok, null);
  assert.equal(checkClaude(junk("v2.1.300")).ok, true);
  assert.equal(checkNode("20.0.0").ok, true);
  assert.equal(checkNode("18.19.0").ok, false);
});

test("install refuses an old claude or a failing uv before writing; a missing claude only warns", () => {
  const t0 = proj();
  const before0 = tree(t0);
  assert.throws(() => run(install, t0, { run: () => ({ stdout: "2.1.200", status: 0 }) }), /claude 2\.1\.200 is older/);
  assert.deepEqual(tree(t0), before0);
  for (const why of ["offline", "the download does not match the pinned sha256"]) { // no uv, no network, a wrong hash: nothing is written, the reason and the manual route are said
    for (const fn of [install, update]) {
      const t = proj();
      if (fn === update) {
        run(install, t);
        assert.equal(run(update, t, { uv: brokenUv(why) }).ok, true); // a working shared venv needs no uv (story 25)
      }
      fs.rmSync(KITVENV, { recursive: true, force: true }); // no shared venv: install and update need uv to make it
      const before = tree(t);
      assert.throws(() => run(fn, t, { uv: brokenUv(why) }), (e) => e.message.includes(why) && /install uv yourself: https:\/\/docs\.astral\.sh\/uv\//.test(e.message));
      assert.deepEqual(tree(t), before, `${fn.name} with a failing uv left something`);
      ensureKit();
    }
  }
  const r = run(install, proj(), { run: () => ({ error: new Error("x") }) });
  assert.equal(r.ok, true);
  assert.match(r.text, /warning: claude not found/);
  assert.throws(() => run(install, proj(), { node: "18.0.0" }), /node 18\.0\.0 is older/);
  const t = proj(); // codex only: no claude/python needed
  assert.equal(run(install, t, { tools: ["codex"], run: () => ({ error: new Error("x") }), node: "18.0.0" }).ok, true);
});

test("text from project files is cleaned before it is printed (ESC, C0, DEL, C1)", async () => {
  assert.equal(clean("a\x1b[31mb\nc\x7fd\u009be\tf"), "a?[31mb?c?d?e?f");
  const evil = ".z0-harness/x\x1b]0;pwned\x07\nFAKE: ok\u009b";
  const t = proj();
  run(install, t);
  const mp = path.join(t, ".z0-harness/manifest.json");
  const m = json(mp);
  m.files.push({ path: evil, sha256: "0" });
  m.settings.push({ file: ".claude/settings.json", event: "Stop", command: "run \x1b[2J" + cmdOf("demo.py") });
  fs.writeFileSync(mp, JSON.stringify(m));
  const r = run(status, t);
  assert.match(r.text, /missing {1,}\.z0-harness\/x\?\]0;pwned\?\?FAKE: ok\?/);
  assert.doesNotMatch(r.text, /[\x00-\x08\x0b-\x1f\x7f-\x9f]/);
  assert.ok(r.L.every((l) => !/[\x00-\x1f\x7f-\x9f]/.test(l)));
  const u = run(uninstall, t);
  assert.ok(u.L.every((l) => !/[\x00-\x1f\x7f-\x9f]/.test(l)));
  // an escape sequence in a path that is refused (../) is cleaned in the error too
  const E = [];
  w(path.join(t, ".z0-harness/manifest.json"), JSON.stringify({ version: "1", assistants: [], files: [{ path: "../\x1b[2Jx", sha256: "0" }] }));
  assert.equal(await main(["status", "--directory", t], { log() {}, err: (s) => E.push(s) }), 1);
  assert.match(E.join(""), /manifest path refused: "\.\.\//);
  assert.doesNotMatch(E.join(""), /[\x00-\x1f\x7f-\x9f]/);
});

test("our hook entries have ONE command shape: anything else is refused before the first write", () => {
  const good = cmdOf("demo.py");
  const bad = [
    '"${CLAUDE_PROJECT_DIR}"/.z0-harness/hooks/demo.py', // the old shape: a bare executable
    good.replace(PYV + " -I -B", PYV + " -B"), // no isolation
    good.replace(PYV + " -I -B", PYV + " -I"), // no -B
    good.replace(PYV + " -I -B", PYV), // neither -I nor -B (Z19: the pycache_prefix alone is not the shape)
    good.replace(PYV + " -I -B", PYV + " -B -I"), // another order is another shape
    good.replace(" -X pycache_prefix=/dev/null/z0-harness-none", ""), // no pycache_prefix: a planted pyc would run
    good.replace("/dev/null/z0-harness-none", "/tmp/x"), // a prefix that may exist
    good.replace(PYV + " ", "python3 "), // the user's python
    good.replace(PYV + " ", "python "),
    good.replace(PYV, '"$HOME/.local/share/z0-harness/venv-3.12/bin/python3"'),
    good.replace(PYV, '"${CLAUDE_PROJECT_DIR}/.z0-harness/.venv/bin/python"'), // the project's own venv is not the kit's
    good.replace(PYV, '"${HOME}/.local/share/z0-harness/venv-3.12/bin/python"'),
    good.replace(PYV, '"$HOME/.local/share/z0-harness/venv-3.12/../venv-3.12/bin/python"'),
    good + " extra",
    good + "; touch /tmp/x",
    good.replace('hooks/demo.py"', 'hooks/demo.py" --flag'),
    cmdOf("../bin/tool.py"), // climbs out of hooks/
    cmdOf("../../src.c"),
    cmdOf("sub/demo.py"),
    cmdOf("demo.sh"), // not a .py
    good.replace("${CLAUDE_PROJECT_DIR}", "$HOME"),
    good.replace('"${CLAUDE_PROJECT_DIR}/', '"${CLAUDE_PROJECT_DIR}//'),
    PYV + ' -I -B -X pycache_prefix=/dev/null/z0-harness-none "${CLAUDE_PROJECT_DIR}/.z0-harness/prices.tsv"', // not a hook
    PYV + ' -I -B -X pycache_prefix=/dev/null/z0-harness-none "${CLAUDE_PROJECT_DIR}/.z0-harness/hooks"', // a folder
    good.replace("demo.py", "demo.py\n"),
    PYV + ' -I -B -X pycache_prefix=/dev/null/z0-harness-none "${CLAUDE_PROJECT_DIR}/.z0-harness/bin/tool.py"', // a planted file, but a bin tool, not a hook
  ];
  for (const command of bad) {
    const c = content();
    w(path.join(c, "hooks/demo.fragment.json"), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command }] }] } }));
    const t = proj();
    const before = tree(t);
    assert.throws(() => run(install, t, { contentDir: c }), /nothing written/, command);
    assert.deepEqual(tree(t), before, command);
  }
  const c = content();
  w(path.join(c, "hooks/demo.fragment.json"), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: good }] }] } }));
  assert.equal(run(install, proj(), { contentDir: c }).ok, true); // the control: the exact shape passes
});

test("update keeps the record of a file it could not touch (symlinked folder), uninstall still finds it", () => {
  const base = tmp();
  const t = path.join(base, "p");
  fs.mkdirSync(t);
  run(install, t);
  fs.renameSync(path.join(t, ".claude/agents"), path.join(base, "agents"));
  fs.symlinkSync(path.join(base, "agents"), path.join(t, ".claude/agents"));
  const r = run(update, t);
  assert.equal(r.ok, false);
  assert.ok(json(path.join(t, ".z0-harness/manifest.json")).files.some((f) => f.path === ".claude/agents/implementer.md"));
  fs.unlinkSync(path.join(t, ".claude/agents"));
  fs.renameSync(path.join(base, "agents"), path.join(t, ".claude/agents"));
  run(uninstall, t);
  assert.ok(!fs.existsSync(path.join(t, ".claude/agents")));
});

test("an error message is cleaned too", async () => {
  const E = [];
  assert.equal(await main(["install", "-y", "-t", "x\x1b[2Jy", "--directory", proj()], { err: (s) => E.push(s) }), 1);
  assert.match(E.join(""), /^error: unknown assistant: x\?\[2Jy/);
});

// ---- fix round 1
const child = (code) => spawnSync("node", ["--input-type=module", "-e", `import ${JSON.stringify(path.join(HERE, "_uv.mjs"))}; import * as z from ${JSON.stringify(CLI)}; const good = (c) => ({ stdout: "2.1.400", status: 0 }); ${code}`], { encoding: "utf8", timeout: 20000 });
const py = (mark) => `open(${JSON.stringify(mark)}, "a").write("ran")\n`;

test("hostile manifest: only the paths we write are accepted; nothing else is deleted", async () => {
  const bad = [".git/HEAD", ".git/config", "src.c", ".claude/settings.json", "_z0-docs/../.git/HEAD", ".git/hooks/pre-push2", ".gitx/a", ".claude/other.md", ".z0-harness/../src.c"];
  for (const b of bad) {
    const t = proj();
    const files = { ".git/HEAD": "ref: x\n", ".git/config": "[core]\n", "src.c": "int main;\n", ".claude/settings.json": "{}\n", ".git/hooks/pre-push2": "x\n", ".gitx/a": "a\n", ".claude/other.md": "o\n" };
    for (const [f, c] of Object.entries(files)) w(path.join(t, f), c);
    const content = files[b] ?? "ref: x\n";
    w(path.join(t, ".z0-harness/manifest.json"), JSON.stringify({ version: "1", assistants: ["claude-code"], files: [{ path: b, sha256: sha(content) }] }));
    for (const fn of [uninstall, update, status]) assert.throws(() => fn({ target: t, contentDir: FIX, run: good, log() {} }), /manifest path refused/, b);
    const E = [];
    assert.equal(await main(["uninstall", "--directory", t], { err: (s) => E.push(s) }), 1);
    assert.match(E.join(""), /manifest path refused/);
    for (const [f, c] of Object.entries(files)) assert.equal(rd(path.join(t, f)), c, `${b}: ${f}`);
  }
  // the one hook is accepted as a path; a path through a symlinked folder is not followed
  const t = proj();
  w(path.join(t, ".git/hooks/pre-push"), "x\n");
  w(path.join(t, ".z0-harness/manifest.json"), JSON.stringify({ version: "1", assistants: [], files: [{ path: ".git/hooks/pre-push", sha256: sha("x\n") }], settings: [] }));
  assert.equal(status({ target: t, log() {} }).ok, true);
});

test("the project's own python is never run: planted modules and an evil hook, over install, update, status, uninstall", () => {
  const marks = tmp();
  const m = (n) => path.join(marks, n);
  const planted = (t) => { for (const n of ["json", "tempfile", "datetime", "shlex", "evil"]) w(path.join(t, `.z0-harness/hooks/${n}.py`), py(m(n))); };
  const plant = tmp(); // a PYTHONPATH that shadows the stdlib: `<venv python> -I` ignores it
  w(path.join(plant, "shlex.py"), py(m("pythonpath")));
  const old = process.env.PYTHONPATH;
  process.env.PYTHONPATH = plant;
  try {
    const t = proj();
    planted(t);
    const r = run(install, t, { contentDir: REAL });
    assert.equal(r.ok, false); // refused before anything is written
    assert.ok(!fs.existsSync(path.join(t, ".z0-harness/manifest.json")));
    const t2 = proj();
    assert.equal(run(install, t2, { contentDir: REAL }).ok, true); // PYTHONPATH alone changes nothing
    planted(t2);
    assert.equal(run(update, t2, { contentDir: REAL }).ok, false);
    assert.equal(run(status, t2, { contentDir: REAL }).ok, false);
    run(uninstall, t2, { contentDir: REAL });
    assert.ok(fs.existsSync(path.join(t2, ".z0-harness/hooks/evil.py")), "theirs stays");
  } finally {
    if (old === undefined) delete process.env.PYTHONPATH;
    else process.env.PYTHONPATH = old;
  }
  assert.deepEqual(fs.readdirSync(marks), []);
});

test("a foreign or edited hook that our fragment wires is a CONFLICT: exit 1, never `installed`, never run", () => {
  const marks = tmp();
  const t = proj();
  w(path.join(t, ".z0-harness/hooks/demo.py"), py(path.join(marks, "m")) + "import sys\nsys.exit(0)\n");
  const r = run(install, t);
  assert.equal(r.ok, false);
  assert.match(r.text, /FAILED: CONFLICT: \.z0-harness\/hooks\/demo\.py\nnothing written/);
  assert.ok(!fs.existsSync(path.join(t, ".z0-harness/manifest.json")) && !fs.existsSync(path.join(t, ".claude")));
  assert.doesNotMatch(r.text, /\binstalled\b/);
  assert.match(rd(path.join(t, ".z0-harness/hooks/demo.py")), /ran/);
  assert.deepEqual(fs.readdirSync(marks), []);
  // an edited copy after a good install
  const t2 = proj();
  assert.equal(run(install, t2).ok, true);
  w(path.join(t2, ".z0-harness/hooks/demo.py"), py(path.join(marks, "m2")));
  const u = run(update, t2);
  assert.equal(u.ok, false);
  assert.match(u.text, /CONFLICT: \.z0-harness\/hooks\/demo\.py/);
  assert.doesNotMatch(u.text, /\bupdated\b/);
  assert.deepEqual(fs.readdirSync(marks), []);
});

test("temp files: a link planted at the old predictable name is not written through; a failed write leaves no temp", () => {
  const base = tmp();
  const t = path.join(base, "p");
  fs.mkdirSync(path.join(t, ".claude"), { recursive: true });
  w(path.join(base, "victim"), "victim\n");
  for (const n of [".settings.json", ".manifest.json"]) fs.symlinkSync(path.join(base, "victim"), path.join(t, ".claude", `${n}.${process.pid}.tmp`));
  fs.mkdirSync(path.join(t, ".z0-harness"));
  fs.symlinkSync(path.join(base, "victim"), path.join(t, ".z0-harness", `.manifest.json.${process.pid}.tmp`));
  const r = run(install, t);
  assert.equal(r.ok, true, r.text);
  assert.equal(rd(path.join(base, "victim")), "victim\n");
  assert.ok(fs.lstatSync(path.join(t, ".claude/settings.json")).isFile());
  const d = tmp();
  assert.throws(() => _put(d, "a/b", undefined, 0o644));
  assert.deepEqual(fs.readdirSync(path.join(d, "a")), []);
});

test("the real read-narrow fragment is valid and wires the real hook; install says how many hooks are wired", () => {
  const f = JSON.parse(rd(path.join(REAL, "hooks/read-narrow.fragment.json")));
  const r = mergeSettings(null, f);
  assert.deepEqual(r.added, [{ event: "PreToolUse", command: cmdOf("read-narrow.py") }]);
  assert.equal(f.hooks.PreToolUse[0].matcher, "Read|Bash");
  assert.equal(f.hooks.PreToolUse[0].hooks[0].onFailure, undefined);
  const t = proj();
  const x = run(install, t, { contentDir: REAL });
  assert.equal(x.ok, true, x.text);
  // the expected count is computed from the fragments that ship (one entry per event + command pair), so a dropped or added hook is caught
  const pairs = new Set();
  for (const name of fs.readdirSync(path.join(REAL, "hooks")).filter((n) => n.endsWith(".fragment.json"))) {
    for (const [ev, groups] of Object.entries(json(path.join(REAL, "hooks", name)).hooks)) {
      for (const g of groups) for (const h of g.hooks) pairs.add(ev + "\u0000" + h.command);
    }
  }
  assert.ok(pairs.size >= 8, "every shipped hook is wired: phase, read-narrow, read-by-diff, ledger x2, no-skip, stop-evidence x2");
  assert.match(x.text, new RegExp(`^installed z0-harness \\S+ \\(\\d+ files, ${pairs.size} hook entries; 1 scripts without a settings entry \\(libraries or not wired\\): usage\\.py\\) in `, "m"));
  assert.equal(x.ok, true); // a library is not a defect: exit 0
  assert.ok(json(path.join(t, ".claude/settings.json")).hooks.PreToolUse.some((g) => g.hooks[0].command === cmdOf("read-narrow.py")));
  assert.doesNotMatch(x.text, /NOT WIRED/);
});

test("a script with no settings entry is named on the final line (no special case by name); zero hook entries never prints a bare `installed`", () => {
  let c = content();
  w(path.join(c, "hooks/helper.py"), "# helper\n");
  let r = run(install, proj(), { contentDir: c });
  assert.equal(r.ok, true, r.text);
  assert.match(r.text, /1 hook entries; 1 scripts without a settings entry \(libraries or not wired\): helper\.py\) in /);
  assert.match(r.text, /^installed z0-harness /m);
  c = content();
  fs.unlinkSync(path.join(c, "hooks/demo.fragment.json"));
  r = run(install, proj(), { contentDir: c });
  assert.equal(r.ok, true, r.text);
  assert.match(r.text, /^installed \(no hooks wired\) z0-harness /m);
  assert.doesNotMatch(r.text, /^installed z0-harness/m);
  assert.match(r.text, /0 hook entries; 1 scripts without a settings entry \(libraries or not wired\): demo\.py\)/);
  assert.match(run(install, proj(), { tools: ["codex"] }).text, /^installed z0-harness /m); // no hooks expected there
});

test("partial failure: validated before the first write; after it the manifest of what was laid is written", { skip: process.getuid?.() === 0 }, () => {
  // read-only .claude: refused before anything is written
  let t = proj();
  w(path.join(t, ".claude/settings.json"), "{}\n");
  fs.chmodSync(path.join(t, ".claude"), 0o555);
  const before = tree(t);
  try {
    assert.throws(() => run(install, t), /cannot write in \.claude .*nothing written/);
    assert.deepEqual(tree(t), before);
  } finally {
    fs.chmodSync(path.join(t, ".claude"), 0o755);
  }
  // unwritable .git/hooks: fails after the first write, manifest is partial, uninstall cleans
  t = proj();
  fs.chmodSync(path.join(t, ".git/hooks"), 0o555);
  let r;
  try {
    r = run(install, t);
  } finally {
    fs.chmodSync(path.join(t, ".git/hooks"), 0o755);
  }
  assert.equal(r.ok, false);
  assert.match(r.text, /FAILED: EACCES.*; run uninstall to remove what was written/);
  assert.doesNotMatch(r.text, /\binstalled\b|\n\s+at /);
  const m = json(path.join(t, ".z0-harness/manifest.json"));
  assert.equal(m.partial, true);
  assert.ok(m.files.length > 5);
  run(uninstall, t);
  assert.ok(!fs.existsSync(path.join(t, ".z0-harness")) && !fs.existsSync(path.join(t, ".claude/skills")));
  // malformed `created` in an old manifest: refused before any write
  t = proj();
  run(install, t);
  const mp = path.join(t, ".z0-harness/manifest.json");
  for (const bad of [{ hooks: true, events: "x" }, { hooks: "yes", events: [] }, { hooks: true, events: [1] }, 5]) {
    const mm = json(mp);
    mm.created = bad;
    fs.writeFileSync(mp, JSON.stringify(mm));
    const b2 = tree(t);
    assert.throws(() => run(update, t), /"created" is malformed/);
    assert.deepEqual(tree(t), b2);
  }
});

test("an edited file's .new: a .new that is not ours is never overwritten; a link there is not followed", () => {
  const base = tmp();
  const t = path.join(base, "p");
  fs.mkdirSync(t);
  const c = content();
  run(install, t, { contentDir: c });
  const a = path.join(t, ".claude/agents/implementer.md");
  w(a, "my edit\n");
  w(a + ".new", "someone else's file\n");
  w(path.join(base, "victim"), "victim\n");
  fs.symlinkSync(path.join(base, "victim"), a + ".new.1");
  w(path.join(c, "agents/implementer.md"), "implementer v2\n");
  let r = run(update, t, { contentDir: c });
  assert.equal(r.ok, true, r.text);
  assert.equal(rd(a + ".new"), "someone else's file\n");
  assert.equal(rd(path.join(base, "victim")), "victim\n");
  assert.equal(rd(a + ".new.2"), "implementer v2\n");
  update({ target: t, contentDir: c, run: good, log() {} });
  assert.ok(!fs.existsSync(a + ".new.3"), "a copy that is ours is reused");
  assert.match(run(uninstall, t).text, /left: \.claude\/agents\/implementer\.md\.new\.2/);
});

test("-t with no assistant is a usage error", async () => {
  for (const x of ["", ",", " , "]) {
    const E = [];
    assert.equal(await main(["install", "-y", "-t", x, "--directory", proj()], { err: (s) => E.push(s), contentDir: FIX }), 2, JSON.stringify(x));
    assert.match(E.join(""), /usage:/);
  }
});

test("a fifo in the target does not hang the install", { skip: process.platform === "win32" }, () => {
  const t = proj();
  fs.mkdirSync(path.join(t, ".claude/agents"), { recursive: true });
  assert.equal(spawnSync("mkfifo", [path.join(t, ".claude/agents/implementer.md")]).status, 0);
  const r = child(`const L = []; const r = z.install({ target: ${JSON.stringify(t)}, contentDir: ${JSON.stringify(FIX)}, run: good, log: (s) => L.push(s) }); console.log(JSON.stringify({ ok: r.ok, L }));`);
  assert.equal(r.status, 0, `timed out or failed: ${r.stderr}`);
  const out = JSON.parse(r.stdout);
  assert.equal(out.ok, false);
  assert.match(out.L.join("\n"), /FAILED: CONFLICT: \.claude\/agents\/implementer\.md\nnothing written; move or delete \.claude\/agents\/implementer\.md /);
});

test("empty folders left by update and uninstall are removed; the count is of real removals", () => {
  const t = proj();
  const c = content();
  run(install, t, { contentDir: c });
  fs.rmSync(path.join(c, "bin"), { recursive: true });
  fs.rmSync(path.join(c, "templates"), { recursive: true });
  const r = run(update, t, { contentDir: c });
  assert.equal(r.ok, true, r.text);
  assert.ok(!fs.existsSync(path.join(t, ".z0-harness/bin")), "emptied folder removed");
  assert.ok(fs.existsSync(path.join(t, "_z0-docs/templates/brief.md")), "_z0-docs/ is never touched by a vanished file");
  assert.match(r.text, /ignored \(not in the plan\): _z0-docs\/templates\/brief\.md/);
  const files = tree(t).filter((f) => !f.endsWith("/") && !f.startsWith("_z0-docs/") && !f.startsWith(".git/")).length;
  const u = run(uninstall, t);
  assert.deepEqual(u.removed.filter((x) => x.endsWith("state")), []);
  assert.equal(u.removed.length, files + 1 /* pre-push */, u.text);
  assert.ok(!fs.existsSync(path.join(t, ".z0-harness")) && !fs.existsSync(path.join(t, ".claude")));
});

// ---- fix round 2
const manifestOf = (t, files, extra = {}) => w(path.join(t, ".z0-harness/manifest.json"), JSON.stringify({ version: "1", assistants: ["claude-code"], files, settings: [], ...extra }));

test("a manifest is not proof of ownership: the user's own files in allowed folders survive uninstall, update and status", () => {
  const lefthook = "#!/bin/sh\nexec lefthook run pre-push\n";
  const mk = () => {
    const t = proj();
    w(path.join(t, ".claude/skills/mine/SKILL.md"), "my skill\n");
    w(path.join(t, "_z0-docs/stories/1/notes.md"), "my notes\n");
    w(path.join(t, "_z0-docs/ledger.tsv"), "my ledger\n");
    w(path.join(t, ".git/hooks/pre-push"), lefthook);
    manifestOf(t, [
      { path: ".claude/skills/mine/SKILL.md", sha256: sha("my skill\n") },
      { path: "_z0-docs/stories/1/notes.md", sha256: sha("my notes\n") },
      { path: "_z0-docs/ledger.tsv", sha256: sha("my ledger\n") },
    ], { prepush: { state: "installed", sha256: sha(lefthook) } });
    return t;
  };
  const keep = (t) => {
    assert.equal(rd(path.join(t, ".claude/skills/mine/SKILL.md")), "my skill\n");
    assert.equal(rd(path.join(t, "_z0-docs/stories/1/notes.md")), "my notes\n");
    assert.equal(rd(path.join(t, "_z0-docs/ledger.tsv")), "my ledger\n");
    assert.equal(rd(path.join(t, ".git/hooks/pre-push")), lefthook);
  };
  let t = mk();
  let r = run(uninstall, t);
  keep(t);
  assert.match(r.text, /left: \.claude\/skills\/mine\/SKILL\.md \(ignored: not in the plan\)/);
  assert.match(r.text, /left: \.git\/hooks\/pre-push \(edited\)/);
  t = mk();
  r = run(update, t);
  keep(t);
  assert.match(r.text, /ignored \(not in the plan\): _z0-docs\/stories\/1\/notes\.md/);
  assert.match(r.text, /add this line to your pre-push hook/);
  t = mk();
  r = run(status, t);
  assert.match(r.text, /ignored \(not in the plan\): \.claude\/skills\/mine\/SKILL\.md/);
  keep(t);
});

test("a planted unplanned entry in the engine folders is a CONFLICT on install, update and status", () => {
  const plants = [
    [".z0-harness/hooks/shlex.py", "f"], [".z0-harness/hooks/json.py", "f"], [".z0-harness/hooks/sitecustomize.py", "f"], [".z0-harness/hooks/usercustomize.py", "f"],
    [".z0-harness/hooks/evil.pth", "f"], [".z0-harness/hooks/re", "d"], [".z0-harness/hooks/__pycache__", "d"], [".z0-harness/bin/extra.py", "f"], [".z0-harness/git/x", "f"],
  ];
  const put1 = (t, [rel, k]) => (k === "f" ? w(path.join(t, rel), "x\n") : w(path.join(t, rel, k === "d" && rel.endsWith("re") ? "__init__.py" : "a.pyc"), "x"));
  for (const pl of plants) {
    const t = proj();
    put1(t, pl);
    const r = run(install, t);
    assert.equal(r.ok, false, pl[0]);
    assert.match(r.text, new RegExp(`FAILED: CONFLICT: ${pl[0].replace(/[.]/g, "\\.")}$`, "m"));
    assert.doesNotMatch(r.text, /\binstalled\b/);
    fs.rmSync(path.join(t, pl[0]), { recursive: true });
    assert.equal(run(install, t).ok, true, "clean again: " + pl[0]);
    put1(t, pl);
    assert.equal(run(update, t).ok, false);
    const st = run(status, t);
    assert.equal(st.ok, false);
    assert.match(st.text, new RegExp(`CONFLICT: ${pl[0].replace(/[.]/g, "\\.")}`));
  }
  const t = proj(); // our own .new copies are not importable and are not conflicts
  run(install, t);
  w(path.join(t, ".z0-harness/hooks/demo.py.new"), "x\n");
  assert.equal(run(status, t).ok, true);
});

test("a manifest over the size caps is refused, fast", () => {
  const t = proj();
  const files = Array.from({ length: 200000 }, (_, i) => ({ path: `.claude/skills/s${i}/SKILL.md`, sha256: sha(String(i)) }));
  manifestOf(t, files);
  const t0 = Date.now();
  for (const fn of [uninstall, update, status]) assert.throws(() => run(fn, t), /too large/);
  assert.ok(Date.now() - t0 < 5000);
  manifestOf(t, files.slice(0, 5001));
  assert.ok(fs.statSync(path.join(t, ".z0-harness/manifest.json")).size < 1024 * 1024);
  assert.throws(() => run(status, t), /over 5000 files/);
  manifestOf(t, files.slice(0, 5000));
  wHook(path.join(t, ".git/hooks/pre-push"), fs.readFileSync(path.join(FIX, "git/pre-push")), 0o755); // status also asks whether the push gate is live
  assert.equal(run(status, t).ok, true);
});

test("temp files are created exclusively: a file planted at the chosen name is not written through", () => {
  const base = tmp();
  const t = path.join(base, "p");
  fs.mkdirSync(path.join(t, ".claude"), { recursive: true });
  w(path.join(base, "victim"), "victim\n");
  const saved = _rand.bytes;
  _rand.bytes = () => Buffer.from("0123456789abcdef", "hex");
  fs.symlinkSync(path.join(base, "victim"), path.join(t, ".claude/.settings.json.0123456789abcdef.tmp"));
  try {
    const r = run(install, t);
    assert.equal(r.ok, false);
    assert.match(r.text, /FAILED: EEXIST/);
  } finally {
    _rand.bytes = saved;
  }
  assert.equal(rd(path.join(base, "victim")), "victim\n");
  assert.ok(!fs.existsSync(path.join(t, ".claude/settings.json")));
});

test("laid files get exactly the mode of the source, whatever the umask", () => {
  const old = process.umask(0o077);
  try {
    const t = proj();
    assert.equal(run(install, t).ok, true);
    assert.equal(fs.statSync(path.join(t, ".z0-harness/hooks/demo.py")).mode & 0o777, 0o644);
    assert.equal(fs.statSync(path.join(t, ".z0-harness/bin/tool.py")).mode & 0o777, 0o755);
    assert.equal(fs.statSync(path.join(t, ".claude/agents/implementer.md")).mode & 0o777, 0o644);
    assert.equal(fs.statSync(path.join(t, ".claude/settings.json")).mode & 0o777, 0o644);
  } finally {
    process.umask(old);
  }
});

test("the cleaner also removes bidi controls, line separators and zero-width characters, on stdout and stderr", async () => {
  const bad = "\u202e\u202a\u2066\u2069\u200e\u200f\u2028\u2029\u200b\u200c\u200d\u2060\ufeff";
  assert.equal(clean(`a${bad}b`), "a" + "?".repeat(bad.length) + "b");
  assert.equal(clean("Zoë 日本 ok"), "Zoë 日本 ok");
  const t = proj();
  run(install, t);
  const m = json(path.join(t, ".z0-harness/manifest.json"));
  m.files.push({ path: `.z0-harness/x${bad}y`, sha256: "0" });
  fs.writeFileSync(path.join(t, ".z0-harness/manifest.json"), JSON.stringify(m));
  const r = run(status, t);
  assert.match(r.text, /missing {1,}\.z0-harness\/x\?{13}y/);
  const E = [];
  await main(["install", "-y", "-t", `x${bad}z`, "--directory", t], { err: (s) => E.push(s) });
  assert.doesNotMatch(E.join(""), /[\u200b-\u200f\u2028-\u202e\u2060\u2066-\u2069\ufeff]/);
  assert.match(E.join(""), /unknown assistant: x\?{13}z/);
});

test("an unplanned file inside a planned sub-folder of the engine folders is a CONFLICT too", () => {
  const c = content();
  w(path.join(c, "bin/sub/x.py"), "# planned\n");
  const t = proj();
  w(path.join(t, ".z0-harness/bin/sub/evil.py"), "x\n");
  const r = run(install, t, { contentDir: c });
  assert.equal(r.ok, false);
  assert.match(r.text, /FAILED: CONFLICT: \.z0-harness\/bin\/sub\/evil\.py$/m);
  assert.doesNotMatch(r.text, /CONFLICT: \.z0-harness\/bin\/sub$/m);
});

// ---- fix round 3
test("a CONFLICT is found before anything is written: settings.json stays byte for byte, nothing wired to a planted file", () => {
  const t = proj();
  const orig = '{ "a":   1 }\n';
  w(path.join(t, ".claude/settings.json"), orig);
  w(path.join(t, ".z0-harness/hooks/shlex.py"), "x\n");
  const before = tree(t);
  const r = run(install, t);
  assert.equal(r.ok, false);
  assert.match(r.text, /FAILED: CONFLICT: \.z0-harness\/hooks\/shlex\.py\nnothing written/);
  assert.equal(rd(path.join(t, ".claude/settings.json")), orig);
  assert.deepEqual(tree(t), before);
});

test("a sparse 3 GB manifest is refused from its size, without reading it", () => {
  const t = proj();
  const mp = path.join(t, ".z0-harness/manifest.json");
  w(mp, "{}");
  fs.truncateSync(mp, 3e9); // over what readFileSync could even hold
  const t0 = Date.now();
  for (const fn of [status, update, uninstall]) assert.throws(() => run(fn, t), /manifest\.json is too large \(over 1048576 bytes\)/);
  assert.ok(Date.now() - t0 < 2000, "no 3 GB read");
  const small = proj();
  w(path.join(small, ".z0-harness/manifest.json"), "{}");
  assert.throws(() => run(status, small), /malformed/); // under the cap it is read as before
});

test("the cleaner also covers U+061C and U+2061..U+2064, on stdout and stderr", async () => {
  const extra = "\u061c\u2061\u2062\u2063\u2064";
  assert.equal(clean(`a${extra}b`), "a?????b");
  const t = proj();
  run(install, t);
  const m = json(path.join(t, ".z0-harness/manifest.json"));
  m.files.push({ path: `.z0-harness/p${extra}q`, sha256: "0" });
  fs.writeFileSync(path.join(t, ".z0-harness/manifest.json"), JSON.stringify(m));
  assert.match(run(status, t).text, /missing {1,}\.z0-harness\/p\?{5}q/);
  const E = [];
  await main(["install", "-y", "-t", `x${extra}z`, "--directory", t], { err: (x) => E.push(x) });
  assert.match(E.join(""), /unknown assistant: x\?{5}z/);
});

test("uninstall removes __pycache__ under .z0-harness/ entirely; status and update still call a planted one a CONFLICT", () => {
  const t = proj();
  assert.equal(run(install, t, { contentDir: REAL }).ok, true);
  // `-X pycache_prefix=` (empty) = pycs next to the source: Apple's python3 sets a prefix of its own (~/Library/Caches/com.apple.python) and would leave none
  assert.equal(spawnSync(PY312, ["-X", "pycache_prefix=", "-c", "import sys; sys.path.insert(0, sys.argv[1]); import _hook", path.join(t, ".z0-harness/hooks")], { encoding: "utf8", timeout: 60000 }).status, 0);
  assert.ok(fs.existsSync(path.join(t, ".z0-harness/hooks/__pycache__")), "importing a hook module leaves one");
  assert.match(run(status, t, { contentDir: REAL }).text, /CONFLICT: \.z0-harness\/hooks\/__pycache__/);
  assert.equal(run(update, t, { contentDir: REAL }).ok, false);
  w(path.join(t, ".z0-harness/bin/__pycache__/deep/x.pyc"), "x");
  const u = run(uninstall, t, { contentDir: REAL });
  assert.ok(!fs.existsSync(path.join(t, ".z0-harness")), u.text);
  assert.ok(fs.existsSync(path.join(t, "_z0-docs/ledger.tsv")));
});

test("the .gitignore we lay lists state/ and __pycache__/", () => {
  const t = proj();
  run(install, t);
  assert.deepEqual(rd(path.join(t, ".z0-harness/.gitignore")).split("\n").filter(Boolean), ["state/", "__pycache__/"]);
});

// ---- fix round 4
const HQ = sha("?"); // what the old sentinel hashed to
test("a planted folder, fifo, unreadable file or __pycache__ is a CONFLICT whatever the manifest says: nothing written", { skip: process.getuid?.() === 0 }, () => {
  const plants = {
    "hooks/json": (p) => w(path.join(p, "__init__.py"), "x\n"),
    "hooks/__pycache__": (p) => w(path.join(p, "a.pyc"), "x"),
    "hooks/fifo": (p) => { fs.mkdirSync(path.dirname(p), { recursive: true }); assert.equal(spawnSync("mkfifo", [p]).status, 0); },
    "hooks/unread.py": (p) => { w(p, "x\n"); fs.chmodSync(p, 0o000); },
    "hooks/demo.py": (p) => { w(p, "x\n"); fs.chmodSync(p, 0o000); }, // a planned file we cannot read
    "bin/dir": (p) => w(path.join(p, "x"), "x"),
  };
  for (const [name, plant] of Object.entries(plants)) {
    for (const listed of [true, false]) {
      const t = proj();
      const rel = `.z0-harness/${name}`;
      w(path.join(t, ".claude/settings.json"), "{}\n");
      plant(path.join(t, rel));
      if (listed) manifestOf(t, [{ path: rel, sha256: HQ }]);
      const before = tree(t);
      const mbefore = listed ? rd(path.join(t, ".z0-harness/manifest.json")) : null;
      let r;
      if (name === "hooks/fifo") { // in a child with a kill timeout: a read of the FIFO would block this process for good (A67)
        const c = child(`const L = []; const r = z.install({ target: ${JSON.stringify(t)}, contentDir: ${JSON.stringify(FIX)}, run: good, log: (s) => L.push(s) }); console.log(JSON.stringify({ ok: r.ok, L }));`);
        assert.equal(c.status, 0, `${name}: the install hung or died (${c.signal}): ${c.stderr}`);
        const o = JSON.parse(c.stdout);
        r = { ok: o.ok, text: o.L.join("\n") };
      } else r = run(install, t);
      try {
        assert.equal(r.ok, false, `${name} listed=${listed}`);
        assert.match(r.text, new RegExp(`FAILED: CONFLICT: ${rel.replace(/[.]/g, "\\.")}\\nnothing written`), r.text);
        assert.deepEqual(tree(t), before);
        assert.equal(rd(path.join(t, ".claude/settings.json")), "{}\n");
        if (listed) assert.equal(rd(path.join(t, ".z0-harness/manifest.json")), mbefore);
        assert.ok(!fs.existsSync(path.join(t, ".claude/agents")));
      } finally {
        if (name.endsWith(".py")) fs.chmodSync(path.join(t, rel), 0o644);
      }
    }
  }
});

test("a regular older copy of ours (sha equals the manifest's) is replaced: an update that changes a hook is not refused", () => {
  const t = proj();
  const c = content();
  run(install, t, { contentDir: c });
  w(path.join(c, "hooks/demo.py"), DEMO + "# v2\n"); // the package changes the hook
  const r = run(update, t, { contentDir: c });
  assert.equal(r.ok, true, r.text);
  assert.match(rd(path.join(t, ".z0-harness/hooks/demo.py")), /v2/);
  assert.ok(!tree(t).some((f) => f.endsWith(".new")));
});

test("uninstall never walks a symlink under .z0-harness/: outside __pycache__ stays, the link is reported", () => {
  const base = tmp();
  const t = path.join(base, "p");
  fs.mkdirSync(t);
  run(install, t);
  w(path.join(base, "outside/__pycache__/x.pyc"), "x");
  w(path.join(base, "other/__pycache__/y.pyc"), "y");
  fs.symlinkSync(path.join(base, "outside"), path.join(t, ".z0-harness/link"));
  fs.mkdirSync(path.join(t, ".z0-harness/bin"), { recursive: true });
  fs.symlinkSync(path.join(base, "other/__pycache__"), path.join(t, ".z0-harness/bin/__pycache__"));
  const u = run(uninstall, t);
  assert.ok(fs.existsSync(path.join(base, "outside/__pycache__/x.pyc")) && fs.existsSync(path.join(base, "other/__pycache__/y.pyc")));
  assert.match(u.text, /left: \.z0-harness\/link \(symlink\)/);
  assert.match(u.text, /left: \.z0-harness\/bin\/__pycache__ \(symlink\)/);
});

test("a folder or a fifo as the manifest is refused, no hang", () => {
  let t = proj();
  fs.mkdirSync(path.join(t, ".z0-harness/manifest.json"), { recursive: true });
  assert.throws(() => run(status, t), /not a regular file/);
  t = proj();
  fs.mkdirSync(path.join(t, ".z0-harness"));
  assert.equal(spawnSync("mkfifo", [path.join(t, ".z0-harness/manifest.json")]).status, 0);
  const r = child(`try { z.status({ target: ${JSON.stringify(t)}, log() {} }); } catch (e) { console.log(e.message); }`);
  assert.equal(r.status, 0, "no hang");
  assert.match(r.stdout, /not a regular file/);
});

test("codex and cursor do not print the hook-script clause", () => {
  const r = run(install, proj(), { tools: ["codex", "cursor"] });
  assert.match(r.text, /^installed z0-harness \S+ \(\d+ files\) in /m);
  assert.doesNotMatch(r.text, /scripts without a settings entry/);
});

test("the final check still fails with CONFLICT and the undo hint when an unplanned entry appears after the scan", () => {
  const t = proj();
  const L = [];
  const r = install({ target: t, contentDir: FIX, run: good, log: (x) => { L.push(x); if (/^settings \+/.test(x)) w(path.join(t, ".z0-harness/hooks/late.pth"), "x\n"); } });
  assert.equal(r.ok, false);
  assert.match(L.join("\n"), /FAILED: CONFLICT: \.z0-harness\/hooks\/late\.pth\nrun uninstall to remove what was written/);
  assert.ok(!L.some((x) => /^installed/.test(x)));
});

test("an engine folder that is a link to somewhere else is a CONFLICT before any write", () => {
  const base = tmp();
  const t = path.join(base, "p");
  fs.mkdirSync(path.join(t, ".z0-harness"), { recursive: true });
  fs.mkdirSync(path.join(base, "elsewhere"));
  fs.symlinkSync(path.join(base, "elsewhere"), path.join(t, ".z0-harness/hooks"));
  const r = run(install, t);
  assert.equal(r.ok, false);
  assert.match(r.text, /FAILED: CONFLICT: \.z0-harness\/hooks is a symlink to .*elsewhere; remove the link yourself, then run install again\nnothing written$/m);
  assert.deepEqual(fs.readdirSync(path.join(base, "elsewhere")), []);
  assert.ok(!fs.existsSync(path.join(t, ".claude")) && !fs.existsSync(path.join(t, ".z0-harness/manifest.json")));
});

// ---- fix round 5
test("a symlinked engine folder is named, never read through: no outside name in any output, nothing outside touched, the hint works", () => {
  const secret = ["id_ed25519", "known_hosts_xyz"];
  const mkOutside = (base) => { for (const n of secret) w(path.join(base, "ssh", n), "key\n"); w(path.join(base, "ssh/json/__init__.py"), "x\n"); };
  const noNames = (text) => { for (const n of secret) assert.ok(!text.includes(n), `${n} leaked: ${text}`); assert.ok(!/ssh\/json|hooks\/json/.test(text), text); };
  // install on a fresh project whose hooks folder is a relative link to a non-empty folder outside
  let base = tmp();
  let t = path.join(base, "home/proj");
  fs.mkdirSync(path.join(t, ".z0-harness"), { recursive: true });
  mkOutside(path.join(base, "home"));
  fs.symlinkSync("../../ssh", path.join(t, ".z0-harness/hooks"));
  const r = run(install, t);
  assert.equal(r.ok, false);
  assert.match(r.text, /FAILED: CONFLICT: \.z0-harness\/hooks is a symlink to \.\.\/\.\.\/ssh; remove the link yourself, then run install again\nnothing written$/m);
  noNames(r.text);
  assert.ok(!r.text.includes("move or delete"), "no deletion advice about anything behind the link");
  assert.deepEqual(fs.readdirSync(path.join(base, "home/ssh")).sort(), [...secret, "json"].sort());
  // following the hint literally: remove the link, run again
  fs.unlinkSync(path.join(t, ".z0-harness/hooks"));
  assert.equal(run(install, t).ok, true);
  // update, status, uninstall after an install
  for (const verb of [update, status, uninstall]) {
    base = tmp();
    t = path.join(base, "home/proj");
    fs.mkdirSync(t, { recursive: true });
    run(install, t);
    mkOutside(path.join(base, "home"));
    fs.renameSync(path.join(t, ".z0-harness/hooks"), path.join(base, "moved-hooks"));
    fs.symlinkSync("../../ssh", path.join(t, ".z0-harness/hooks"));
    const x = run(verb, t);
    noNames(x.text);
    assert.deepEqual(fs.readdirSync(path.join(base, "home/ssh")).sort(), [...secret, "json"].sort());
    assert.match(x.text, /\.z0-harness\/hooks (is a symlink to \.\.\/\.\.\/ssh|\(symlink)/);
    if (verb === status) assert.equal(x.ok, false);
    if (verb === update) {
      assert.equal(x.ok, false);
      fs.unlinkSync(path.join(t, ".z0-harness/hooks"));
      assert.equal(run(update, t).ok, true, "the hint worked");
    }
  }
});

test("uninstall prints one `left:` line per path, and names what is still in the engine folders", () => {
  const t = proj();
  const L = [];
  install({ target: t, contentDir: FIX, run: good, log: (x) => { L.push(x); if (/^settings \+/.test(x)) w(path.join(t, ".z0-harness/hooks/json/__init__.py"), "x\n"); } });
  const link = path.join(t, ".z0-harness/link");
  fs.symlinkSync(tmp(), link);
  const m = json(path.join(t, ".z0-harness/manifest.json"));
  m.files.push({ path: ".z0-harness/link", sha256: sha("x") });
  fs.writeFileSync(path.join(t, ".z0-harness/manifest.json"), JSON.stringify(m));
  const u = run(uninstall, t);
  assert.match(u.text, /^left: \.z0-harness\/hooks\/json \(not ours, kept\)$/m);
  assert.equal(u.text.split("\n").filter((l) => l.startsWith("left: .z0-harness/link ")).length, 1, u.text);
  assert.ok(fs.existsSync(path.join(t, ".z0-harness/hooks/json/__init__.py")));
});

test("-t codex counts what it laid, _z0-docs/ included; a fifo or folder at a planned path outside the engine folders is refused before any write", () => {
  const t = proj();
  const r = run(install, t, { tools: ["codex"] });
  assert.match(r.text, /^installed z0-harness \S+ \(6 files\) in /m); // skill, template, process.md, ledger, 2 .gitkeep
  assert.match(run(install, t, { tools: ["codex"] }).text, /\(6 files\)/);
  for (const [rel, kind] of [[".claude/skills/process/SKILL.md", "fifo"], ["_z0-docs/templates/brief.md", "dir"], [".claude/agents/implementer.md", "dir"]]) {
    const t2 = proj();
    w(path.join(t2, ".claude/settings.json"), "{}\n");
    if (kind === "fifo") {
      fs.mkdirSync(path.dirname(path.join(t2, rel)), { recursive: true });
      assert.equal(spawnSync("mkfifo", [path.join(t2, rel)]).status, 0);
    } else fs.mkdirSync(path.join(t2, rel), { recursive: true });
    const before = tree(t2);
    let x;
    if (kind === "fifo") { // a regression that reads the FIFO blocks the process for good: run it in a child with a kill timeout, so the test FAILS instead of hanging bin/check (A67)
      const r = child(`const L = []; const r = z.install({ target: ${JSON.stringify(t2)}, contentDir: ${JSON.stringify(FIX)}, run: good, log: (s) => L.push(s) }); console.log(JSON.stringify({ ok: r.ok, L }));`);
      assert.equal(r.status, 0, `${rel}: the install hung or died (${r.signal}): ${r.stderr}`);
      const o = JSON.parse(r.stdout);
      x = { ok: o.ok, text: o.L.join("\n") };
    } else x = run(install, t2);
    assert.equal(x.ok, false, rel);
    assert.match(x.text, new RegExp(`FAILED: CONFLICT: ${rel.replace(/[.]/g, "\\.")}\\nnothing written`), x.text);
    assert.doesNotMatch(x.text, /run uninstall/);
    assert.deepEqual(tree(t2), before);
    assert.equal(rd(path.join(t2, ".claude/settings.json")), "{}\n");
  }
});

test("a symlink entry inside an engine folder is named as a link, not advised away as a file", () => {
  const base = tmp();
  const t = path.join(base, "p");
  fs.mkdirSync(path.join(t, ".z0-harness/hooks"), { recursive: true });
  w(path.join(base, "out/secret"), "x\n");
  fs.symlinkSync(path.join(base, "out"), path.join(t, ".z0-harness/hooks/extra"));
  const r = run(install, t);
  assert.equal(r.ok, false);
  assert.match(r.text, /FAILED: CONFLICT: \.z0-harness\/hooks\/extra is a symlink to .*out; remove the link yourself, then run install again\nnothing written$/m);
  assert.ok(!r.text.includes("secret"));
});

// ---- story 16: is the push gate active? The layout is what the hook says (`--layout`), the hook is the file git runs; verdicts are compared with REAL pushes
const REAL_HOOK = fs.readFileSync(path.join(REAL, "git/pre-push")); // the copy that goes into .git/hooks is this file, byte for byte
const wHook = w; // a hook laid by hand (the hook is the package file itself, no pointer file)
const realContent = () => {
  const c = content();
  fs.copyFileSync(path.join(REAL, "git/pre-push"), path.join(c, "git/pre-push")); // the real hook, the stub hooks of the fixture
  return c;
};
const withEnv = async (env, fn) => { // the installer reads the user's git config through the environment: tests set GIT_CONFIG_GLOBAL like a user would
  const saved = { ...process.env };
  Object.assign(process.env, env);
  try {
    return await fn();
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
};
const statusOf = (t, c, env = {}) =>
  withEnv(env, async () => {
    const L = [];
    const code = await main(["status", "--directory", t], { contentDir: c, log: (x) => L.push(x), err() {} });
    return { code, text: L.join("\n") };
  });
const plainRepo = (base, name) => {
  const repo = path.join(base, name);
  git(base, "init", "-q", "-b", "main", repo);
  w(path.join(repo, "a.txt"), "a\n");
  git(repo, "add", "a.txt");
  git(repo, "commit", "-q", "-m", "a");
  return repo;
};
const push = (cwd, env = {}) => {
  const d = tmp(); // a fresh empty remote each time: a second push of the same commits would say "up-to-date" and never run the hook
  git(d, "init", "-q", "--bare");
  spawnSync("git", ["remote", "remove", "dest"], { cwd, env: GITENV });
  git(cwd, "remote", "add", "dest", d);
  const r = spawnSync("git", ["push", "dest", "story/9"], { cwd, encoding: "utf8", env: { ...GITENV, GIT_TERMINAL_PROMPT: "0", ...env }, timeout: 60000 });
  return { through: r.status === 0, layoutRefused: /cannot check/.test(r.stderr), findingsRefused: /findings without acknowledgement/.test(r.stderr), text: r.stderr };
};
const putHook = (cwd, mode = 0o755) => {
  const hp = path.resolve(cwd, git(cwd, "rev-parse", "--git-path", "hooks/pre-push"));
  wHook(hp, REAL_HOOK, mode);
  fs.chmodSync(hp, mode);
  return hp;
};
// a source repo with an OPEN finding of story 9 on main, a story/9 branch, and a bare `remote.git` that has both; every layout is a clone of that
const world = () => {
  const base = tmp();
  const src = path.join(base, "src");
  git(base, "init", "-q", "-b", "main", src);
  w(path.join(src, "_z0-docs/stories/9/findings.md"), "#1 high, a.py:3, a bug nobody acknowledged\n");
  git(src, "add", "-A");
  git(src, "commit", "-q", "-m", "a");
  git(src, "branch", "story/9");
  git(base, "clone", "-q", "--bare", src, "remote.git");
  const dest = (cwd) => { // a fresh empty remote named `dest` for each push
    const d = path.join(base, `dest-${fs.readdirSync(base).length}.git`);
    git(base, "init", "-q", "--bare", d);
    spawnSync("git", ["remote", "remove", "dest"], { cwd, env: GITENV }); // may not exist
    git(cwd, "remote", "add", "dest", d);
  };
  const clone = (name, ...opts) => {
    git(base, "clone", "-q", ...opts, path.join(base, "remote.git"), name);
    return path.join(base, name);
  };
  const normal = (name = "n") => {
    const r = clone(name);
    git(r, "branch", "story/9", "origin/story/9");
    return r;
  };
  return { base, dest, clone, normal };
};

test("the installer's verdict equals a REAL push through the hook, for every layout", () => {
  const { base, dest, clone, normal } = world();
  const c = realContent();
  const L = {};
  L.normal = () => normal("n1");
  L["linked worktree of a normal repo"] = () => (git(normal("n2"), "worktree", "add", "-q", path.join(base, "lw2"), "story/9"), path.join(base, "lw2"));
  L.bare = () => path.join(base, "remote.git");
  L["bare, with a worktree"] = () => (git(base, "clone", "-q", "--bare", path.join(base, "remote.git"), "b4.git"), git(path.join(base, "b4.git"), "worktree", "add", "-q", path.join(base, "bw4"), "main"), path.join(base, "bw4"));
  L["separate git dir"] = () => { git(base, "clone", "-q", `--separate-git-dir=${path.join(base, "sep5.git")}`, path.join(base, "remote.git"), "sep5"); git(path.join(base, "sep5"), "branch", "story/9", "origin/story/9"); return path.join(base, "sep5"); };
  L["linked worktree of a separate-git-dir repo"] = () => (git(path.join(base, "sep5"), "worktree", "add", "-q", path.join(base, "sepl"), "story/9"), path.join(base, "sepl"));
  L.submodule = () => { const sup = normal("sup7"); git(sup, "submodule", "add", "-q", path.join(base, "remote.git"), "sub"); git(path.join(sup, "sub"), "branch", "story/9", "origin/story/9"); return path.join(sup, "sub"); };
  L["no index"] = () => { const r = clone("ni8", "-n"); git(r, "branch", "story/9", "origin/story/9"); return r; };
  L["core.worktree"] = () => { const r = normal("cw9"); git(r, "config", "core.worktree", path.join(base, "elsewhere")); return r; };
  for (const v of ["true", "yes", "on", "1"]) L[`core.bare = ${v}`] = () => { const r = normal(`cb-${v}`); git(r, "config", "core.bare", v); return r; };
  L[".git copied by hand"] = () => { fs.mkdirSync(path.join(base, "fake")); fs.copyFileSync(path.join(base, "lw2/.git"), path.join(base, "fake/.git")); return path.join(base, "fake"); };
  const active = new Set(["normal", "linked worktree of a normal repo", ".git copied by hand"]);
  for (const [name, mk] of Object.entries(L)) {
    const cwd = mk();
    dest(cwd);
    putHook(cwd);
    const v = _gate(cwd, c);
    const p = push(cwd);
    const want = active.has(name) ? "active" : "inactive";
    assert.equal(v.state, want, `${name}: ${JSON.stringify(v)}`);
    assert.equal(p.findingsRefused, want === "active", `${name}: checked by the hook? ${p.text}`); // active <=> the hook really checked the findings
    assert.equal(p.layoutRefused, want === "inactive", `${name}: refused for its layout? ${p.text}`); // inactive <=> the hook refused every push
    assert.equal(p.through, false, name);
  }
});

// each way the hook can be wrong or unknown, with a REAL push: only the byte-identical executable hook that git itself runs is ACTIVE
test("ACTIVE only when git runs OUR hook: a mention of our line, a global/included/worktree hooksPath, no exec bit, husky: all with real pushes", async () => {
  const c = realContent();
  const LINE = '"$(git rev-parse --show-toplevel)"/.z0-harness/git/pre-push "$@"';
  const setup = (userHook) => {
    const { base, dest, normal } = world();
    const r = normal();
    dest(r);
    if (userHook !== undefined) w(path.join(r, ".git/hooks/pre-push"), userHook, 0o755);
    return { base, r, install: () => run(install, r, { contentDir: c }) };
  };
  const expect = async (name, r, state, pushed, envs = {}, code = state === "active" ? 0 : 1) => {
    const v = await withEnv(envs, () => _gate(r, c));
    assert.equal(v.state, state, `${name}: ${JSON.stringify(v)}`);
    const p = push(r, envs);
    assert.equal(p.findingsRefused, pushed === "checked", `${name}: ${p.text}`);
    assert.equal(p.through, pushed === "through", `${name}: ${p.text}`);
    if (fs.existsSync(path.join(r, ".z0-harness/manifest.json"))) assert.equal((await statusOf(r, c, envs)).code, code, name);
    return v;
  };
  // the control: installed by the kit, byte for byte ours and executable
  let s = setup();
  s.install();
  await expect("control", s.r, "active", "checked");
  // the user's own hook that only MENTIONS our line: not verified, status 1, and the push goes THROUGH
  for (const [name, body] of Object.entries({
    comment: `#!/bin/sh\n# ${LINE}\nexit 0\n`,
    "after exit 0": `#!/bin/sh\nexit 0\n${LINE}\n`,
    "inside if false": `#!/bin/sh\nif false; then\n  ${LINE}\nfi\nexit 0\n`,
    echo: `#!/bin/sh\necho "see .z0-harness/git/pre-push"\nexit 0\n`,
    "the real line, which the installer still cannot verify": `#!/bin/sh\n${LINE}\n`,
  })) {
    s = setup(body);
    const r = s.install();
    assert.match(r.text, /NOT VERIFIED: the installer cannot check that your hook runs ours .*it should call: "\$\(git rev-parse --show-toplevel\)"\/\.z0-harness\/git\/pre-push "\$@"/, name);
    assert.equal(rd(path.join(s.r, ".git/hooks/pre-push")), body, name); // never touched
    await expect(name, s.r, "unverified", name.startsWith("the real line") ? "checked" : "through");
  }
  // a hook of the SAME SIZE as ours with other content is not ours (identity is the bytes, not the length)
  s = setup();
  s.install();
  const forged = Buffer.from(REAL_HOOK);
  forged[forged.indexOf("Fail-open")] ^= 1; // one bit inside the header comment: the hook still runs
  wHook(path.join(s.r, ".git/hooks/pre-push"), forged, 0o755);
  assert.equal(forged.length, REAL_HOOK.length);
  await expect("same size, other bytes (it happens to still work: that is not the installer's to know)", s.r, "unverified", "checked");
  // config the caller exports reaches git at push time: GIT_CONFIG_COUNT/KEY/VALUE and GIT_CONFIG_PARAMETERS redirect the hooks too
  s = setup();
  s.install();
  const none = path.join(s.base, "no-hooks-here");
  fs.mkdirSync(none);
  await expect("GIT_CONFIG_COUNT hooksPath", s.r, "inactive", "through", { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.hooksPath", GIT_CONFIG_VALUE_0: none });
  await expect("GIT_CONFIG_PARAMETERS hooksPath", s.r, "inactive", "through", { GIT_CONFIG_PARAMETERS: `'core.hookspath'='${none}'` });
  // a caller's GIT_DIR names ANOTHER repository (with our hook): it must not make this one look active, nor change the layout answer
  const other = setup();
  other.install();
  const bare = setup(); // a repository with no hook of ours at all
  await expect("GIT_DIR of another repository, ours in the other", bare.r, "inactive", "through", {}); // the control without the variable
  assert.equal((await withEnv({ GIT_DIR: path.join(other.r, ".git") }, () => _gate(bare.r, c))).state, "inactive");
  assert.equal((await withEnv({ GIT_DIR: path.join(other.r, ".git"), GIT_WORK_TREE: other.r }, () => _gate(s.r, c))).state, "active");
  // our hook, exec bit removed: git skips it
  s = setup();
  s.install();
  fs.chmodSync(path.join(s.r, ".git/hooks/pre-push"), 0o644);
  assert.match((await statusOf(s.r, c)).text, /not executable, so git skips it: chmod \+x /);
  await expect("no exec bit", s.r, "inactive", "through");
  // a pre-push that is a symlink: ours counts when what it reaches is byte for byte ours and executable (git follows it); anything else is not verified
  s = setup();
  const target = path.join(s.base, "ours-elsewhere");
  wHook(target, REAL_HOOK, 0o755);
  fs.symlinkSync(target, path.join(s.r, ".git/hooks/pre-push"));
  s.install();
  await expect("symlink to ours", s.r, "active", "checked");
  fs.writeFileSync(target, "#!/bin/sh\nexit 0\n");
  await expect("symlink to something else", s.r, "unverified", "through");
  // hooksPath from every config source: git decides, we ask git
  const hooksDirWithOurs = (base, n) => { const d = path.join(base, n); wHook(path.join(d, "pre-push"), REAL_HOOK, 0o755); return d; };
  s = setup();
  s.install(); // ours is in .git/hooks and executable, then something redirects git elsewhere
  const empty = path.join(s.base, "empty-hooks");
  fs.mkdirSync(empty);
  const gcfg = path.join(s.base, "gitconfig");
  w(gcfg, `[core]\n\thooksPath = ${empty}\n`);
  await expect("global core.hooksPath", s.r, "inactive", "through", { GIT_CONFIG_GLOBAL: gcfg });
  await expect("global core.hooksPath to a folder with ours", s.r, "active", "checked", { GIT_CONFIG_GLOBAL: (w(gcfg, `[core]\n\thooksPath = ${hooksDirWithOurs(s.base, "ours-dir")}\n`), gcfg) });
  w(path.join(s.r, ".git/extra.cfg"), `[core]\n\thooksPath = ${empty}\n`);
  fs.appendFileSync(path.join(s.r, ".git/config"), "[include]\n\tpath = extra.cfg\n");
  await expect("[include]", s.r, "inactive", "through");
  w(path.join(s.r, ".git/config"), fs.readFileSync(path.join(s.r, ".git/config"), "utf8").replace("[include]\n\tpath = extra.cfg\n", `[includeIf "gitdir:${fs.realpathSync(s.r)}/"]\n\tpath = extra.cfg\n`));
  await expect("includeIf", s.r, "inactive", "through");
  w(path.join(s.r, ".git/config"), fs.readFileSync(path.join(s.r, ".git/config"), "utf8").replace(/\[includeIf[^\n]*\n[^\n]*\n/, ""));
  await expect("back to normal", s.r, "active", "checked");
  git(s.r, "config", "extensions.worktreeConfig", "true");
  git(s.r, "config", "--worktree", "core.hooksPath", empty);
  await expect("git config --worktree core.hooksPath", s.r, "inactive", "through");
  git(s.r, "config", "--worktree", "--unset", "core.hooksPath");
  git(s.r, "config", "--add", "core.hooksPath", hooksDirWithOurs(s.base, "ours-dir")); // written twice: the LAST value wins
  git(s.r, "config", "--add", "core.hooksPath", empty);
  await expect("hooksPath twice (last wins)", s.r, "inactive", "through");
  git(s.r, "config", "--unset-all", "core.hooksPath");
  w(path.join(s.r, ".git/config"), fs.readFileSync(path.join(s.r, ".git/config"), "utf8") + `[alias]\n\thooksPath = ${empty}\n`); // another section: not core.hooksPath
  await expect("a hooksPath key in another section", s.r, "active", "checked");
  // husky v9 style: core.hooksPath=.husky/_ with a stub that sources the user's file: we cannot know it runs ours
  git(s.r, "config", "core.hooksPath", ".husky/_");
  w(path.join(s.r, ".husky/_/pre-push"), '#!/bin/sh\n. "$(dirname "$0")/h"\n', 0o755);
  w(path.join(s.r, ".husky/_/h"), '#!/bin/sh\nsh -e "$(dirname "$0")/../pre-push" "$@"\n', 0o755);
  w(path.join(s.r, ".husky/pre-push"), `${LINE}\n`);
  await expect("husky .husky/_ (it does run ours, but the installer cannot know)", s.r, "unverified", "checked");
  // a RELATIVE hooksPath is relative to the worktree git runs in: the main checkout has .husky with ours, a linked worktree without it is not covered
  s = setup();
  s.install();
  const wt = path.join(s.base, "lw");
  git(s.r, "worktree", "add", "-q", wt, "story/9");
  run(install, wt, { contentDir: c }); // so that status has something to say there too
  await expect("linked worktree, main installed", wt, "active", "checked");
  const hp = path.join(s.r, ".husky/pre-push");
  wHook(hp, REAL_HOOK, 0o755);
  git(s.r, "config", "core.hooksPath", ".husky");
  await expect("relative hooksPath, main checkout", s.r, "active", "checked");
  const v = await expect("relative hooksPath, linked worktree without .husky", wt, "inactive", "through");
  assert.match(v.why, /install in the main checkout/);
});

test("a folder or two or three levels inside a repository is detected; installing there says where the repository is", async () => {
  const { base, normal } = world();
  const c = realContent();
  const r = normal();
  for (const sub of ["a", "a/b", "a/b/c"]) {
    const d = path.join(r, sub);
    fs.mkdirSync(d, { recursive: true });
    const res = run(install, d, { contentDir: c });
    assert.match(res.text, new RegExp(`NOT ACTIVE here \\(this folder is inside the git repository at .*${path.basename(r)}: install at the repository root\\)`), sub);
    assert.equal((await statusOf(d, c)).code, 1, sub);
    run(uninstall, d, { contentDir: c });
  }
  const n = tmp(); // not a repository at all: nothing to push, nothing to warn about
  assert.match(run(install, n, { contentDir: c }).text, /pre-push not laid \(no \.git here: not a git repository\)/);
  assert.equal((await statusOf(n, c)).code, 0);
  assert.ok(base);
});

test("a linked worktree: install in the main checkout first, then in the worktree: active through the main checkout, nothing laid there, a REAL push is refused, then allowed after an ack", async () => {
  const { base, dest, normal } = world();
  const c = realContent();
  const repo = normal();
  dest(repo);
  const wt = path.join(base, "wt");
  git(repo, "worktree", "add", "-q", wt, "story/9");
  let r = run(install, wt, { contentDir: c }); // the main checkout has no hook yet
  assert.match(r.text, /NOT ACTIVE here \(install in the main checkout .*\(pre-push is not laid\)\)/);
  assert.equal((await statusOf(wt, c)).code, 1);
  run(uninstall, wt, { contentDir: c });
  assert.doesNotMatch(run(install, repo, { contentDir: c }).text, /NOT ACTIVE/);
  r = run(install, wt, { contentDir: c });
  assert.equal(r.ok, true, r.text);
  assert.match(r.text, /push gate active through the main checkout \(.*\); nothing laid here/);
  assert.equal(json(path.join(wt, ".z0-harness/manifest.json")).prepush.state, "main");
  const s = await statusOf(wt, c);
  assert.equal(s.code, 0, s.text);
  assert.match(s.text, /push gate active through the main checkout/);
  const p1 = push(wt);
  assert.equal(p1.findingsRefused, true, p1.text);
  w(path.join(repo, "_z0-docs/stories/9/acks.md"), "ack #1 deadbee\n"); // read from the main checkout
  assert.equal(push(wt).through, true);
});

// ---- the installer runs git and the package hook in a project it does not trust: no program of the repository runs, no hang
test("a hostile repository config cannot make the installer run a program or hang", async () => {
  const base = tmp();
  const marks = path.join(base, "marks");
  fs.mkdirSync(marks);
  const prog = (n) => { const p = path.join(base, n); w(p, `#!/bin/sh\ntouch ${marks}/${n}\nexit 1\n`, 0o755); return p; };
  const src = plainRepo(base, "src");
  git(src, "config", "uploadpack.allowFilter", "true");
  git(src, "config", "uploadpack.allowAnySHA1InWant", "true");
  git(base, "clone", "-q", "--filter=blob:none", "file://" + src, "part");
  const part = path.join(base, "part");
  git(part, "config", "core.sshCommand", prog("sshmark"));
  git(part, "config", "remote.origin.uploadpack", prog("upmark"));
  git(part, "config", "core.fsmonitor", prog("fsmark"));
  git(part, "config", "alias.rev-parse", `!touch ${marks}/alias`);
  git(part, "config", "core.pager", prog("pagermark"));
  git(part, "config", "core.editor", prog("editmark"));
  git(part, "config", "credential.helper", `!touch ${marks}/cred; true`);
  w(path.join(base, "inc.cfg"), `[core]\n\tfsmonitor = ${prog("incmark")}\n\tsshCommand = ${prog("incssh")}\n`);
  git(part, "config", `includeIf.gitdir:${fs.realpathSync(part)}/.path`, path.join(base, "inc.cfg"));
  git(part, "config", "protocol.ext.allow", "always");
  git(part, "config", "protocol.ssh.allow", "always");
  git(part, "remote", "add", "lazy", "ssh://example.invalid/x.git");
  git(part, "config", "remote.lazy.promisor", "true");
  const c = realContent();
  const missing = git(src, "commit-tree", "HEAD^{tree}", "-m", "never fetched"); // exists in the source only
  w(path.join(part, ".git/refs/heads/story/9"), missing + "\n");
  spawnSync("git", ["merge-base", "--is-ancestor", missing, "HEAD"], { cwd: part, env: { ...GITENV, PATH: process.env.PATH }, encoding: "utf8", timeout: 30000 });
  assert.ok(fs.readdirSync(marks).length > 0, "fixture too weak: a plain lazy fetch ran no program of the repository");
  for (const f of fs.readdirSync(marks)) fs.unlinkSync(path.join(marks, f));
  run(install, part, { contentDir: c });
  await statusOf(part, c);
  run(uninstall, part, { contentDir: c });
  assert.deepEqual(fs.readdirSync(marks), []);
  // a FIFO named by [include]: git would block forever opening it; the installer gives up after its limit and says NOT ACTIVE
  const hang = plainRepo(base, "hang");
  const fifo = path.join(base, "fifo");
  assert.equal(spawnSync("mkfifo", [fifo]).status, 0);
  fs.appendFileSync(path.join(hang, ".git/config"), `[include]\n\tpath = ${fifo}\n`);
  const old = _limits.ms;
  _limits.ms = 1500;
  const t0 = Date.now();
  try {
    const r = run(install, hang, { contentDir: c });
    assert.match(r.text, /NOT ACTIVE here \(.*(layout check failed|git cannot)/);
    assert.equal((await statusOf(hang, c)).code, 1);
  } finally {
    _limits.ms = old;
    spawnSync("sh", ["-c", `: > '${fifo}'`], { timeout: 3000 }); // let the orphaned git go
  }
  assert.ok(Date.now() - t0 < 20000, "no hang");
});

test("the --layout line is parsed strictly: anything but `normal|odd <JSON string>` with the matching exit code is NOT ACTIVE", async () => {
  const { normal } = world();
  const r = normal();
  const c = content();
  const fake = path.join(c, "git/pre-push");
  w(fake, '#!/usr/bin/env python3\nimport os, sys\nif sys.argv[1:] == ["--layout"]:\n    sys.stdout.write(os.environ["FAKE_OUT"].replace("@@", os.getcwd()))\n    sys.exit(int(os.environ["FAKE_RC"]))\n', 0o755);
  fs.mkdirSync(path.join(r, ".git/hooks"), { recursive: true });
  wHook(path.join(r, ".git/hooks/pre-push"), fs.readFileSync(fake), 0o755); // the fake IS the installed hook, so only the layout answer decides
  const ask = (out, rc) => withEnv({ FAKE_OUT: out, FAKE_RC: String(rc) }, () => _gate(r, c));
  const here = JSON.stringify(fs.realpathSync(r));
  assert.equal((await ask(`normal ${here}\n`, 0)).state, "active"); // the control
  const bad = {
    "normal with exit 1": [`normal ${here}\n`, 1],
    "odd with exit 0": [`odd "x"\n`, 0],
    "an extra line": [`normal ${here}\nnormal ${here}\n`, 0],
    "text after the line": [`normal ${here}\nmore\n`, 0],
    "no newline": [`normal ${here}`, 0],
    "a bare path, not JSON": [`normal ${fs.realpathSync(r)}\n`, 0],
    "JSON, not a string": [`normal 5\n`, 0],
    "JSON string with junk after it": [`normal ${here} x\n`, 0],
    "a relative path": [`normal "rel/path"\n`, 0],
    "a relative path that exists": [`normal "."\n`, 0],
    "an unknown word": [`ok ${here}\n`, 0],
    "nothing": ["", 0],
    "exit 2": [`normal ${here}\n`, 2],
    "an absolute path that does not exist (realpath fails: never an exception)": [`normal "/no/such/z0-folder"\n`, 0],
  };
  for (const [name, [out, rc]] of Object.entries(bad)) {
    const v = await ask(out, rc);
    assert.equal(v.state, "inactive", `${name}: ${JSON.stringify(v)}`);
  }
  const v = await ask(`odd "a reason\\u001b[31m with ESC"\n`, 1);
  assert.equal(v.state, "inactive");
  assert.doesNotMatch(v.why, /\u001b/); // cleaned for display
  assert.match(v.why, /a reason/);
});

test("paths with two spaces, a tab, a trailing or leading space, unicode, a quote, a backslash or a newline: installed ACTIVE, status 0, a REAL push is checked", async () => {
  const base = tmp();
  git(base, "init", "-q", "--bare", "-b", "main", "remote.git");
  const src = path.join(base, "src");
  git(base, "init", "-q", "-b", "main", src);
  w(path.join(src, "_z0-docs/stories/9/findings.md"), "#1 high, a.py:3, a bug nobody acknowledged\n");
  git(src, "add", "-A");
  git(src, "commit", "-q", "-m", "a");
  git(src, "branch", "story/9");
  git(src, "push", "-q", path.join(base, "remote.git"), "main", "story/9");
  const c = realContent();
  const names = ["two  sp", "tab\tx", "trailing ", " leading", "Dự án", 'q"uote', "back\\slash", "new\nline"];
  for (const name of names) {
    const dir = path.join(base, "w", name);
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    git(base, "clone", "-q", path.join(base, "remote.git"), dir);
    git(dir, "branch", "story/9", "origin/story/9");
    const r = run(install, dir, { contentDir: c });
    assert.equal(r.ok, true, `${JSON.stringify(name)}: ${r.text}`);
    assert.doesNotMatch(r.text, /NOT ACTIVE|NOT VERIFIED|FAILED/, JSON.stringify(name));
    const st = await statusOf(dir, c);
    assert.equal(st.code, 0, `${JSON.stringify(name)}: ${st.text}`);
    assert.equal(_gate(dir, c).state, "active", JSON.stringify(name));
    const p = push(dir);
    assert.equal(p.findingsRefused, true, `${JSON.stringify(name)}: ${p.text}`);
  }
});

test("a hook installed from a 0755 source loses the exec bit (it is started by the venv python); a bin tool from a 0644 source gains it", () => {
  const c = content();
  fs.chmodSync(path.join(c, "hooks/demo.py"), 0o755);
  fs.chmodSync(path.join(c, "hooks/_hook.py"), 0o775);
  const t = proj();
  assert.equal(run(install, t, { contentDir: c }).ok, true);
  assert.equal(fs.statSync(path.join(t, ".z0-harness/hooks/demo.py")).mode & 0o777, 0o644);
  assert.equal(fs.statSync(path.join(t, ".z0-harness/hooks/_hook.py")).mode & 0o777, 0o664);
  assert.equal(fs.statSync(path.join(t, ".z0-harness/bin/tool.py")).mode & 0o777, 0o755);
});

test("every shipped hook with a fragment has the one loader (byte for byte) and calls the planted-module self-test", () => {
  const loader = (s) => s.slice(s.indexOf("import importlib.util, os, sys\n"), s.indexOf('_hook = _load("_hook")\n'));
  const names = fs.readdirSync(path.join(REAL, "hooks")).filter((f) => f.endsWith(".fragment.json")).map((f) => f.replace(".fragment.json", ""));
  assert.ok(names.length >= 6, names.join());
  const ref = loader(rd(path.join(REAL, "hooks/read-narrow.py")));
  assert.match(ref, /def _load\(name\):[\s\S]*sys\.exit\(1 if "--test" in sys\.argv else 0\)/);
  for (const n of names) {
    const s = rd(path.join(REAL, `hooks/${n}.py`));
    assert.equal(loader(s), ref, `${n}: the loader differs`);
    assert.ok(s.includes(`_hook.planted_selftest("${n}", `), `${n}: no planted_selftest call`);
  }
});

test("the temp helper removes its whole root at exit: read-only folders, a FIFO, a symlink to outside; nothing is left in TMPDIR", { skip: process.platform === "win32" }, () => {
  const priv = tmp("z0-helper-"); // a TMPDIR of its own: it must be empty afterwards (it is itself removed by the helper at exit if this test fails)
  const outside = path.join(priv, "outside");
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "keep"), "x");
  const code = `import { tmp } from ${JSON.stringify(path.join(HERE, "_tmp.mjs"))}; import fs from "node:fs"; import path from "node:path"; import { spawnSync } from "node:child_process";
    const d = tmp(); fs.mkdirSync(path.join(d, "ro/inner"), { recursive: true }); fs.writeFileSync(path.join(d, "ro/inner/f"), "x"); fs.chmodSync(path.join(d, "ro/inner"), 0o500); fs.chmodSync(path.join(d, "ro"), 0o000);
    fs.mkdirSync(path.join(d, "fifos")); spawnSync("mkfifo", [path.join(d, "fifos/p")]); fs.symlinkSync(${JSON.stringify(outside)}, path.join(d, "link"));`;
  const r = spawnSync("node", ["--input-type=module", "-e", code], { encoding: "utf8", env: { ...process.env, TMPDIR: priv } });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(fs.readdirSync(priv), ["outside"]);
  assert.equal(rd(path.join(outside, "keep")), "x", "a symlink is removed, never followed");
});

test("a missing or unwritable TMPDIR is found before the first write: exit 1, a clear message, the tree untouched (install, through the API and the CLI)", { skip: process.getuid?.() === 0 }, () => {
  const ro = tmp();
  fs.chmodSync(ro, 0o500);
  for (const dir of ["/nonexistent/z0-tmp", ro]) {
    const t = proj();
    const before = tree(t);
    const code = `const L = []; try { z.install({ target: ${JSON.stringify(t)}, contentDir: ${JSON.stringify(FIX)}, run: good, log: (s) => L.push(s) }); } catch (e) { L.push("error: " + e.message); } console.log(JSON.stringify(L));`;
    const r = spawnSync("node", ["--input-type=module", "-e", `import ${JSON.stringify(path.join(HERE, "_uv.mjs"))}; import * as z from ${JSON.stringify(CLI)}; const good = (c) => ({ stdout: "2.1.400", status: 0 }); ${code}`], { encoding: "utf8", timeout: 20000, env: { ...process.env, TMPDIR: dir } });
    assert.equal(r.status, 0, r.stderr);
    assert.match(JSON.parse(r.stdout).join("\n"), /error: cannot make a temporary folder in .*set TMPDIR to a writable folder.*nothing written/);
    assert.deepEqual(tree(t), before, dir);
    const E = [];
    const r2 = spawnSync("node", [CLI, "install", "-y", "--directory", t], { encoding: "utf8", timeout: 20000, env: { ...process.env, TMPDIR: dir } });
    assert.equal(r2.status, 1);
    assert.match(r2.stderr, /cannot make a temporary folder/);
    assert.deepEqual(tree(t), before, dir);
  }
  fs.chmodSync(ro, 0o700);
});

// ---- story 20: the process folder harness/ became _z0-docs/; no migration, but an old manifest must not crash or refuse
const OLD_LINE = /old folder harness\/ is yours: move it to _z0-docs\/ by hand; the kit no longer reads it/;
test("an old manifest that names harness/ files: update, status and uninstall keep them, do not refuse, and say it once", () => {
  const mk = () => {
    const t = proj();
    assert.equal(run(install, t).ok, true);
    w(path.join(t, "harness/stories/1/brief.md"), "old work\n");
    w(path.join(t, "harness/ledger.tsv"), "old ledger\n");
    const m = json(path.join(t, ".z0-harness/manifest.json"));
    m.files.push({ path: "harness/stories/1/brief.md", sha256: sha("old work\n") }, { path: "harness/ledger.tsv", sha256: sha("old ledger\n") });
    w(path.join(t, ".z0-harness/manifest.json"), JSON.stringify(m));
    return t;
  };
  const keep = (t) => {
    assert.equal(rd(path.join(t, "harness/stories/1/brief.md")), "old work\n");
    assert.equal(rd(path.join(t, "harness/ledger.tsv")), "old ledger\n");
  };
  const once = (r) => assert.equal(r.L.filter((l) => OLD_LINE.test(l)).length, 1, r.text);
  const quiet = (r) => assert.ok(!/ignored|left: harness|refused/.test(r.text), r.text); // no per-file noise for the old folder
  let t = mk();
  let r = run(update, t);
  assert.equal(r.ok, true, r.text);
  keep(t);
  once(r);
  quiet(r);
  assert.ok(!json(path.join(t, ".z0-harness/manifest.json")).files.some((f) => f.path.startsWith("harness/")), "the old entries are dropped");
  t = mk();
  r = run(status, t);
  assert.equal(r.ok, true, r.text);
  assert.ok(!/harness\/(stories|ledger)/.test(r.text), r.text);
  keep(t);
  t = mk();
  r = run(uninstall, t);
  assert.equal(r.ok, true, r.text);
  keep(t);
  once(r);
  quiet(r);
  assert.match(r.text, /kept _z0-docs\/ \(\d+ files, your work\)/);
  assert.ok(fs.existsSync(path.join(t, "_z0-docs/ledger.tsv")));
  // no old manifest, but a harness/ folder beside an installed _z0-docs/: the same one line; without that folder: no line
  t = proj();
  run(install, t);
  assert.ok(!OLD_LINE.test(run(update, t).text));
  w(path.join(t, "harness/x.md"), "mine\n");
  once(run(update, t));
  assert.equal(rd(path.join(t, "harness/x.md")), "mine\n");
});

test("a settings.json that was exactly {} before install is still there, byte for byte, after install then uninstall (A36); one we created is removed", () => {
  const t = proj();
  w(path.join(t, ".claude/settings.json"), "{}\n");
  assert.equal(run(install, t).ok, true);
  assert.notEqual(rd(path.join(t, ".claude/settings.json")), "{}\n", "install wired the hooks into it");
  assert.equal(run(uninstall, t).ok, true);
  assert.equal(rd(path.join(t, ".claude/settings.json")), "{}\n");
  const t2 = proj(); // the control: the file install created itself goes away
  run(install, t2);
  run(uninstall, t2);
  assert.ok(!fs.existsSync(path.join(t2, ".claude/settings.json")));
});

test("the npm package does not carry content/lean (v0.1 installs none of it) but still carries every folder the installer reads", () => {
  const r = spawnSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { cwd: path.join(HERE, ".."), encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const names = JSON.parse(r.stdout)[0].files.map((f) => f.path);
  assert.deepEqual(names.filter((n) => n.startsWith("content/lean")), []);
  for (const must of ["bin/z0-harness.mjs", "bin/uv.mjs", "content/hooks/_hook.py", "content/git/pre-push", "content/skills", "content/templates", "assistants.json"]) assert.ok(names.some((n) => n === must || n.startsWith(must + "/")), must);
});
