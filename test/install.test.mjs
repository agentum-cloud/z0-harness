import { test } from "node:test";
import { PY312, fakeUv, brokenUv, realUv } from "./_uv.mjs";
import assert from "node:assert/strict";
import { mergeSettings, unmergeSettings } from "../bin/z0-harness.mjs";

const P = '"${CLAUDE_PROJECT_DIR}"/.z0-harness/hooks/';
const frag = () => ({
  hooks: {
    PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: P + "no-skip.py" }] }],
    SubagentStop: [{ matcher: "", hooks: [{ type: "command", command: P + "stop-evidence.py", onFailure: "block" }] }],
  },
});
const j = (o) => JSON.stringify(o, null, 2) + "\n";
const lint = { matcher: "Edit", hooks: [{ type: "command", command: "npm run lint" }] };
const user = () => ({
  permissions: { allow: ["Bash(ls)"], deny: [] },
  hooks: { PreToolUse: [lint], Stop: [{ hooks: [{ type: "command", command: "echo done" }] }] },
  env: { A: "1" },
});

test("missing file, null and empty text start from {}", () => {
  for (const t of [null, "", undefined]) {
    const r = mergeSettings(t, frag());
    assert.deepEqual(JSON.parse(r.text), frag());
    assert.ok(r.text.endsWith("\n"));
    assert.deepEqual(r.created, { hooks: true, events: ["PreToolUse", "SubagentStop"] });
    assert.deepEqual(r.removed, []);
    assert.equal(r.added.length, 2);
  }
});

test("user's hooks, other events and other top-level keys are kept, ours appended after", () => {
  const r = mergeSettings(j(user()), frag());
  const s = JSON.parse(r.text);
  assert.deepEqual(Object.keys(s), ["permissions", "hooks", "env"]);
  assert.deepEqual(s.permissions, user().permissions);
  assert.deepEqual(s.env, user().env);
  assert.deepEqual(s.hooks.Stop, user().hooks.Stop);
  assert.deepEqual(s.hooks.PreToolUse, [lint, frag().hooks.PreToolUse[0]]);
  assert.deepEqual(Object.keys(s.hooks), ["PreToolUse", "Stop", "SubagentStop"]);
  assert.deepEqual(r.created, { hooks: false, events: ["SubagentStop"] });
});

test("install twice = install once", () => {
  const once = mergeSettings(j(user()), frag());
  const twice = mergeSettings(once.text, frag());
  assert.equal(twice.text, once.text);
  assert.equal(twice.removed.length, 2);
  assert.deepEqual(twice.created, { hooks: false, events: [] });
  const e = mergeSettings(null, frag());
  assert.equal(mergeSettings(e.text, frag()).text, e.text);
});

test("update with a changed fragment replaces ours and keeps the user's", () => {
  const once = mergeSettings(j(user()), frag());
  const f2 = frag();
  f2.hooks.PreToolUse[0].hooks[0].command = P + "renamed.py";
  delete f2.hooks.SubagentStop;
  const r = mergeSettings(once.text, f2);
  const s = JSON.parse(r.text);
  assert.deepEqual(s.hooks.PreToolUse, [lint, f2.hooks.PreToolUse[0]]);
  assert.deepEqual(s.hooks.SubagentStop, []);
  assert.deepEqual(s.hooks.Stop, user().hooks.Stop);
  assert.deepEqual(r.removed.map((x) => x.command), [P + "no-skip.py", P + "stop-evidence.py"]);
  assert.deepEqual(r.added, [{ event: "PreToolUse", command: P + "renamed.py" }]);
});

test("invalid settings throw INVALID_SETTINGS", () => {
  for (const bad of ["{not json", "[]", "42", "null", '"x"', '{"hooks": []}', '{"hooks": null}', '{"hooks": {"PreToolUse": {}}}']) {
    assert.throws(() => mergeSettings(bad, frag()), { code: "INVALID_SETTINGS" }, bad);
    assert.throws(() => unmergeSettings(bad), { code: "INVALID_SETTINGS" }, bad);
  }
});

test("unmerge restores the original when we created everything", () => {
  for (const t of [null, "", "{}\n"]) {
    const m = mergeSettings(t, frag());
    assert.equal(unmergeSettings(m.text, m.created).text, "{}\n");
  }
  const m = mergeSettings(j(user()), frag());
  const u = unmergeSettings(m.text, m.created);
  assert.equal(u.text, j(user()));
  assert.equal(u.removed.length, 2);
});

test("unmerge without created never drops an array or hooks object", () => {
  const m = mergeSettings(null, frag());
  assert.deepEqual(JSON.parse(unmergeSettings(m.text).text), { hooks: { PreToolUse: [], SubagentStop: [] } });
  const own = j({ hooks: { PreToolUse: [] } });
  const m2 = mergeSettings(own, frag());
  assert.deepEqual(JSON.parse(unmergeSettings(m2.text, m2.created).text), { hooks: { PreToolUse: [] } });
});

test("a group holding the user's command and ours: only ours removed, group stays", () => {
  const mixed = { matcher: "Bash", hooks: [{ type: "command", command: "mine.sh" }, { type: "command", command: P + "x.py" }] };
  const text = j({ hooks: { PreToolUse: [mixed] } });
  const r = unmergeSettings(text);
  assert.deepEqual(JSON.parse(r.text), { hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "mine.sh" }] }] } });
  assert.deepEqual(r.removed, [{ event: "PreToolUse", command: P + "x.py" }]);
  const m = mergeSettings(text, frag());
  assert.deepEqual(JSON.parse(m.text).hooks.PreToolUse[0].hooks, [mixed.hooks[0]]);
});

test("a command with .z0-harness but no slashes is not ours", () => {
  const cmds = ["my.z0-harnessx", "/x/.z0-harness", "a/.z0-harnessy/b".replace("/.z0-harnessy/", ".z0-harness/")];
  const text = j({ hooks: { PreToolUse: cmds.map((command) => ({ hooks: [{ type: "command", command }] })) } });
  const r = unmergeSettings(text);
  assert.equal(r.text, text);
  assert.deepEqual(r.removed, []);
  assert.deepEqual(mergeSettings(text, frag()).removed, []);
});

test("onFailure from the fragment is preserved, user's onFailure untouched", () => {
  const u = { hooks: { Stop: [{ hooks: [{ type: "command", command: "u.sh", onFailure: "warn" }] }] } };
  const s = JSON.parse(mergeSettings(j(u), frag()).text);
  assert.equal(s.hooks.SubagentStop[0].hooks[0].onFailure, "block");
  assert.equal(s.hooks.PreToolUse[0].hooks[0].onFailure, undefined);
  assert.equal(s.hooks.Stop[0].hooks[0].onFailure, "warn");
});

test("the fragment passed in is not mutated, nor aliased into the result", () => {
  const f = frag();
  const copy = structuredClone(f);
  const r = mergeSettings(j(user()), f);
  assert.deepEqual(f, copy);
  const again = mergeSettings(r.text, f);
  assert.deepEqual(f, copy);
  assert.equal(again.text, r.text);
});

test("unmerge keeps a user group added after install, and its event array", () => {
  const m = mergeSettings(null, frag());
  const s = JSON.parse(m.text);
  s.hooks.PreToolUse = [lint];
  const kept = s.hooks.PreToolUse;
  const u = unmergeSettings(j(s), m.created);
  assert.deepEqual(JSON.parse(u.text), { hooks: { PreToolUse: kept } });
});

test("unmerge keeps an empty hooks object the user already had", () => {
  const m = mergeSettings('{"hooks":{}}', frag());
  assert.deepEqual(m.created, { hooks: false, events: ["PreToolUse", "SubagentStop"] });
  assert.deepEqual(JSON.parse(unmergeSettings(m.text, m.created).text), { hooks: {} });
});

test("a fragment command without /.z0-harness/ is refused (twice would differ from once)", () => {
  const bad = [
    { hooks: { Stop: [{ hooks: [{ type: "command", command: "echo hi" }] }] } },
    { hooks: { Stop: [{ hooks: [] }] } },
    { hooks: { Stop: [{ hooks: [{ type: "command", command: P + "a.py" }, { type: "command" }] }] } },
    { hooks: { Stop: [null] } },
  ];
  for (const f of bad) assert.throws(() => mergeSettings(null, f), { code: "INVALID_FRAGMENT" });
});

test("a user's malformed matcher groups (no hooks array, not an object) survive merge and unmerge unchanged (A02)", () => {
  const odd = [{ matcher: "Bash" }, "x", 5, null, { matcher: "Edit", hooks: "echo" }, { hooks: [] }];
  const text = JSON.stringify({ hooks: { PreToolUse: odd, Stop: [{ matcher: "Bash" }] } });
  const m = mergeSettings(text, frag());
  assert.deepEqual(JSON.parse(m.text).hooks.PreToolUse.slice(0, odd.length), odd);
  assert.deepEqual(JSON.parse(m.text).hooks.Stop, [{ matcher: "Bash" }]);
  assert.deepEqual(m.removed, []);
  const again = mergeSettings(m.text, frag()); // a second install strips only ours
  assert.deepEqual(JSON.parse(again.text).hooks.PreToolUse.slice(0, odd.length), odd);
  const u = unmergeSettings(m.text, m.created);
  assert.deepEqual(JSON.parse(u.text), JSON.parse(text));
  assert.deepEqual(u.removed.length, 2);
});
