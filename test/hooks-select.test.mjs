// --hooks: which hooks get settings entries. Every hook file is laid whatever the choice.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmp } from "./_tmp.mjs";
import { PY312, fakeUv, brokenUv, realUv } from "./_uv.mjs";
import { install, update, uninstall, status, deepVerify, main } from "../bin/z0-harness.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.join(HERE, "fixtures/content");
const REAL = path.join(HERE, "../content");
const ALL = fs.readdirSync(path.join(REAL, "hooks")).filter((n) => n.endsWith(".fragment.json")).sort().map((n) => n.split(".")[0]);
const good = (cmd) => ({ stdout: "2.1.400 (Claude Code)\n", status: 0 });
const w = (p, t) => (fs.mkdirSync(path.dirname(p), { recursive: true }), fs.writeFileSync(p, t));
const rd = (p) => fs.readFileSync(p, "utf8");
const json = (p) => JSON.parse(rd(p));
const SET = (t) => path.join(t, ".claude/settings.json");
const MAN = (t) => path.join(t, ".z0-harness/manifest.json");
const proj = () => {
  const d = tmp();
  for (const a of [["init", "-q", "-b", "main"], ["read-tree", "--empty"]]) {
    assert.equal(spawnSync("git", a, { cwd: d, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } }).status, 0);
  }
  return d;
};
const run = (fn, target, o = {}) => {
  const L = [];
  const r = fn({ target, contentDir: REAL, run: good, log: (s) => L.push(s), ...o });
  return { ...r, text: L.join("\n") };
};
// every path with its bytes: "byte-identical" means this
const snap = (d, rel = "") =>
  fs.readdirSync(path.join(d, rel), { withFileTypes: true }).flatMap((e) => {
    const r = rel ? `${rel}/${e.name}` : e.name;
    return e.isDirectory() ? [[r + "/"], ...snap(d, r)] : [[r, e.isFile() ? fs.readFileSync(path.join(d, r), "base64") : "special"]];
  });
// ["PreToolUse phase", ...] of OUR settings entries, sorted
const wired = (t) =>
  Object.entries(json(SET(t)).hooks ?? {})
    .flatMap(([ev, gs]) => gs.flatMap((g) => g.hooks.filter((h) => h.command.includes("/.z0-harness/")).map((h) => `${ev} ${/hooks\/([\w-]+)\.py/.exec(h.command)[1]}`)))
    .sort();
const SUB = ["ledger", "phase", "read-narrow"];
const SUB_WIRED = ["PreToolUse phase", "PreToolUse read-narrow", "SubagentStop ledger", "TeammateIdle ledger"];
const SUB_LINE = /^hooks ON: ledger, phase, read-narrow; OFF: go-grep, no-skip, read-by-diff, stop-evidence$/m;
const hookFiles = (t) => fs.readdirSync(path.join(t, ".z0-harness/hooks")).sort();
const userSettings = () => ({
  env: { A: "1" },
  hooks: { PreToolUse: [{ matcher: "Edit", hooks: [{ type: "command", command: "npm run lint" }] }], SubagentStop: [{ hooks: [{ type: "command", command: "mine.sh" }] }] },
});

test("a subset is wired exactly, every hook file is laid, the manifest records it, the line names ON and OFF", () => {
  const full = proj();
  const a = run(install, full);
  assert.equal(a.ok, true, a.text);
  assert.match(a.text, new RegExp(`^hooks ON: ${ALL.join(", ")}; OFF: none$`, "m"));
  assert.ok(!("hooks" in json(MAN(full))), "all is the default and is not recorded");
  const t = proj();
  const r = run(install, t, { hooks: ["read-narrow", "ledger", "phase"] });
  assert.equal(r.ok, true, r.text);
  assert.deepEqual(wired(t), SUB_WIRED);
  assert.deepEqual(hookFiles(t), hookFiles(full));
  assert.deepEqual(json(MAN(t)).files, json(MAN(full)).files);
  assert.deepEqual(json(MAN(t)).hooks, SUB);
  assert.equal(json(MAN(t)).settings.length, 4);
  assert.match(r.text, SUB_LINE);
  assert.match(r.text, /4 hook entries/);
});

test("update keeps the selection, install twice = once, --hooks all restores, the user's entries survive on and off", () => {
  const t = proj();
  w(SET(t), JSON.stringify(userSettings()));
  const theirs = () => {
    const s = json(SET(t));
    assert.deepEqual(s.env, { A: "1" });
    assert.deepEqual(s.hooks.PreToolUse[0], userSettings().hooks.PreToolUse[0]);
    assert.deepEqual(s.hooks.SubagentStop[0], userSettings().hooks.SubagentStop[0]);
  };
  assert.equal(run(install, t).ok, true);
  const everything = wired(t);
  theirs();
  const off = run(update, t, { hooks: SUB });
  assert.equal(off.ok, true, off.text);
  assert.deepEqual(wired(t), SUB_WIRED);
  assert.match(off.text, /^settings - PreToolUse .*no-skip\.py/m);
  theirs();
  const once = [rd(MAN(t)), rd(SET(t))];
  for (const [fn, o] of [[update, {}], [install, {}], [install, { hooks: ["phase", "read-narrow", "ledger"] }]]) {
    const r = run(fn, t, o);
    assert.equal(r.ok, true, r.text);
    assert.deepEqual([rd(MAN(t)), rd(SET(t))], once);
    assert.match(r.text, SUB_LINE);
    assert.doesNotMatch(r.text, /settings [+-]/);
  }
  const on = run(update, t, { hooks: ["all"] });
  assert.equal(on.ok, true, on.text);
  assert.deepEqual(wired(t), everything);
  assert.ok(!("hooks" in json(MAN(t))));
  theirs();
  run(update, t, { hooks: SUB });
  assert.equal(run(uninstall, t).ok, true);
  assert.deepEqual(json(SET(t)), userSettings());
});

test("uninstall after a subset install: only the user's entries are left; a settings.json we made is removed", () => {
  const t = proj();
  w(SET(t), JSON.stringify(userSettings()));
  run(install, t, { hooks: ["phase"] });
  run(uninstall, t);
  assert.deepEqual(json(SET(t)), userSettings());
  const t2 = proj();
  run(install, t2, { hooks: ["phase"] });
  run(uninstall, t2);
  assert.ok(!fs.existsSync(SET(t2)));
});

test("a wrong --hooks is refused before any write, install and update, listing the valid names", async () => {
  const fresh = proj();
  w(SET(fresh), JSON.stringify(userSettings()));
  const done = proj();
  assert.equal(run(install, done, { hooks: ["phase"] }).ok, true);
  for (const [cmd, t] of [["install", fresh], ["install", done], ["update", done]]) {
    for (const bad of ["nope", "phase,nope", "", " ", ",", "phase,", "phase,,ledger", "phase,phase", "all,all", "all,phase", "ALL", "phase.py", "_hook", "ledger phase", "x\x1b[2J"]) {
      const before = snap(t);
      const E = [];
      const code = await main([cmd, "-y", "--hooks", bad, "--directory", t], { contentDir: REAL, run: good, log() {}, err: (s) => E.push(s) });
      assert.equal(code, 1, `${cmd} ${JSON.stringify(bad)}`);
      assert.ok(E.join("\n").includes(`valid: all, or a list of ${ALL.join(", ")}; nothing written`), E.join("\n"));
      assert.ok(!E.join("").includes("\x1b"));
      assert.deepEqual(snap(t), before, `${cmd} ${JSON.stringify(bad)}`);
    }
  }
  assert.throws(() => run(install, fresh, { hooks: [] }), /nothing written/);
});

test("the CLI flag: spaces around names are fine; status and uninstall refuse --hooks; usage lists it", async () => {
  const t = proj();
  const L = [];
  const E = [];
  const d = { contentDir: REAL, run: good, log: (s) => L.push(s), err: (s) => E.push(s) };
  assert.equal(await main(["install", "-y", "--hooks", " phase , ledger", "--directory", t], d), 0, E.join(""));
  assert.deepEqual(json(MAN(t)).hooks, ["ledger", "phase"]);
  const before = snap(t);
  for (const cmd of ["status", "uninstall"]) assert.equal(await main([cmd, "--hooks", "all", "--directory", t], d), 2);
  assert.deepEqual(snap(t), before);
  assert.match(E.join(""), /--hooks <name,\.\.\.\|all>/);
});

test("status names ON and OFF from what is really wired and says when the manifest selects otherwise", () => {
  const t = proj();
  run(install, t, { hooks: SUB });
  let r = run(status, t);
  assert.equal(r.ok, true, r.text);
  assert.match(r.text, SUB_LINE);
  // a cloned repo whose manifest switches hooks off while settings.json still wires them
  const m = json(MAN(t));
  w(MAN(t), JSON.stringify({ ...m, hooks: ["ledger"] }));
  assert.match(run(status, t).text, /^hooks ON: ledger, phase, read-narrow; OFF: go-grep, no-skip, read-by-diff, stop-evidence \(the manifest selects ledger: update applies that\)$/m);
  // a manifest that claims everything, with nothing wired
  const { hooks, ...plain } = m;
  w(MAN(t), JSON.stringify({ ...plain, settings: [] }));
  fs.rmSync(SET(t));
  assert.match(run(status, t).text, new RegExp(`^hooks ON: none; OFF: ${ALL.join(", ")} \\(the manifest selects all: update applies that\\)$`, "m"));
  // half of a hook's entries is not ON
  run(install, t);
  const s = json(SET(t));
  delete s.hooks.TeammateIdle;
  w(SET(t), JSON.stringify(s));
  r = run(status, t);
  assert.equal(r.ok, false);
  assert.match(r.text, /; OFF: ledger \(/);
});

test("a hostile hooks field in the manifest is refused by status, update, install and uninstall; nothing changes", () => {
  const t = proj();
  run(install, t, { hooks: ["phase"] });
  const m = json(MAN(t));
  for (const bad of [null, "phase", {}, 7, true, [1], [null], [["phase"]], [""], ["Phase"], ["../x"], ["a b"], ["a\n"], ["x\x1b[2J"], ["a".repeat(65)], Array(101).fill("phase")]) {
    w(MAN(t), JSON.stringify({ ...m, hooks: bad }));
    const before = snap(t);
    for (const fn of [status, update, install, uninstall]) assert.throws(() => run(fn, t), /"hooks" is malformed/, `${fn.name} ${JSON.stringify(bad)}`);
    assert.deepEqual(snap(t), before);
  }
  // the bounds themselves, and a repeated name, are accepted
  w(MAN(t), JSON.stringify({ ...m, hooks: ["a".repeat(64), ...Array(99).fill("phase")] }));
  const r = run(update, t);
  assert.equal(r.ok, true, r.text);
  assert.deepEqual(json(MAN(t)).hooks, ["phase"]);
});

test("a recorded name that no longer ships is reported and dropped; with none left all stay off and uninstall is clean", () => {
  const t = proj();
  w(SET(t), JSON.stringify(userSettings()));
  run(install, t, { hooks: ["phase"] });
  w(MAN(t), JSON.stringify({ ...json(MAN(t)), hooks: ["gone", "phase"] }));
  const st = run(status, t);
  assert.equal(st.ok, true, st.text);
  assert.match(st.text, /^hook gone is recorded in the manifest but this version does not ship it/m);
  const r = run(update, t);
  assert.equal(r.ok, true, r.text);
  assert.match(r.text, /^hook gone is recorded in the manifest but this version does not ship it/m);
  assert.deepEqual(json(MAN(t)).hooks, ["phase"]);
  assert.deepEqual(wired(t), ["PreToolUse phase"]);
  // none left, even with a manifest that also forgot its entries: ours still leave settings.json, and `all` does not come back
  w(MAN(t), JSON.stringify({ ...json(MAN(t)), hooks: ["gone"], settings: [] }));
  const r2 = run(update, t);
  assert.equal(r2.ok, true, r2.text);
  assert.deepEqual(wired(t), []);
  assert.deepEqual(json(MAN(t)).hooks, []);
  assert.match(r2.text, new RegExp(`^hooks ON: none; OFF: ${ALL.join(", ")}$`, "m"));
  assert.equal(run(update, t).ok, true);
  assert.deepEqual(wired(t), []);
  run(uninstall, t);
  assert.deepEqual(json(SET(t)), userSettings());
  // the same with a settings.json that was ours alone: no empty shell stays
  const t2 = proj();
  run(install, t2, { hooks: ["phase"] });
  w(MAN(t2), JSON.stringify({ ...json(MAN(t2)), hooks: ["gone"] }));
  run(update, t2);
  run(uninstall, t2);
  assert.ok(!fs.existsSync(SET(t2)));
});

test("an assistant without hooks: uninstall does not touch the user's settings.json", () => {
  const t = proj();
  w(SET(t), '{"env":{}}');
  assert.equal(run(install, t, { tools: ["codex"], hooks: ["phase"] }).ok, true);
  run(uninstall, t);
  assert.equal(rd(SET(t)), '{"env":{}}');
});

// a second fixture hook, `later`, whose script cannot run: only the smoke of a WIRED hook or the --deep of a SHIPPED one can see that
const withLater = (c = tmp()) => {
  fs.cpSync(FIX, c, { recursive: true });
  return c;
};
const addLater = (c) => {
  w(path.join(c, "hooks/later.py"), "import sys\nsys.exit(3)\n");
  w(path.join(c, "hooks/later.fragment.json"), rd(path.join(FIX, "hooks/demo.fragment.json")).replace("demo.py", "later.py").replace("PreToolUse", "SubagentStop"));
};

test("a hook a later version adds stays off under a subset (even one naming every old hook) and is named; it comes on under all", () => {
  const c = withLater();
  const sub = proj();
  const all = proj();
  assert.equal(run(install, sub, { contentDir: c, hooks: ["demo"] }).ok, true);
  assert.equal(run(install, all, { contentDir: c }).ok, true);
  addLater(c);
  w(path.join(c, "hooks/later.py"), rd(path.join(FIX, "hooks/demo.py")));
  assert.match(run(status, sub, { contentDir: c }).text, /^hooks ON: demo; OFF: later$/m);
  const r = run(update, sub, { contentDir: c });
  assert.equal(r.ok, true, r.text);
  assert.match(r.text, /^hooks ON: demo; OFF: later$/m);
  assert.deepEqual(wired(sub), ["PreToolUse demo"]);
  assert.ok(fs.existsSync(path.join(sub, ".z0-harness/hooks/later.py")));
  const r2 = run(update, all, { contentDir: c });
  assert.equal(r2.ok, true, r2.text);
  assert.match(r2.text, /^hooks ON: demo, later; OFF: none$/m);
  assert.deepEqual(wired(all), ["PreToolUse demo", "SubagentStop later"]);
});

test("the smoke runs only the wired hooks; --deep still tests every shipped hook", () => {
  const c = withLater();
  addLater(c);
  assert.equal(run(install, proj(), { contentDir: c }).ok, false, "control: wired, the broken hook fails the smoke");
  const t = proj();
  const r = run(install, t, { contentDir: c, hooks: ["demo"] });
  assert.equal(r.ok, true, r.text);
  assert.match(deepVerify(t, { contentDir: c }).join("\n"), /later\.py --test failed \(exit 3\)/);
});

test("status with a .claude/settings.json that is not JSON says hooks ON: none, never every hook (D4)", () => {
  const t = proj();
  assert.equal(run(install, t).ok, true);
  w(SET(t), "{ not json");
  const r = run(status, t);
  assert.match(r.text, new RegExp(`^hooks ON: none; OFF: ${ALL.join(", ")}( |$)`, "m"), r.text);
});
