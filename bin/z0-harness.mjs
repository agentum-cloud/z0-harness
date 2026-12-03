#!/usr/bin/env node
// z0-harness CLI: install | update | uninstall | status. The pure functions are exported for the tests and the work
// functions take their paths as arguments, so a test can point them at a fixture content dir and a temp project.
import { pathToFileURL, fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createHash, randomBytes } from "node:crypto";
import readline from "node:readline/promises";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createUv, pyvenvVersion, spawnSync, absPathDirs } from "./uv.mjs";

const MARK = "/.z0-harness/";

function invalid(message) {
  return Object.assign(new Error(`invalid settings: ${message}`), { code: "INVALID_SETTINGS" });
}

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isOurs = (h) => isObj(h) && typeof h.command === "string" && h.command.includes(MARK);

function parse(text) {
  if (text === null || text === undefined || text === "") return {};
  let s;
  try {
    s = JSON.parse(text);
  } catch (e) {
    throw invalid(`not valid JSON (${e.message})`);
  }
  if (!isObj(s)) throw invalid("top level is not an object");
  if (Object.hasOwn(s, "hooks")) {
    if (!isObj(s.hooks)) throw invalid("`hooks` is not an object");
    for (const [ev, v] of Object.entries(s.hooks)) {
      if (!Array.isArray(v)) throw invalid(`hooks.${ev} is not an array`);
    }
  }
  return s;
}

// Removes our hook commands in place; a matcher group emptied by that is dropped. Returns [{event, command}].
function stripOurs(s) {
  const removed = [];
  if (!s.hooks) return removed;
  for (const [event, groups] of Object.entries(s.hooks)) {
    s.hooks[event] = groups.filter((g) => {
      if (!isObj(g) || !Array.isArray(g.hooks)) return true;
      const keep = g.hooks.filter((h) => !isOurs(h));
      if (keep.length === g.hooks.length) return true;
      for (const h of g.hooks) if (isOurs(h)) removed.push({ event, command: h.command });
      g.hooks = keep;
      return keep.length > 0;
    });
  }
  return removed;
}

const out = (s) => JSON.stringify(s, null, 2) + "\n";

export function mergeSettings(settingsText, fragment) {
  const s = parse(settingsText);
  const frag = fragment && fragment.hooks;
  if (!isObj(frag) || Object.values(frag).some((v) => !Array.isArray(v))) {
    throw Object.assign(new Error("invalid fragment: needs hooks.<Event> arrays"), { code: "INVALID_FRAGMENT" });
  }
  for (const [event, groups] of Object.entries(frag)) {
    for (const g of groups) {
      if (!isObj(g) || !Array.isArray(g.hooks) || g.hooks.length === 0 || !g.hooks.every(isOurs)) {
        throw Object.assign(new Error(`invalid fragment: every hook command in ${event} must contain ${MARK}`), { code: "INVALID_FRAGMENT" });
      }
    }
  }
  const hadHooks = Object.hasOwn(s, "hooks");
  const removed = stripOurs(s);
  const created = { hooks: !hadHooks, events: [] };
  const added = [];
  if (!hadHooks) s.hooks = {};
  for (const [event, groups] of Object.entries(frag)) {
    if (!Object.hasOwn(s.hooks, event)) {
      s.hooks[event] = [];
      created.events.push(event);
    }
    for (const g of structuredClone(groups)) {
      s.hooks[event].push(g);
      for (const h of g.hooks ?? []) added.push({ event, command: h.command });
    }
  }
  return { text: out(s), added, removed, created };
}

export function unmergeSettings(settingsText, created) {
  const s = parse(settingsText);
  const removed = stripOurs(s);
  if (created && s.hooks) {
    for (const ev of created.events ?? []) {
      if (Object.hasOwn(s.hooks, ev) && s.hooks[ev].length === 0) delete s.hooks[ev];
    }
    if (created.hooks && Object.keys(s.hooks).length === 0) delete s.hooks;
  }
  return { text: out(s), removed };
}


// ---------------------------------------------------------------- helpers
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SETTINGS = ".claude/settings.json";
const MANIFEST = ".z0-harness/manifest.json";
const PREPUSH = ".git/hooks/pre-push";
// The kit's own Python 3.12: ONE venv per user, outside every project (a project's own folder is absent in a git linked worktree, and a clone could plant one there).
// Every hook, git hook and tool runs on it, never on the user's python3. HOME comes from the environment and must be absolute.
const VENV_REL = ".local/share/z0-harness/venv-3.12";
const homeOf = (env = process.env) => {
  if (!env.HOME || !path.isAbsolute(env.HOME)) throw fail("HOME is not set to an absolute path: the kit's Python lives in $HOME/.local/share/z0-harness; nothing written");
  return env.HOME;
};
const kitVenv = () => path.join(homeOf(), VENV_REL);
export const _seam = { uv: null }; // for the tests: a fake uv for every call that passes none
const uvOf = (o) => (o.uv ??= _seam.uv ?? createUv()); // the seam: tests pass a fake with the same three methods
const DOCS = "_z0-docs"; // the folder of the process records (briefs, verdicts, handoffs, ledger): one constant, not a setting
const LEDGER_HEADER = "date\tstory\trole\tagent\tmodel\tinput\tcache_read\twrite_5m\twrite_1h\toutput\tcalls\tunits\tnote\n";
const USAGE = "usage: z0-harness [install|update|uninstall|status|doctor] [-t claude-code,codex] [--profile go] [-y] [--directory <dir>] [--deep] [--offline (doctor)] [--hooks <name,...|all> (install, update)] | cache 1h|5m [--plan subscription|api] | cache-check [--offline] | --list-tools | --help";
export const _rand = { bytes: randomBytes }; // for the tests
const sha = (b) => createHash("sha256").update(b).digest("hex");
const fail = (m) => new Error(m);
const uniq = (a) => [...new Set(a)];
// Text from a project file (manifest paths, settings commands) is untrusted: no control characters (C0, DEL, C1, ESC) reach the terminal.
// also the invisible and direction-changing characters that can make one path look like another
export const clean = (s) => String(s).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u2069\u061c\ufeff]/g, "?");
const cleanLog = (f) => (s) => (f ?? console.log)(clean(s));

export const loadAssistants = (root = ROOT) => JSON.parse(fs.readFileSync(path.join(root, "assistants.json"), "utf8"));

// Lexical check of a relative path (a manifest is untrusted).
const unsafe = (rel) =>
  typeof rel !== "string" || rel === "" || /[\0\\]/.test(rel) || path.isAbsolute(rel) || rel.split("/").some((s) => s === "" || s === "." || s === "..");

// null when `rel` may be written or removed under `target`; else the reason. Refuses any symlink on the way (lstat).
function guard(target, rel) {
  if (unsafe(rel)) return "path escapes the target";
  let cur = target;
  for (const seg of rel.split("/")) {
    cur = path.join(cur, seg);
    let st;
    try {
      st = fs.lstatSync(cur);
    } catch (e) {
      return e.code === "ENOENT" ? null : e.message;
    }
    if (st.isSymbolicLink()) return `symlink at ${path.relative(target, cur)}`;
  }
  return null;
}

// Buffer of a regular file, null when absent; throws on anything else (no blocking reads of fifos, no symlinks).
function readReg(p) {
  let st;
  try {
    st = fs.lstatSync(p);
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
  if (!st.isFile()) throw fail(`${p} is not a regular file`);
  return fs.readFileSync(p);
}

// Write through a temp file in the same folder (random name, O_EXCL: never follows a planted link), then rename.
function put(target, rel, data, mode) {
  const dest = path.join(target, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = path.join(path.dirname(dest), `.${path.basename(dest)}.${_rand.bytes(8).toString("hex")}.tmp`);
  let fd = fs.openSync(tmp, "wx", mode);
  try {
    fs.fchmodSync(fd, mode);
    fs.writeFileSync(fd, data);
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tmp, dest);
  } catch (e) {
    try {
      if (fd !== null) fs.closeSync(fd);
      fs.unlinkSync(tmp);
    } catch {}
    throw e;
  }
}

// Our leftover copies beside `rel`: <name>.new and <name>.new.<n>, from one readdir of the folder.
function sides(target, rel) {
  const dir = path.posix.dirname(rel);
  const base = path.posix.basename(rel);
  if (dir !== "." && guard(target, dir)) return [];
  let names = [];
  try {
    names = fs.readdirSync(path.join(target, dir));
  } catch {}
  return names.filter((n) => n.startsWith(base) && /^\.new(\.\d+)?$/.test(n.slice(base.length))).map((n) => (dir === "." ? n : `${dir}/${n}`));
}

// The first free name for our copy beside an edited file; a copy that is already ours is reused; a file we did not write is never overwritten.
function sideName(target, rel, data) {
  const have = sides(target, rel);
  for (const n of have) {
    const st = fs.lstatSync(path.join(target, n));
    if (st.isFile() && sha(fs.readFileSync(path.join(target, n))) === sha(data)) return n;
  }
  for (let i = 0; ; i++) {
    const n = `${rel}.new${i ? "." + i : ""}`;
    if (!have.includes(n)) return n;
  }
}

// A folder we can write in, for every path, checked before the first write.
function canWrite(target, rels) {
  for (const rel of rels) {
    let d = path.dirname(path.join(target, rel));
    while (!fs.existsSync(d)) d = path.dirname(d);
    try {
      fs.accessSync(d, fs.constants.W_OK);
    } catch {
      throw fail(`cannot write in ${path.relative(target, d) || "."} (for ${rel}); nothing written`);
    }
  }
}

// Empty folders left behind by removals go; never under .git/.
function prune(target, rels) {
  for (const rel of rels) {
    if (rel.startsWith(".git/")) continue;
    for (let d = path.dirname(rel); d !== "."; d = path.dirname(d)) {
      try {
        fs.rmdirSync(path.join(target, d)); // only an empty folder goes
      } catch {
        break;
      }
    }
  }
}

// ---------------------------------------------------------------- checks (the runner is injected)
// The version must stand at the START of the output ("Python 3.12.0", "2.1.300 (Claude Code)") and the command must exit 0.
const ver = (t) => {
  const m = /^\s*(?:Python\s+)?v?(\d+)\.(\d+)\.(\d+)/.exec(t ?? "");
  return m ? [+m[1], +m[2], +m[3]] : null;
};
const atLeast = (v, min) => {
  for (let i = 0; i < 3; i++) if (v[i] !== min[i]) return v[i] > min[i];
  return true;
};
const defaultRun = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: "utf8", timeout: 10000, ...opts }); // opts: the live call of doctor sets cwd, env, a longer timeout
const said = (r) => (r.error || r.status !== 0 ? null : ver(r.stdout) ?? ver(r.stderr));

export const checkNode = (v = process.versions.node) =>
  Number(String(v).split(".")[0]) >= 20 ? { ok: true, msg: `node ${v}` } : { ok: false, msg: `node ${v} is older than 20` };

// ok null = cannot tell (warn, go on); false = too old (refuse): older Claude Code ignores "onFailure", so a crashed guard would let calls through.
export function checkClaude(run = defaultRun) {
  const v = said(run("claude", ["--version"]));
  if (!v) return { ok: null, msg: "claude not found: its version cannot be checked (the hooks need 2.1.295 or newer)" };
  return atLeast(v, [2, 1, 295]) ? { ok: true, msg: `claude ${v.join(".")}` } : { ok: false, msg: `claude ${v.join(".")} is older than 2.1.295` };
}

// ---------------------------------------------------------------- content to target
function walk(dir, rel = "") {
  const out = [];
  const ents = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
  for (const d of ents) {
    if (d.name === "__pycache__" || d.name === ".DS_Store" || d.name.endsWith(".fragment.json")) continue;
    const r = rel ? `${rel}/${d.name}` : d.name;
    if (d.isDirectory()) out.push(...walk(dir, r));
    else if (d.isFile()) out.push(r); // symlinks in the content are never followed
  }
  return out;
}

const ENGINE = [["hooks/", ".z0-harness/hooks/", "strip"], ["bin/", ".z0-harness/bin/", true], ["git/", ".z0-harness/git/", true]];

// [{rel, data, mode}] for the chosen assistant rows. bin/ and git/ files are made executable (run as files); hooks are started by the venv's python (`.venv/bin/python ... file`), so they lose theirs.
// A profile is a folder content/profiles/<name>/ laid only when chosen (--profile <name>) or detected (go.mod for "go"): its bin/ goes to the engine folder
// (.z0-harness/profiles/<name>/bin/, executable, only where hooks are enforced), its templates/ to _z0-docs/templates/<name>/.
const PROFILE_NAME = /^[a-z][a-z0-9-]{0,31}$/;
export const profileNames = (contentDir) => {
  try {
    return fs.readdirSync(path.join(contentDir, "profiles"), { withFileTypes: true }).filter((d) => d.isDirectory() && PROFILE_NAME.test(d.name)).map((d) => d.name).sort();
  } catch {
    return [];
  }
};

export function plan(contentDir, rows, profiles = []) {
  const enf = rows.filter((r) => r.hooks === "enforced");
  const skills = uniq(rows.map((r) => r.skills_dir).filter(Boolean));
  const agents = uniq(enf.map((r) => r.agents_dir).filter(Boolean)); // ponytail: other assistants' agent formats differ; add an adapter per assistant
  const out = [];
  for (const r of walk(contentDir)) {
    const dests = [];
    if (enf.length) {
      for (const [a, b, x] of ENGINE) if (r.startsWith(a)) dests.push([b + r.slice(a.length), x]);
      if (r === "prices.tsv") dests.push([".z0-harness/prices.tsv", false]);
      if (/^agents\/[^/]+\.md$/.test(r)) for (const d of agents) dests.push([`${d}/${r.slice(7)}`, false]);
    }
    if (r.startsWith("skills/")) for (const d of skills) dests.push([`${d}/${r.slice(7)}`, false]);
    if (r.startsWith("templates/")) dests.push([`${DOCS}/templates/${r.slice(10)}`, false]);
    if (r === "docs/process.md") dests.push([`${DOCS}/process.md`, false]);
    const pm = /^profiles\/([^/]+)\/(bin|templates)\/(.+)$/.exec(r);
    if (pm && profiles.includes(pm[1])) {
      if (pm[2] === "bin" && enf.length) dests.push([`.z0-harness/profiles/${pm[1]}/bin/${pm[3]}`, true]);
      if (pm[2] === "templates") dests.push([`${DOCS}/templates/${pm[1]}/${pm[3]}`, false]);
    }
    for (const [rel, exec] of dests) {
      const src = path.join(contentDir, r);
      out.push({ rel, src, data: fs.readFileSync(src), mode: exec === "strip" ? fs.statSync(src).mode & 0o666 : (fs.statSync(src).mode & 0o777) | (exec ? 0o111 : 0) });
    }
  }
  return out;
}

const FRAG = ".fragment.json";
// The names --hooks accepts: one per shipped contentDir/hooks/<name>.fragment.json, in file-name order.
function hookNames(contentDir) {
  const dir = path.join(contentDir, "hooks");
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith(FRAG)).sort().map((n) => n.slice(0, -FRAG.length)) : [];
}

// The fragments of `only` (null: all of them) merged into one, in file-name order. Only settings entries are chosen here: plan() lays every hook file.
function fragment(contentDir, only = null) {
  const dir = path.join(contentDir, "hooks");
  const ev = new Map();
  for (const n of hookNames(contentDir).filter((x) => !only || only.includes(x)).map((x) => x + FRAG)) {
    let f;
    try {
      f = JSON.parse(fs.readFileSync(path.join(dir, n), "utf8"));
    } catch (e) {
      throw fail(`fragment ${n}: ${e.message}`);
    }
    if (!isObj(f) || !isObj(f.hooks)) throw fail(`fragment ${n}: needs hooks.<Event> arrays`);
    for (const [k, g] of Object.entries(f.hooks)) {
      if (!Array.isArray(g)) throw fail(`fragment ${n}: hooks.${k} is not an array`);
      ev.set(k, [...(ev.get(k) ?? []), ...g]);
    }
  }
  return { hooks: Object.fromEntries(ev) };
}

// ---------------------------------------------------------------- hook selection
// null = all. A list is kept as a list even when it names every hook of today, so a hook a later version adds stays off.
// `asked` (--hooks) is refused when wrong; a recorded name that no longer ships is only dropped.
function selectHooks(asked, recorded, shipped) {
  if (asked === undefined) {
    if (recorded === undefined) return { on: null, dropped: [] };
    return { on: shipped.filter((n) => recorded.includes(n)), dropped: uniq(recorded).filter((n) => !shipped.includes(n)) };
  }
  if (asked.length === 1 && asked[0] === "all") return { on: null, dropped: [] };
  if (!asked.length || uniq(asked).length !== asked.length || !asked.every((n) => shipped.includes(n))) {
    throw fail(`--hooks ${JSON.stringify(asked.join(","))} refused (unknown, empty or repeated name); valid: all, or a list of ${shipped.join(", ")}; nothing written`);
  }
  return { on: shipped.filter((n) => asked.includes(n)), dropped: [] };
}
const droppedLine = (n) => `hook ${n} is recorded in the manifest but this version does not ship it: dropped from the selection`;

// ON = every settings entry of the hook is in this settings.json text: what is really wired, not what a manifest claims.
// "ok", "unwired" (an entry of the hook is missing) or "matcher" (the command is there but under another matcher than the fragment's, so Claude Code would not fire it on the same calls)
function wiredState(contentDir, settingsText, n) {
  let have;
  try {
    have = JSON.parse(settingsText).hooks;
  } catch {
    return "unwired";
  }
  let state = "ok";
  for (const [event, groups] of Object.entries(fragment(contentDir, [n]).hooks)) {
    for (const g of groups) {
      for (const h of g.hooks) {
        const mine = (Array.isArray(have?.[event]) ? have[event] : []).filter((x) => (x?.hooks ?? []).some((y) => y?.command === h.command));
        if (!mine.length) return "unwired";
        if (!mine.some((x) => x.matcher === g.matcher)) state = "matcher";
      }
    }
  }
  return state;
}
const hookWired = (contentDir, settingsText, n) => wiredState(contentDir, settingsText, n) === "ok";
function hooksLine(contentDir, settingsText, selected) {
  const names = hookNames(contentDir);
  const on = names.filter((n) => hookWired(contentDir, settingsText, n));
  const want = names.filter((n) => !selected || selected.includes(n));
  const list = (a) => a.join(", ") || "none";
  const differs = want.join() === on.join() ? "" : ` (the manifest selects ${selected ? list(want) : "all"}: update applies that)`;
  return `hooks ON: ${list(on)}; OFF: ${list(names.filter((n) => !on.includes(n)))}${differs}`;
}

// ---------------------------------------------------------------- manifest
// The size is read from the opened descriptor before any byte is read, and at most cap+1 bytes are read: a huge or sparse file costs nothing.
// `follow` is only for the user's OWN settings file (see readSettings); every project file keeps O_NOFOLLOW.
function readCapped(p, cap, name = MANIFEST, follow = false) {
  let fd;
  try {
    fd = fs.openSync(p, fs.constants.O_RDONLY | (follow ? 0 : fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) throw fail(`${p} is not a regular file`);
    if (st.size > cap) throw fail(`${name} is too large (over ${cap} bytes): refused`);
    const buf = Buffer.alloc(cap + 1);
    const n = fs.readSync(fd, buf, 0, cap + 1, 0);
    if (n > cap) throw fail(`${name} is too large (over ${cap} bytes): refused`);
    return buf.subarray(0, n);
  } finally {
    fs.closeSync(fd);
  }
}

// A manifest comes from the project, so it may only name paths this installer writes (never .git/ but the one hook, never a source file).
const MAX_MANIFEST = 1024 * 1024;
const LOCAL = ".claude/settings.local.json";
const MAX_SETTINGS = 1024 * 1024;
const TTLS = ["1h", "5m"];
const PLANS = ["subscription", "api"];
// Names checked 2026-12-01 on https://code.claude.com/docs/en/prompt-caching.md ("Choose the TTL yourself") and https://code.claude.com/docs/en/settings-reference.md
// (#promptcachettl, #subagentpromptcachettl): top-level string keys, "5m" or "1h", any settings file, Claude Code v2.1.242 or later. `promptCacheTtl` is the main
// conversation (interactive, -p, SDK); `subagentPromptCacheTtl` is everything else (subagents, workflows, teammates, compaction). Defaults (same page, same date): a
// subscription within plan usage gets 1 h for the main conversation and 5 min for the rest; an API key, credits or a cloud provider gets 5 min for both. Not verified:
// whether the project folder's long-path encoding (see transcriptDir) is the same for very long paths.
const CACHE_KEYS = ["promptCacheTtl", "subagentPromptCacheTtl"];
const PLAN_KEYS = { subscription: ["subagentPromptCacheTtl"], api: ["promptCacheTtl", "subagentPromptCacheTtl"] };
const okBefore = (b) => b === null || (typeof b === "string" && b.length <= 32); // null = the key was absent
const MAX_ENTRIES = 5000;
const ALLOWED = [".z0-harness/", ".claude/agents/", ".claude/skills/", ".agents/skills/", `${DOCS}/`];
// Before story 20 the process folder was harness/. Nothing was released, so there is no migration: its manifest entries are dropped on read (the folder is the
// user's work, never touched) and one line says so.
const OLD_DOCS = "harness/";
const oldEntry = (f) => isObj(f) && typeof f.path === "string" && f.path.startsWith(OLD_DOCS);
function oldDocsNote(target, m, log) {
  let beside = false;
  try {
    beside = fs.lstatSync(path.join(target, OLD_DOCS)).isDirectory() && fs.existsSync(path.join(target, DOCS));
  } catch {}
  if (m.oldDocs || beside) log(`old folder ${OLD_DOCS} is yours: move it to ${DOCS}/ by hand; the kit no longer reads it`);
}
const allowed = (rel) => rel === PREPUSH || ALLOWED.some((p) => rel.startsWith(p));
function readManifest(target) {
  const why = guard(target, MANIFEST);
  if (why) throw fail(`${MANIFEST}: ${why}`);
  const t = readCapped(path.join(target, MANIFEST), MAX_MANIFEST);
  if (t === null) return null;
  let m;
  try {
    m = JSON.parse(t.toString("utf8"));
  } catch (e) {
    throw fail(`${MANIFEST} is not valid JSON`);
  }
  if (!isObj(m) || !Array.isArray(m.files) || !Array.isArray(m.assistants)) throw fail(`${MANIFEST} is malformed`);
  if (m.files.length > MAX_ENTRIES) throw fail(`${MANIFEST} lists over ${MAX_ENTRIES} files: refused`);
  m.oldDocs = m.files.some(oldEntry);
  m.files = m.files.filter((f) => !oldEntry(f));
  for (const f of m.files) {
    if (!isObj(f) || typeof f.sha256 !== "string" || unsafe(f.path) || !allowed(f.path)) throw fail(`manifest path refused: ${JSON.stringify(f?.path)}`);
  }
  const c = m.created;
  if (c !== undefined && !(isObj(c) && typeof c.hooks === "boolean" && Array.isArray(c.events) && c.events.every((e) => typeof e === "string") && (c.file === undefined || typeof c.file === "boolean"))) {
    throw fail(`${MANIFEST}: "created" is malformed`);
  }
  const pp = m.prepush;
  if (pp !== undefined && !(isObj(pp) && typeof pp.state === "string" && (pp.sha256 === undefined || typeof pp.sha256 === "string"))) throw fail(`${MANIFEST}: "prepush" is malformed`);
  if (!m.assistants.every((a) => typeof a === "string")) throw fail(`${MANIFEST}: "assistants" is malformed`);
  if (m.profiles !== undefined && !(Array.isArray(m.profiles) && m.profiles.every((p) => typeof p === "string" && PROFILE_NAME.test(p)))) throw fail(`${MANIFEST}: "profiles" is malformed`);
  m.profiles = m.profiles ?? [];
  // keys we set in the personal settings file (story 10): only the two cache keys of that one file, only the two values, a short `before`
  if (m.keys !== undefined && !(Array.isArray(m.keys) && m.keys.length <= 8 && m.keys.every((k) => isObj(k) && k.file === LOCAL && CACHE_KEYS.includes(k.key) && TTLS.includes(k.value) && okBefore(k.before)))) {
    throw fail(`${MANIFEST}: "keys" is malformed`);
  }
  m.keys ??= [];
  const hk = m.hooks;
  if (hk !== undefined && !(Array.isArray(hk) && hk.length <= 100 && hk.every((n) => typeof n === "string" && /^[a-z0-9-]{1,64}$/.test(n)))) throw fail(`${MANIFEST}: "hooks" is malformed`);
  if (m.python !== undefined && !(typeof m.python === "string" && /^\d+\.\d+\.\d+$/.test(m.python))) throw fail(`${MANIFEST}: "python" is malformed`);
  m.settings = Array.isArray(m.settings) ? m.settings.filter((s) => isObj(s) && typeof s.event === "string" && typeof s.command === "string") : [];
  return m;
}

const present = (text, { event, command }) => {
  try {
    return (JSON.parse(text).hooks?.[event] ?? []).some((g) => (g?.hooks ?? []).some((h) => h?.command === command));
  } catch {
    return false;
  }
};

// ---------------------------------------------------------------- the kit's Python (one venv per user)
const execFile = (f) => {
  try {
    fs.accessSync(f, fs.constants.X_OK);
    return fs.statSync(f).isFile(); // follows links: a dangling one is not
  } catch {
    return false;
  }
};
// What the shared venv is, from metadata only (nothing in it is run): {ok: true, version} or {why}. Fine = a real folder (not a link), a regular pyvenv.cfg made by uv
// (a `uv` key) with a 3.12 or newer version, and a bin/python that is a file inside it or a link to the uv-managed Python (the path `uv python find --managed-python 3.12`
// prints, or its realpath; uv.find never installs or downloads anything). Anything else is not ours to run: install rebuilds it, status fails.
function venvMeta(uv) {
  try {
    const dir = kitVenv();
    let st;
    try {
      st = fs.lstatSync(dir);
    } catch (e) {
      return { why: e.code === "ENOENT" ? "is missing" : clean(e.message) };
    }
    if (st.isSymbolicLink()) return { why: "is a symlink" };
    if (!st.isDirectory()) return { why: "is not a folder" };
    const cfg = readReg(path.join(dir, "pyvenv.cfg"));
    if (cfg === null) return { why: "has no pyvenv.cfg" };
    const version = pyvenvVersion(cfg.subarray(0, 4096).toString("utf8"));
    if (!version) return { why: "pyvenv.cfg is not one of uv (no `uv` key or no Python version)" };
    if (!atLeast(version, [3, 12, 0])) return { why: `has Python ${version.join(".")}, older than 3.12` };
    const bp = path.join(dir, "bin/python");
    const bst = fs.lstatSync(bp);
    if (bst.isSymbolicLink()) {
      const to = path.resolve(path.dirname(bp), fs.readlinkSync(bp));
      if (!to.startsWith(dir + path.sep)) {
        const managed = uv.find();
        const real = (x) => {
          try {
            return fs.realpathSync(x);
          } catch {
            return null;
          }
        };
        // uv gone or offline: the metadata above says it is the kit's 3.12 venv; its python is then fine when it is an executable regular file (never run here)
        if (!managed && !(version[1] === 12 && execFile(to))) return { why: "has a bin/python that leaves the folder, and uv cannot say where its managed Python is" };
        if (managed && to !== managed && (real(to) === null || real(to) !== real(managed))) return { why: `has a bin/python linking to ${clean(to)}, not the uv-managed Python` };
      }
    } else if (!bst.isFile()) return { why: "has a bin/python that is not a file" };
    return { ok: true, version };
  } catch (e) {
    return { why: clean(e.message).slice(0, 200) };
  }
}
// {py} of the shared venv when its metadata is fine, else {why}: what the installer itself runs (the layout check, usage.py)
function kitPython(uv) {
  const m = venvMeta(uv);
  return m.ok ? { py: path.join(kitVenv(), "bin/python") } : { why: `the kit's Python ${m.why}` };
}
const NO_PY = (why) => `${why}: run npx github:agentum-cloud/z0-harness update`;

// Makes the shared venv when it is absent or not fine. Built in a sibling folder and renamed into place (never cleared in place: another project's hooks may be running
// on the old one); a concurrent install that got there first is adopted; a bad one (a link, a file, an old Python) is moved aside by one rename and removed.
function buildVenv(uv, log) {
  const final = kitVenv();
  const base = path.dirname(final);
  fs.mkdirSync(base, { recursive: true });
  const tmp = path.join(base, `venv-3.12.tmp-${_rand.bytes(6).toString("hex")}`);
  try {
    uv.venv(tmp, log);
    try {
      fs.renameSync(tmp, final);
    } catch (e) {
      if (venvMeta(uv).ok) return; // another install finished first
      const old = `${final}.old-${_rand.bytes(6).toString("hex")}`;
      fs.renameSync(final, old); // a link or a file is moved, not followed
      fs.renameSync(tmp, final);
      fs.rmSync(old, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- pre-push
// Is the push gate active here? Nothing is read from the project's files by heuristics: the LAYOUT is what the hook itself says (`pre-push --layout`, the
// same main_worktree code the push check runs), and the HOOK is the file git itself resolves for `hooks/pre-push` (core.hooksPath from any config source,
// the common git dir of a linked worktree). ACTIVE only when that file is byte for byte ours and executable; a hook of the user's own is NOT VERIFIED
// (we cannot know it calls ours, a mention of our line may be a comment, dead code or an echo).
const MARK_HOOK = ".z0-harness/git/pre-push";
const HOOK_LINE = `"$(git rev-parse --show-toplevel)"/${MARK_HOOK} "$@"`;

// git as the push runs it (the user's own config is kept, it decides where the hook is), but it can run no program the repository names:
// no fsmonitor, no lazy fetch, no transport. A caller's GIT_DIR and the like are dropped.
function gitq(args, cwd) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_") || /^GIT_CONFIG_(GLOBAL|SYSTEM|NOSYSTEM|COUNT|PARAMETERS|KEY_\d+|VALUE_\d+)$/.test(k))); // the config git will honour at push time, wherever it comes from
  Object.assign(env, { GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "z0-harness-none", GIT_NO_REPLACE_OBJECTS: "1", GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" });
  const r = spawnSync("git", ["-c", "core.fsmonitor=false", "-c", "protocol.allow=never", ...args], { cwd, env, encoding: "utf8", timeout: _limits.ms, maxBuffer: 65536 });
  return { ok: r.status === 0 && !r.error, out: (r.stdout ?? "").replace(/\n$/, ""), err: clean((r.stderr ?? "") || r.error?.message || "").slice(0, 300) };
}

// `pre-push --layout` of the PACKAGE copy, run in the target: {kind: "normal", main} or {kind: "odd", why}. Anything unexpected is odd: fail closed.
function layoutOf(target, contentDir, uv) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("PYTHON") && !k.startsWith("GIT_")));
  const kp = kitPython(uv); // the kit's shared Python, never the user's python3 and never a file of the target
  if (!kp.py) return { kind: "odd", why: `the layout check could not start (${kp.why})` };
  const r = spawnSync(kp.py, ["-I", "-B", "-X", "pycache_prefix=/dev/null/z0-harness-none", path.join(contentDir, "git/pre-push"), "--layout"], {
    cwd: target, env, encoding: "utf8", timeout: _limits.ms, maxBuffer: 65536,
  });
  const bad = (why) => ({ kind: "odd", why: `the layout check failed (${why}); a pre-push without a valid --layout is too old` });
  const m = r.status === 0 || r.status === 1 ? /^(normal|odd) ("(?:[^"\\\n]|\\.)*")\n$/.exec(r.stdout ?? "") : null; // exactly one line, the second word a JSON string
  if (!m || (m[1] === "normal") !== (r.status === 0)) return bad(clean(r.error?.message ?? (r.stderr || "no valid answer")).slice(0, 200));
  let v;
  try {
    v = JSON.parse(m[2]);
  } catch {
    return bad("the answer is not a JSON string");
  }
  if (m[1] === "odd") return { kind: "odd", why: clean(v) };
  return path.isAbsolute(v) ? { kind: "normal", main: v } : bad("the main worktree is not an absolute path");
}

// A manifest is not proof of ownership: a hook counts as an older kit's only when its text is the kit's own (the refusal line), not just a hash the manifest names.
const isKitHook = (buf) => buf.includes("z0-harness pre-push: refused");

// {kind: "none", why} no repository; {kind: "odd", why}; {kind: "ok", main, linked, hp, hook}: hook is "ours" | "noexec" | "missing" | "other", hp the file git runs.
function probe(target, contentDir, uv, prevSha) {
  try {
    return probe1(target, contentDir, uv, prevSha);
  } catch (e) { // whatever goes wrong here is a fail-closed verdict, never an exception (the install may already have written files)
    return { kind: "odd", why: `the push gate could not be checked (${clean(e.message).slice(0, 200)})` };
  }
}
function probe1(target, contentDir, uv, prevSha) {
  let ours;
  try {
    ours = fs.readFileSync(path.join(contentDir, "git/pre-push"));
  } catch {
    return { kind: "none", why: "this kit has no push gate" };
  }
  const l = layoutOf(target, contentDir, uv);
  if (l.kind === "odd") return /^not inside a git repository/.test(l.why) && !fs.existsSync(path.join(target, ".git")) ? { kind: "none", why: "no .git here: not a git repository" } : { kind: "odd", why: l.why };
  const top = gitq(["rev-parse", "--show-toplevel"], target);
  if (!top.ok) return { kind: "odd", why: `git cannot read this repository (${top.err})` };
  if (fs.realpathSync(top.out) !== fs.realpathSync(target)) return { kind: "odd", why: `this folder is inside the git repository at ${top.out}: install at the repository root` };
  const gp = gitq(["rev-parse", "--git-path", "hooks/pre-push"], target);
  if (!gp.ok || !gp.out) return { kind: "odd", why: `git cannot say where its hooks are (${gp.err})` };
  const hp = path.resolve(target, gp.out);
  let hook = "missing";
  try {
    const real = fs.realpathSync(hp); // a symlink is followed: it counts only when what it reaches is byte for byte ours (and git runs that)
    const st = fs.statSync(real);
    const cur = st.isFile() ? fs.readFileSync(real) : null;
    if (cur && prevSha && sha(cur) === prevSha && isKitHook(cur) && !cur.equals(ours)) hook = "old"; // an older kit's own hook (the manifest says so, and its text is the kit's): update replaces it
    else if (!cur || st.size !== ours.length || !cur.equals(ours)) hook = "other";
    else {
      hook = "ours";
      try {
        fs.accessSync(hp, fs.constants.X_OK);
      } catch {
        hook = "noexec";
      }
    }
  } catch {}
  return { kind: "ok", main: l.main, linked: fs.realpathSync(l.main) !== fs.realpathSync(target), hp, hook };
}

// {state: "none" | "active" | "inactive" | "unverified", why, via}
function verdict(p) {
  if (p.kind === "none") return { state: "none", why: p.why };
  if (p.kind === "odd") return { state: "inactive", why: p.why };
  if (p.hook === "ours") return p.linked ? { state: "active", via: p.main } : { state: "active" };
  const wrap = (t) => (p.linked ? `install in the main checkout ${p.main} (${t})` : t);
  if (p.hook === "noexec") return { state: "inactive", why: wrap(`pre-push is there but not executable, so git skips it: chmod +x ${p.hp}`) };
  if (p.hook === "old") return { state: "inactive", why: wrap("pre-push is the one of an older kit: run npx github:agentum-cloud/z0-harness update") };
  if (p.hook === "missing") return { state: "inactive", why: wrap("pre-push is not laid") };
  return { state: "unverified", why: wrap(`your own hook ${p.hp} is what git runs`) };
}

const inactive = (why) =>
  `WARNING: the push gate is NOT ACTIVE here (${why}). A push from this project goes out UNCHECKED. The gate supports only a normal repository (a .git folder with an index file, not bare); a linked worktree is covered by the hook of its main checkout.`;
const unverified = (why) =>
  `WARNING: NOT VERIFIED: the installer cannot check that your hook runs ours (${why}); it should call: ${HOOK_LINE}. Until you have checked, a push may go out UNCHECKED.`;
const warn = (v) => (v.state === "unverified" ? unverified(v.why) : inactive(v.why));
export const _limits = { ms: 30000 }; // the timeout of every git / python call here; the tests shorten it
export const _gate = (target, contentDir, uv = _seam.uv ?? createUv()) => verdict(probe(target, contentDir, uv)); // for the tests

function prePush(target, contentDir, log, uv, prevSha) {
  let data;
  try {
    data = fs.readFileSync(path.join(contentDir, "git/pre-push"));
  } catch {
    return { state: "none" };
  }
  let p = probe(target, contentDir, uv, prevSha);
  if (p.kind === "none") {
    log(`pre-push not laid (${p.why})`);
    return { state: "none" };
  }
  const dflt = p.kind === "ok" && !p.linked && p.hp === path.join(path.resolve(target), PREPUSH);
  let laid = false;
  if (dflt && (p.hook === "missing" || p.hook === "old")) {
    const why = guard(target, PREPUSH);
    if (!why) {
      put(target, PREPUSH, data, (fs.statSync(path.join(contentDir, "git/pre-push")).mode & 0o777) | 0o111);
      laid = true;
      p = probe(target, contentDir, uv, prevSha);
    } else log(`pre-push not laid (${why})`);
  }
  const v = verdict(p);
  if (v.state === "active") {
    if (v.via) log(`push gate active through the main checkout (${v.via}); nothing laid here`);
    return v.via ? { state: "main", via: v.via } : { state: "installed", sha256: sha(data) };
  }
  const theirs = p.kind === "ok" && !p.linked && (p.hook === "other" || (p.hook === "missing" && !dflt)); // their own hook, or hooks elsewhere (core.hooksPath)
  if (theirs) log(`add this line to your pre-push hook: ${HOOK_LINE}`);
  else log(`pre-push not laid (${v.why})`);
  log(warn(v));
  return { state: theirs ? (dflt ? "present" : "hooks-path") : "inactive" };
}

// ---------------------------------------------------------------- profiles
// The profiles of this run: the ones already installed, the ones asked for (--profile), and "go" when the target has a go.mod. A bad name is refused
// before anything is written. Nothing here runs go or reads anything but go.mod.
function chooseProfiles(target, contentDir, asked, old, log) {
  const have = profileNames(contentDir);
  for (const n of asked) if (!have.includes(n)) throw fail(`unknown profile: ${clean(n)} (available: ${have.join(", ") || "none"})`);
  const got = uniq([...(old?.profiles ?? []).filter((n) => have.includes(n)), ...asked]);
  if (have.includes("go") && !got.includes("go")) {
    try {
      if (fs.lstatSync(path.join(target, "go.mod")).isFile()) {
        // lstat: a link is not a go.mod
        got.push("go");
        log("profile go: go.mod found");
      }
    } catch {}
  }
  return got;
}

// The module path a go.mod names: `module x`, "x", `x` in backquotes, or the block form `module (` x `)`. "" when there is none, more than one, or
// the line is not clearly a module path: the layer gates fail loudly on "", while a wrong string would make them judge nothing.
export function parseModule(text) {
  const lines = String(text).split("\n").map((l) => l.replace(/\/\/.*/, "").trim());
  const found = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^module(?:\s+|(?=[("`]))(.*)$/.exec(lines[i]);
    if (!m) continue;
    let v = m[1].trim();
    if (v === "(") {
      const body = [];
      for (i++; i < lines.length && lines[i] !== ")"; i++) if (lines[i]) body.push(lines[i]);
      v = i < lines.length && body.length === 1 ? body[0] : "";
    }
    found.push(v);
  }
  const q = found.length === 1 ? /^(?:"([^"]*)"|`([^`]*)`|([^"`]*))$/.exec(found[0]) : null;
  const name = q ? q[1] ?? q[2] ?? q[3] : "";
  return /^[A-Za-z0-9._~+\/-]+$/.test(name) ? name : "";
}

// parseModule of the go.mod in `target`, "" when it cannot be read.
function goModule(target) {
  try {
    if (guard(target, "go.mod")) return "";
    return parseModule(readCapped(path.join(target, "go.mod"), 1024 * 1024)?.toString("utf8") ?? "");
  } catch {
    return "";
  }
}

// _z0-docs/profile.json of a profile: written only when absent (it is the project's file once it exists), one default per key.
const profileJson = (name, target, gate) => gen(`${DOCS}/profile.json`, JSON.stringify({ module: goModule(target), gate, layers: [], grain: 2 }, null, 2) + "\n", false);

// ---------------------------------------------------------------- install / update
const gen = (rel, text, record) => ({ rel, data: Buffer.from(text), mode: 0o644, once: true, record });

function sync(verb, o) {
  const log = cleanLog(o.log);
  const target = path.resolve(o.target);
  const rows = o.assistants ?? loadAssistants();
  const run = o.run ?? defaultRun;
  const old = readManifest(target);
  if (verb === "update" && !old) throw fail("nothing to update: no .z0-harness/manifest.json here");
  const ids = uniq([...(old?.assistants ?? []), ...(o.tools ?? [])]);
  if (!ids.length) ids.push("claude-code");
  for (const id of ids) if (!rows.some((r) => r.id === id)) throw fail(`unknown assistant: ${id} (see --list-tools)`);
  const chosen = rows.filter((r) => ids.includes(r.id));
  const enf = chosen.filter((r) => r.hooks === "enforced");
  const picked = selectHooks(o.hooks, old?.hooks, hookNames(o.contentDir));

  if (enf.length) {
    for (const c of [checkNode(o.node), checkClaude(run)]) {
      if (c.ok === false) throw fail(c.msg);
      if (c.ok === null) log(`warning: ${c.msg}`);
    }
  }

  // Everything that can refuse comes before the first write.
  const uv = uvOf(o);
  if (enf.length) {
    try {
      inTemp(() => {}); // the hook check needs a temp folder: find out now, not after the files are laid
    } catch (e) {
      throw fail(`cannot make a temporary folder in ${os.tmpdir()} (${e.code ?? e.message}): the hook check needs one; set TMPDIR to a writable folder and run again; nothing written`);
    }
  }
  let build = false;
  if (enf.length) {
    homeOf(); // an unset or relative HOME is refused before anything is written
    build = !venvMeta(uv).ok;
    if (build) uv.python(log); // gets uv and its Python 3.12 when they are absent (cache folder only); a failure stops here, nothing written
  }
  let merged = null;
  if (enf.length) {
    const frag = fragment(o.contentDir, picked.on);
    if (Object.keys(frag.hooks).length || old?.settings.length || old?.hooks) {
      const why = guard(target, SETTINGS);
      if (why) throw fail(`${SETTINGS}: ${why}; nothing written`);
      try {
        merged = mergeSettings(readReg(path.join(target, SETTINGS))?.toString("utf8") ?? null, frag);
      } catch (e) {
        throw fail(`${SETTINGS}: ${e.message}; nothing written`);
      }
    }
  }

  const profiles = chooseProfiles(target, o.contentDir, o.profiles ?? [], old, log);
  const entries = plan(o.contentDir, chosen, profiles);
  if (profiles.includes("go")) entries.push(profileJson("go", target, o.gate ?? "make check"));
  if (merged) {
    const planned = new Set(entries.map((e) => e.rel));
    const wrong = merged.added.map((a) => wiredFile(a, planned).bad).filter(Boolean);
    if (wrong.length) throw fail(`${wrong.join("; ")}; nothing written`);
  }
  if (enf.length) {
    const cfg = { gate: o.gate ?? "make check", read_limit: 120, phase_calls: 40, phase_context: 120000, story_branch: "story/{id}" };
    entries.push(gen(".z0-harness/config.json", JSON.stringify(cfg, null, 2) + "\n", true), gen(".z0-harness/.gitignore", "state/\n__pycache__/\n", true));
  }
  entries.push(gen(`${DOCS}/ledger.tsv`, LEDGER_HEADER, false), gen(`${DOCS}/stories/.gitkeep`, "", false), gen(`${DOCS}/round-tables/.gitkeep`, "", false));
  const prev = new Map((old?.files ?? []).map((f) => [f.path, f.sha256]));
  // The CONFLICT scan comes before the first write, so a refused install leaves nothing wired to a planted file.
  const cf = conflicts(target, entries, prev);
  if (cf.length) {
    for (const c of cf) log(`FAILED: CONFLICT: ${say1(c, verb)}`);
    const plain = cf.filter((c) => c.link === undefined).map((c) => c.rel);
    log(plain.length ? `nothing written; move or delete ${plain.join(", ")} (not ours, or edited by you), then run ${verb} again` : "nothing written");
    return { ok: false, failures: cf.map((c) => c.rel), kept: [], left: [], skipped: [] };
  }
  canWrite(target, [...entries.map((e) => e.rel), MANIFEST, ...(merged ? [SETTINGS] : [])]);
  if (enf.length && build) {
    try {
      buildVenv(uv, log);
    } catch (e) {
      throw fail(`${clean(e.message)}; nothing written in the project`);
    }
  }
  const mk = enf.length ? venvMeta(uv) : null;
  if (mk && !mk.ok) throw fail(NO_PY(`the kit's Python ${mk.why} even after it was made`) + "; nothing written in the project");
  const pyver = mk?.version.join("."); // what pyvenv.cfg says, for the manifest and status

  const files = new Map();
  const skipped = [];
  const side = [];
  const sideNames = [];
  let laid = 0; // entries of the plan now in place, _z0-docs/ included
  const left = [];
  const ignored = [];
  const vanished = [];
  const version = o.version ?? JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
  let created = { ...(old?.created ?? { hooks: false, events: [] }) };
  let settings = old?.settings ?? [];
  let prepush = old?.prepush ?? { state: "none" };
  const writeManifest = (partial) => {
    const m = {
      version,
      assistants: ids,
      ...(picked.on ? { hooks: picked.on } : {}),
      ...(pyver ? { python: pyver } : {}),
      files: [...files].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([p, h]) => ({ path: p, sha256: h })),
      settings,
      created,
      prepush,
      profiles,
      ...(old?.keys.length ? { keys: old.keys } : {}),
    };
    if (partial) m.partial = true;
    put(target, MANIFEST, JSON.stringify(m, null, 2) + "\n", 0o644);
  };
  try {
    const seen = new Set();
    for (const e of entries) {
      if (seen.has(e.rel)) continue;
      seen.add(e.rel);
      try {
        const why = guard(target, e.rel);
        if (why) throw fail(why);
        const cur = readReg(path.join(target, e.rel));
        const want = sha(e.data);
        if (cur === null) {
          put(target, e.rel, e.data, e.mode);
          if (e.record !== false) files.set(e.rel, want);
        } else if (e.once) {
          if (prev.has(e.rel)) files.set(e.rel, prev.get(e.rel));
        } else if (sha(cur) === want) {
          files.set(e.rel, want);
        } else if (prev.get(e.rel) === sha(cur)) {
          put(target, e.rel, e.data, e.mode);
          files.set(e.rel, want);
        } else {
          const n = sideName(target, e.rel, e.data); // edited by the user (or not ours): keep theirs, offer ours
          put(target, n, e.data, e.mode);
          side.push(e.rel);
          sideNames.push(n);
          if (prev.has(e.rel)) files.set(e.rel, prev.get(e.rel));
        }
        laid++;
      } catch (x) {
        skipped.push(`${e.rel}: ${x.message}`);
        if (prev.has(e.rel)) files.set(e.rel, prev.get(e.rel));
      }
    }
    for (const [rel, h] of prev) {
      if (seen.has(rel)) continue; // still in the kit
      files.set(rel, h); // listed until it is really gone, so status and uninstall keep reporting it
      if (!rel.startsWith(".z0-harness/")) {
        ignored.push(rel); // not ours to remove on a manifest's word: the plan does not write it
        continue;
      }
      try {
        const why = guard(target, rel);
        if (why) throw fail(why);
        const cur = readReg(path.join(target, rel));
        if (cur === null) files.delete(rel);
        else if (sha(cur) === h) {
          fs.unlinkSync(path.join(target, rel));
          files.delete(rel);
          vanished.push(rel);
        } else left.push(rel);
      } catch (x) {
        skipped.push(`${rel}: ${x.message}`);
      }
    }
    prune(target, vanished);

    if (merged) {
      const sp = path.join(target, SETTINGS);
      const existed = fs.existsSync(sp);
      put(target, SETTINGS, merged.text, existed ? fs.statSync(sp).mode & 0o777 : 0o644);
      created = { ...created, ...(existed ? {} : { file: true }), hooks: created.hooks || merged.created.hooks, events: uniq([...created.events, ...merged.created.events]) };
      settings = merged.added.map((a) => ({ file: SETTINGS, ...a }));
      const k = (x) => `${x.event} ${x.command}`;
      const had = new Set(merged.removed.map(k));
      const now = new Set(merged.added.map(k));
      for (const x of merged.added) if (!had.has(k(x))) log(`settings + ${k(x)}`);
      for (const x of merged.removed) if (!now.has(k(x))) log(`settings - ${k(x)}`);
    } else if (!enf.length) settings = [];
    if (enf.length) prepush = prePush(target, o.contentDir, log, uv, old?.prepush?.sha256);
    writeManifest(false);
  } catch (x) {
    try {
      writeManifest(true);
    } catch {}
    log(`FAILED: ${x.message}; run uninstall to remove what was written`);
    return { ok: false, failures: [x.message], kept: side, left, skipped };
  }

  const claudeSkills = chosen.some((r) => r.skills_dir === ".claude/skills"); // Cursor reads these
  for (const r of chosen) {
    if (r.hooks === "enforced") continue;
    log(r.skills_dir === null && !claudeSkills ? `${r.id}: no skill laid (add -t claude-code to lay .claude/skills, which Cursor also reads); process not enforced` : `process not enforced on ${r.id}: it relies on the agent obeying the skill`);
  }
  for (const s of skipped) log(`skipped (symlink or not a regular file) ${s}`);
  for (const s of sideNames) log(`edited, kept; new copy at ${s}`);
  for (const s of left) log(`left: ${s} (edited, removed from the kit)`);
  for (const s of ignored) log(`ignored (not in the plan): ${s}`);
  if (old) oldDocsNote(target, old, log);
  for (const n of picked.dropped) log(droppedLine(n));
  if (enf.length) log(hooksLine(o.contentDir, merged?.text ?? "", picked.on));
  const hd = path.join(o.contentDir, "hooks");
  const unwired = !enf.length || !fs.existsSync(hd) ? [] : fs.readdirSync(hd).filter((n) => n.endsWith(".py") && !n.startsWith("_") && !fs.existsSync(path.join(hd, n.slice(0, -3) + ".fragment.json")));

  // a folder, fifo or the like where a file of ours belongs is a CONFLICT too, not just "not written"
  const notWritten = skipped.map((s) => (/ is not a regular file$/.test(s) ? `CONFLICT: ${s.split(": ")[0]}` : `not written: ${s}`));
  const bad = [...notWritten, ...(enf.length ? verify(target, entries, settings, o) : []), ...(o.deep && enf.length ? deepFailures(target, o) : [])];
  for (const b of bad) log(`FAILED: ${b}`);
  if (bad.some((b) => b.startsWith("CONFLICT"))) log("run uninstall to remove what was written");
  const word = (verb === "install" ? "installed" : "updated") + (enf.length && !settings.length ? " (no hooks wired)" : "");
  if (!bad.length) log(`${word} z0-harness ${version} (${laid} files${enf.length ? `, ${settings.length} hook entries; ${unwired.length} scripts without a settings entry (libraries or not wired)${unwired.length ? ": " + unwired.join(", ") : ""}` : ""}) in ${target}${prepush.state === "inactive" ? "; WARNING: the push gate is NOT ACTIVE (see above)" : ""}`);
  return { ok: bad.length === 0, failures: bad, kept: side, left, skipped };
}

// Anything in the engine folders that the plan does not write (an extra .py, a package, sitecustomize.py, a .pth, __pycache__): python puts the hook's own
// folder first on sys.path, so such a file would be imported by the hook. Our own .new copies are not importable and are skipped.
function unplanned(target, planned, ours = () => false) {
  const out = new Map();
  const walkDir = (rel) => {
    const l = linkAt(target, rel);
    if (l) return void out.set(l.rel, l); // a linked folder is reported as itself and never read
    let names = [];
    try {
      names = fs.readdirSync(path.join(target, rel)).sort();
    } catch {
      return;
    }
    for (const n of names) {
      const r = `${rel}/${n}`;
      if (planned.has(r) || ours(r) || /\.new(\.\d+)?$/.test(n)) continue;
      let st;
      try {
        st = fs.lstatSync(path.join(target, r));
      } catch {
        continue;
      }
      if (st.isSymbolicLink()) out.set(r, linkAt(target, r));
      else if (st.isDirectory() && ([...planned].some((p) => p.startsWith(r + "/")) || /^\.z0-harness\/profiles(\/|$)/.test(r))) walkDir(r); // a profile folder may be emptied by a kit that drops its tools
      else out.set(r, { rel: r });
    }
  };
  for (const d of [".z0-harness/hooks", ".z0-harness/bin", ".z0-harness/git", ".z0-harness/profiles"]) walkDir(d);
  return [...out.values()];
}

// The first symlink on the way to `rel` (rel itself included): {rel: that folder or file, link: where it points, cleaned}; null if none. Nothing below it is touched.
function linkAt(target, rel) {
  let cur = target;
  let at = "";
  for (const seg of rel.split("/")) {
    cur = path.join(cur, seg);
    at = at ? `${at}/${seg}` : seg;
    let st;
    try {
      st = fs.lstatSync(cur);
    } catch {
      return null;
    }
    if (st.isSymbolicLink()) {
      let to = "?";
      try {
        to = clean(fs.readlinkSync(cur));
      } catch {}
      return { rel: at, link: to };
    }
  }
  return null;
}

// One line for a conflict. A link is named, not listed through, and never advised away by naming what is behind it.
const say1 = (c, verb) => (c.link === undefined ? c.rel : `${c.rel} is a symlink to ${c.link}; remove the link yourself, then run ${verb} again`);

// What would be a CONFLICT before anything is written: a planned engine file that is there with other bytes (not an older copy of ours), or an unplanned entry
// (not an older copy of ours that this run removes).
function conflicts(target, entries, prev) {
  const want = new Map(entries.filter((e) => !e.once).map((e) => [e.rel, sha(e.data)]));
  // null: absent; a Buffer: a regular file; BAD: a folder, fifo, device, unreadable file... never ours, whatever the manifest says
  const BAD = Symbol("bad");
  const read = (rel) => {
    if (guard(target, rel)) return BAD;
    try {
      return readReg(path.join(target, rel));
    } catch {
      return BAD;
    }
  };
  const out = new Map();
  for (const e of entries) {
    const l = linkAt(target, e.rel);
    if (l) {
      out.set(l.rel, l);
      continue;
    }
    const cur = read(e.rel);
    const engine = /^\.z0-harness\/(hooks|bin|git|profiles)\//.test(e.rel);
    const h = want.get(e.rel);
    if (cur === BAD || (engine && h && cur && sha(cur) !== h && sha(cur) !== prev.get(e.rel))) out.set(e.rel, { rel: e.rel });
  }
  const ours = (rel) => {
    const cur = read(rel);
    return Buffer.isBuffer(cur) && prev.get(rel) === sha(cur); // an older copy of ours, which this run replaces or removes
  };
  for (const u of unplanned(target, new Set(want.keys()), ours)) out.set(u.rel, u);
  return [...out.values()];
}

// The one command shape of our hook entries (story 16): python is told to ignore the hook folder, the environment and every pyc (`-I -B`, an unusable
// pycache_prefix), so a module or a __pycache__ planted next to the hook by a clone never runs. Anything else in OUR entries is refused.
const HOOK_CMD = /^"\$HOME\/\.local\/share\/z0-harness\/venv-3\.12\/bin\/python" -I -B -X pycache_prefix=\/dev\/null\/z0-harness-none "\$\{CLAUDE_PROJECT_DIR\}\/(\.z0-harness\/hooks\/[A-Za-z0-9_-]+\.py)"$/;

// {rel} of the hook file a settings entry starts, or {bad} (a message) when the command has another shape or names a file the install does not lay.
const wiredFile = (s, planned) => {
  const m = HOOK_CMD.exec(s.command);
  if (!m) return { bad: `unexpected hook command (wired by ${s.event}): ${s.command}` };
  return planned.has(m[1]) ? { rel: m[1] } : { bad: `${m[1]} is not a hook of this install (wired by ${s.event})` };
};

// Every wired file must be byte for byte ours (CONFLICT otherwise), every hook command must have the shape above and name a regular hook file of this
// install, and every wired hook must pass a SMOKE run (below). The full --test suites are `deepVerify` (--deep) and bin/check: they take a minute or more
// under load, and refusing an honest user because a self-test was slow left a half-installed project (story 4c, measured).
function verify(target, entries, settings, o) {
  const bad = [];
  const want = new Map(entries.map((e) => [e.rel, sha(e.data)]));
  const same = (rel) => {
    let ok = false;
    try {
      const c = readReg(path.join(target, rel));
      ok = c !== null && sha(c) === want.get(rel);
    } catch {}
    if (!ok) bad.push(`CONFLICT: ${rel}`);
  };
  for (const u of unplanned(target, new Set(want.keys()))) bad.push(`CONFLICT: ${say1(u, "install")}`);
  const wired = new Map(); // rel -> the command of its first settings entry (one smoke run per hook file)
  for (const s of settings) {
    const { rel, bad: why } = wiredFile(s, want);
    if (why) {
      bad.push(why);
      continue;
    }
    same(rel);
    try {
      if (!fs.lstatSync(path.join(target, rel)).isFile()) throw 0;
      if (!wired.has(rel)) wired.set(rel, s.command);
    } catch {
      bad.push(`${rel} is missing (wired by ${s.event})`);
    }
  }
  return [...bad, ...smoke(wired, entries, o.smokeMs ?? SMOKE_MS, o.smokeTotalMs ?? SMOKE_TOTAL_MS, uvOf(o))];
}

// python children of the checks: no PYTHON* variable (PYTHONPATH, PYTHONSTARTUP...) of the caller may reach them
const pyEnv = () => ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("PYTHON"))), PYTHONDONTWRITEBYTECODE: "1" });
const inTemp = (fn) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "z0-harness-"));
  try {
    return fn(d);
  } finally {
    fs.rmSync(d, { recursive: true, force: true });
  }
};

// The SMOKE check: every wired hook is started with EXACTLY the command of its settings entry, in a fresh temp project (CLAUDE_PROJECT_DIR) holding
// a copy of the hook files (the one command names $HOME/.local/share/z0-harness/venv-3.12/bin/python, the shared venv), so nothing is written into the user's project. Input: a PreToolUse Read of a small plain file. What each hook must do:
//   read-narrow, read-by-diff, no-skip, phase   allow it (a short read, no story, not Bash, the main session)
//   ledger, stop-evidence                       not their event (they judge SubagentStop / TeammateIdle): allow it
// so the same answer is required of all: exit 0, empty stdout (or JSON that is not a deny/block), empty stderr (the loader prints one line when a hook
// is broken), and a line `<hook> allow ...` in the temp project's hooks.log, which only a hook that really ran can have written (`true` has none).
// Each run gets `ms`; all together at most `totalMs`, a hook left without time is FAILED, so the install never waits more than totalMs (+ a second).
export const SMOKE_MS = 10000;
export const SMOKE_TOTAL_MS = 25000;
function smoke(wired, entries, ms, totalMs, uv) {
  const bad = [];
  if (!wired.size) return bad;
  const kp = kitPython(uv); // the exact command runs on the shared venv, after its metadata check; nothing of the project is run
  if (!kp.py) return [`smoke not run: ${kp.why}`];
  inTemp((dir) => {
    for (const e of entries) {
      if (!/^\.z0-harness\/hooks\/[^/]+\.py$/.test(e.rel)) continue;
      fs.mkdirSync(path.join(dir, path.dirname(e.rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, e.rel), e.data);
    }
    fs.writeFileSync(path.join(dir, "a.txt"), "z0-harness smoke\n");
    const input = JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Read", tool_input: { file_path: path.join(dir, "a.txt") }, session_id: "z0-smoke", cwd: dir });
    const env = { ...pyEnv(), CLAUDE_PROJECT_DIR: dir };
    const end = Date.now() + totalMs;
    for (const [rel, command] of wired) {
      const left = end - Date.now();
      if (left < 300) {
        bad.push(`${rel} smoke not run (the ${totalMs / 1000} s budget of all smoke runs is used up)`);
        continue;
      }
      // `exec` (the command has the one checked shape, so it is a single simple command) makes the timeout kill python itself, not a shell around it
      const r = spawnSync("sh", ["-c", "exec " + command], { cwd: dir, env, input, encoding: "utf8", timeout: Math.min(ms, left), killSignal: "SIGKILL", maxBuffer: 65536 });
      const why = r.error ? (r.error.code === "ETIMEDOUT" ? `no answer in ${(Math.min(ms, left) / 1000).toFixed(1)} s` : r.error.message) : smokeWhy(r, rel, dir);
      if (why) bad.push(`${rel} smoke failed (${clean(why).slice(0, 300)})`);
    }
  });
  return bad;
}
function smokeWhy(r, rel, dir) {
  if (r.status !== 0) return `exit ${r.status}${r.stderr ? ": " + r.stderr.trim() : ""}`;
  if (r.stderr) return `stderr: ${r.stderr.trim()}`;
  const out = (r.stdout ?? "").trim();
  if (out) {
    let j;
    try {
      j = JSON.parse(out);
    } catch {}
    if (!isObj(j)) return `stdout is not JSON: ${out}`;
    if (j.decision === "block" || j.continue === false || ["deny", "ask"].includes(j.hookSpecificOutput?.permissionDecision)) return `it refused a plain Read: ${out}`;
  }
  let log = "";
  try {
    log = fs.readFileSync(path.join(dir, ".z0-harness/state/hooks.log"), "utf8");
  } catch {}
  const name = path.basename(rel, ".py");
  return log.split("\n").some((l) => l.split(" ").slice(1, 3).join(" ") === `${name} allow`) ? null : "it did not log `allow` to hooks.log";
}

// The FULL self-tests of every hook of the PACKAGE (`<the shared venv>/bin/python -I -B -X pycache_prefix=... <copy> --test`, `ms` each, serially), run on a copy in a fresh temp
// project exactly as the smoke is, with the shipped flags: a file of the target is NEVER run (a cloned project controls its own files, its manifest and its
// __pycache__). What the target holds is only compared with the package: a hook that is missing or differs is reported, not run. For `--deep` here and for
// `doctor --deep`. Returns the failures; a hook that hangs fails after `ms`.
export function deepVerify(target, o = {}) {
  const t = path.resolve(target);
  const m = readManifest(t);
  if (!m) throw fail("not installed: no .z0-harness/manifest.json here");
  const ms = o.ms ?? 60000;
  const rows = (o.assistants ?? loadAssistants()).filter((r) => m.assistants.includes(r.id) && r.hooks === "enforced");
  const engine = plan(o.contentDir ?? path.join(ROOT, "content"), rows).filter((e) => e.rel.startsWith(".z0-harness/")); // all of it: a --test reads ../prices.tsv, bin/ ...
  const hooks = engine.filter((e) => /^\.z0-harness\/hooks\/[^/]+\.py$/.test(e.rel));
  const bad = [];
  const kp = kitPython(uvOf(o));
  if (!kp.py) return [`--test not run: ${kp.why}`];
  inTemp((dir) => {
    for (const e of engine) {
      fs.mkdirSync(path.join(dir, path.dirname(e.rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, e.rel), e.data, { mode: e.mode });
    }
    for (const e of hooks) {
      let cur = null;
      try {
        cur = guard(t, e.rel) ? null : readReg(path.join(t, e.rel));
      } catch {}
      if (cur === null || sha(cur) !== sha(e.data)) bad.push(`${e.rel} is ${cur === null ? "missing" : "modified"} in the project (the package copy was tested instead)`);
      const r = spawnSync(kp.py, ["-I", "-B", "-X", "pycache_prefix=/dev/null/z0-harness-none", path.join(dir, e.rel), "--test"], { cwd: dir, encoding: "utf8", timeout: ms, killSignal: "SIGKILL", env: { ...pyEnv(), CLAUDE_PROJECT_DIR: dir }, maxBuffer: 1 << 24 });
      if (r.status !== 0) bad.push(`${e.rel} --test failed (${r.error ? r.error.message : "exit " + r.status})`);
    }
  });
  return bad;
}

const deepFailures = (target, o) => {
  try {
    return deepVerify(target, { ms: o.testMs, contentDir: o.contentDir, assistants: o.assistants, uv: o.uv });
  } catch (e) {
    return [`--deep: ${e.message}`];
  }
};

export const _put = put; // for the tests
export const install = (o) => sync("install", o);
export const update = (o) => sync("update", o);

// ---------------------------------------------------------------- cache and cache-check (story 10)
const show = (v) => (v === null ? "not set" : clean(JSON.stringify(v)));

// A settings file as {s, existed}. Refuses a symlink under `base`, a fifo or folder, a huge file, bad JSON, a non-object. The JSON parser's own message is
// never shown: it quotes the file's text, which can hold a secret. `follow` (the user's own file, never a project's: dotfile managers link it) reads through
// links as Claude Code does; a dangling link is then an absent file (there is nothing for Claude Code to read). A fifo, folder or huge target still refuses.
function readSettings(base, rel, nothing, follow = false) {
  const tail = nothing ? `; ${nothing}` : "";
  const why = follow ? null : guard(base, rel);
  if (why) throw fail(`${rel}: ${why}${tail}`);
  let buf;
  try {
    buf = readCapped(path.join(base, rel), MAX_SETTINGS, rel, follow);
  } catch (e) {
    throw fail(`${rel}: ${e.message}${tail}`);
  }
  if (buf === null) return { s: {}, existed: false };
  let s;
  try {
    s = JSON.parse(buf.toString("utf8"));
  } catch {
    throw fail(`${rel}: not valid JSON${tail}`);
  }
  if (!isObj(s)) throw fail(`${rel}: top level is not an object${tail}`);
  return { s, existed: true };
}
const readLocal = (target, nothing) => readSettings(target, LOCAL, nothing);

// Variables that decide the TTL. Read 2026-12-01: https://code.claude.com/docs/en/prompt-caching.md ("Choose the TTL yourself": the precedence list; "Disable prompt
// caching"), https://code.claude.com/docs/en/env-vars.md (the rows) and https://code.claude.com/docs/en/settings-reference.md (#env). Direction against a key asking 1 h:
//  FORCE_PROMPT_CACHING_5M=1 beats everything: 5 min for both buckets -> fails.
//  CLAUDE_CODE_PROMPT_CACHE_TTL (main) and CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL (the rest) beat their bucket's key. Only "5m" and "1h" count, Claude Code
//    ignores any other value: "5m" -> fails for that bucket; "1h" -> warning (a measured 1 h may not come from the key); anything else -> nothing.
//  DISABLE_PROMPT_CACHING=1: no caching at all -> fails. DISABLE_PROMPT_CACHING_<family>=1: none for that model family -> fails: which models the sessions use cannot be judged here.
//  ENABLE_PROMPT_CACHING_1H (and the deprecated _BEDROCK) rank BELOW the keys, so they cannot take 1 h away -> never fails; a warning, since a measured 1 h may come from it.
// Excluded: a subagent's `experimental.cacheTtl` frontmatter (ranks below the key); CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS (one block's caching, not the TTL).
// Which value applies (#env, "How env values interact with your shell"): a settings `env` value overwrites the shell's, and among files local > project > user, also
// in -p mode without the trust dialog; so ONE effective value per name is judged. On/off variables: "", "0", "false", "no", "off" count as unset (env-vars.md calls this
// the usual rule in its DISABLE_TELEMETRY row); not verified: spellings other than "1" such as "true" are counted as set. Not read: managed settings, --settings, and
// the launch environment of the Desktop app or a self-hosted runner (it wins there).
const SWITCHES = {
  FORCE_PROMPT_CACHING_5M: "forces the 5 min TTL",
  DISABLE_PROMPT_CACHING: "turns prompt caching off",
  ...Object.fromEntries(["HAIKU", "SONNET", "OPUS", "FABLE"].map((f) => [`DISABLE_PROMPT_CACHING_${f}`, "turns prompt caching off for one model family (cannot judge which models your sessions use)"])),
};
const ENABLERS = ["ENABLE_PROMPT_CACHING_1H", "ENABLE_PROMPT_CACHING_1H_BEDROCK"];
const TTL_VARS = { CLAUDE_CODE_PROMPT_CACHE_TTL: "main", CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL: "sub" };
const isOn = (v) => !["", "0", "false", "no", "off"].includes(v.trim().toLowerCase());

// {fails, warns}: what can take the asked 1 h away (or cannot be judged), and what can fake it. Only variable NAMES and file names go into the text, never a value.
function overrides(target, local, env, asked) {
  const fails = [];
  const warns = [];
  const sources = []; // highest precedence first
  const block = (label, s) => {
    if (!Object.hasOwn(s, "env")) return;
    if (isObj(s.env)) sources.push([label, s.env]);
    else fails.push(`${label} cannot be judged: its "env" is not an object`);
  };
  block(LOCAL, local);
  const userDir = env.CLAUDE_CONFIG_DIR || path.join(env.HOME || os.homedir(), ".claude");
  // When --directory is the home folder, both rows name one file: the project row still refuses a link there (the strict rule wins, so that run fails).
  for (const [label, base, rel, follow] of [[SETTINGS, target, SETTINGS, false], ["your user settings.json (~/.claude, or CLAUDE_CONFIG_DIR)", userDir, "settings.json", true]]) {
    try {
      block(label, readSettings(base, rel, "", follow).s);
    } catch (e) {
      fails.push(`${label} cannot be judged, it may override the 1 h cache (${e.message})`);
    }
  }
  sources.push(["this shell", env]);
  for (const name of [...Object.keys(SWITCHES), ...Object.keys(TTL_VARS), ...ENABLERS]) {
    const src = sources.find(([, e]) => Object.hasOwn(e, name));
    if (!src) continue;
    const [where, v] = [src[0], src[1][name]];
    if (typeof v !== "string") fails.push(`${name} in ${where} is not a string: cannot be judged`);
    else if (Object.hasOwn(SWITCHES, name)) {
      if (isOn(v)) fails.push(`${name} (set in ${where}) ${SWITCHES[name]}`);
    } else if (Object.hasOwn(TTL_VARS, name)) {
      const bucket = TTL_VARS[name];
      if (!asked[bucket]) continue;
      const who = bucket === "main" ? "the main conversation" : "subagents";
      if (v === "5m") fails.push(`${name} (set in ${where}) forces the 5 min TTL for ${who}, over the settings key`);
      else if (v === "1h") warns.push(`${name} (set in ${where}) decides the TTL for ${who} instead of the settings key: a measured 1 h does not prove the key works`);
    } else if (isOn(v)) warns.push(`${name} (set in ${where}) also asks for 1 h (it ranks below the settings keys): a measured 1 h may come from it`);
  }
  return { fails, warns };
}

// Puts `before` back for every key whose value is still the one we wrote; a key the user changed since is left alone.
function restoreKeys(s, list) {
  const done = [];
  const kept = [];
  for (const k of list) {
    if (Object.hasOwn(s, k.key) && s[k.key] === k.value) {
      if (k.before === null) delete s[k.key];
      else s[k.key] = k.before;
      done.push(k);
    } else kept.push(k);
  }
  return { done, kept };
}

// The read factor of the default row of content/prices.tsv, as text; "not measured" when the table cannot be read.
function readFactor(contentDir) {
  try {
    const [head, ...rows] = fs.readFileSync(path.join(contentDir, "prices.tsv"), "utf8").split("\n");
    const col = head.split("\t").indexOf("cache_read_factor");
    const row = rows.map((r) => r.split("\t")).find((r) => r[0] === "*");
    return col >= 0 && row && /^\d+(\.\d+)?$/.test(row[col]) ? `${row[col]}x (content/prices.tsv, default row)` : "not measured";
  } catch {
    return "not measured";
  }
}

export function cache(o) {
  const log = cleanLog(o.log);
  const target = path.resolve(o.target);
  if (!TTLS.includes(o.ttl) || !PLANS.includes(o.plan)) throw fail("cache needs 1h or 5m and --plan subscription|api");
  const m = readManifest(target);
  if (!m) throw fail("not installed here: run `z0-harness install` first (the keys are recorded in the manifest, so that uninstall can put them back)");
  const { s, existed } = readLocal(target, "nothing written");
  const want = PLAN_KEYS[o.plan];
  for (const k of CACHE_KEYS) if (Object.hasOwn(s, k) && !okBefore(s[k])) throw fail(`${LOCAL}: ${k} is not a short string; fix it by hand; nothing written`);
  canWrite(target, [LOCAL, MANIFEST]);
  // a key of an earlier run that this plan does not use goes back to what it was, if it is still ours
  const stale = restoreKeys(s, m.keys.filter((k) => !want.includes(k.key)));
  const keys = [];
  const lines = [];
  for (const key of want) {
    const rec = m.keys.find((k) => k.key === key);
    const cur = Object.hasOwn(s, key) ? s[key] : null;
    const before = rec && cur === rec.value ? rec.before : cur; // ours already: keep the first `before`, so twice = once
    if (cur !== o.ttl) {
      s[key] = o.ttl;
      lines.push(`${key}: ${show(cur)} -> ${show(o.ttl)}`);
    }
    keys.push({ file: LOCAL, key, value: o.ttl, before });
  }
  for (const k of stale.done) lines.push(`${k.key}: ${show(k.value)} -> ${show(k.before)} (not used on this plan)`);
  const same = JSON.stringify(keys) === JSON.stringify(m.keys);
  if (!lines.length && same) log(`already set: ${LOCAL} is as asked (${want.join(", ")} ${show(o.ttl)}); nothing changed`);
  else {
    const sp = path.join(target, LOCAL);
    const mode = existed ? fs.statSync(sp).mode & 0o777 : 0o644;
    // the manifest first: a record of a value that was never written is harmless (uninstall only touches a value that is still ours)
    put(target, MANIFEST, JSON.stringify({ ...m, settings: m.settings, keys: keys }, null, 2) + "\n", 0o644);
    put(target, LOCAL, out(s), mode);
    log(`cache ${o.ttl}, plan ${o.plan}: wrote ${LOCAL}`);
    for (const l of lines) log(`  ${l}`);
    if (!existed) log(`  new file: keep it out of git (add ${LOCAL} to .gitignore); the plan is personal`);
  }
  if (o.plan === "subscription") log("  promptCacheTtl: not touched (on a subscription the main conversation already gets 1 h within the plan's usage; the subagents get 5 min)");
  if (o.ttl === "1h") {
    const ov = overrides(target, s, o.env ?? process.env, { main: s.promptCacheTtl === "1h", sub: s.subagentPromptCacheTtl === "1h" });
    for (const x of [...ov.fails, ...ov.warns]) log(`  warning: ${x}`);
  }
  log(`what it costs, as multiples of the input price: cache write 1 h 2x, cache write 5 min 1.25x (https://platform.claude.com/docs/en/about-claude/pricing, not re-checked here), cache read ${readFactor(o.contentDir ?? path.join(ROOT, "content"))}.`);
  log("  Example, a 10,000-token prefix: 5 min write 12,500 units, 1 h write 20,000, a read 1,000 (units of input price). No saving is claimed: it depends on how often the prefix is read again after 5 minutes.");
  if (o.ttl === "5m") log('  5m writes "5m" into the same keys (explicit, not removed: the value stays 5 min if Claude Code\'s default changes); uninstall restores what was there before.');
  log("  Apply: restart Claude Code; then `z0-harness cache-check` proves what was really written. Needs Claude Code v2.1.242 or later.");
  return { ok: true };
}

export const _cacheLimits = { ms: 120000 }; // the timeout of the live `claude -p` call; the tests shorten it
const count = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : null);

// One `claude -p --model haiku --output-format json` run in a temp folder. {write1h, write5m} or {why}. Its settings file is BUILT, never copied, and holds only our
// two keys with "5m" or "1h": `claude -p` shows no workspace-trust dialog, so a hook, `env` or `apiKeyHelper` of a cloned project's file would run as the user.
function liveMain(s, o) {
  const env = { ...(o.env ?? process.env) };
  delete env.CLAUDE_PROJECT_DIR;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z0h-cache-"));
  env.PWD = dir; // the caller's PWD and OLDPWD would name the project
  delete env.OLDPWD;
  try {
    fs.mkdirSync(path.join(dir, ".claude"));
    const ours = Object.fromEntries(CACHE_KEYS.filter((k) => Object.hasOwn(s, k) && TTLS.includes(s[k])).map((k) => [k, s[k]]));
    fs.writeFileSync(path.join(dir, LOCAL), JSON.stringify(ours));
    const r = spawnSync("claude", ["-p", "--model", "haiku", "--output-format", "json", "--", "Reply with the single word ok."], {
      cwd: dir, env, encoding: "utf8", timeout: _cacheLimits.ms, maxBuffer: 8 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"],
    });
    if (r.error?.code === "ENOENT") return { why: "claude not found on PATH" };
    if (r.error?.code === "ETIMEDOUT") return { why: `claude did not answer in ${Math.round(_cacheLimits.ms / 1000)} s (timed out)` };
    if (r.error) return { why: `claude could not run (${clean(r.error.message).slice(0, 120)})` };
    if (r.status !== 0) return { why: `claude exited ${r.status}: ${clean(r.stderr || r.stdout || "").trim().slice(0, 160)}` };
    let j;
    try {
      j = JSON.parse(r.stdout);
    } catch {
      return { why: "claude's output is not JSON" };
    }
    if (Array.isArray(j)) j = j.findLast((x) => isObj(x) && x.type === "result") ?? null;
    if (!isObj(j)) return { why: "claude's output has no result object" };
    if (j.is_error === true) return { why: `claude reported an error: ${clean(String(j.result ?? "")).slice(0, 160)}` };
    const cc = isObj(j.usage) && isObj(j.usage.cache_creation) ? j.usage.cache_creation : null;
    const write1h = count(cc?.ephemeral_1h_input_tokens);
    const write5m = count(cc?.ephemeral_5m_input_tokens);
    if (write1h === null) return { why: "the output has no usage.cache_creation.ephemeral_1h_input_tokens (a field this Claude Code version does not report)" };
    return { write1h, write5m };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// <config dir>/projects/<project path with every character outside [A-Za-z0-9] as "-">/<session>/subagents/agent-*.jsonl, seen on real transcripts 2026-12-01.
// The newest one written after `since` (ms), as {file} or {why}. Only regular files, never through a link.
function newestSubagent(o, target, since) {
  const cfg = o.claudeDir ?? process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), ".claude");
  const names = new Set([target]);
  try {
    names.add(fs.realpathSync(target));
  } catch {}
  const reg = (p) => {
    try {
      const st = fs.lstatSync(p);
      return st.isFile() ? st : null;
    } catch {
      return null;
    }
  };
  let dir = null;
  for (const n of names) {
    const d = path.join(cfg, "projects", n.replace(/[^A-Za-z0-9]/g, "-"));
    try {
      if (fs.lstatSync(d).isDirectory()) dir = d;
    } catch {}
    if (dir) break;
  }
  if (!dir) return { why: "no Claude data folder for this project yet" };
  let best = null;
  let seen = 0;
  let sessions = [];
  try {
    sessions = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory());
  } catch {}
  for (const e of sessions) {
    let files = [];
    try {
      files = fs.readdirSync(path.join(dir, e.name, "subagents"));
    } catch {}
    for (const f of files) {
      if (!/^agent-[A-Za-z0-9_-]+\.jsonl$/.test(f) || ++seen > 20000) continue;
      const p = path.join(dir, e.name, "subagents", f);
      const st = reg(p);
      if (st && st.mtimeMs > since && (!best || st.mtimeMs > best.mtimeMs)) best = { file: p, mtimeMs: st.mtimeMs };
    }
  }
  return best ?? { why: "no subagent transcript written after the settings change" };
}

// `usage.py` of the package (it dedupes the repeated lines of one API message): {write1h, write5m, read} or {why}.
function measureTranscript(file, contentDir, uv) {
  const kp = kitPython(uv);
  if (!kp.py) return { why: `usage.py could not start (${kp.why})` };
  const r = spawnSync(kp.py, ["-I", "-B", "-X", "pycache_prefix=/dev/null/z0-harness-none", path.join(contentDir, "hooks/usage.py"), file], { encoding: "utf8", timeout: 30000, maxBuffer: 65536 });
  let j = null;
  try {
    j = JSON.parse(r.stdout);
  } catch {}
  if (r.status !== 0 || !isObj(j) || count(j.write_1h) === null) return { why: `usage.py could not read the transcript (${clean(r.error?.message ?? r.stderr ?? "no answer").trim().slice(0, 120)})` };
  return { write1h: j.write_1h, write5m: count(j.write_5m) ?? 0, read: count(j.cache_read) ?? 0 };
}

// Fails (ok false) unless the 1 h tokens are > 0 wherever 1 h is asked in the settings file. Says what was measured and what was not.
export function cacheCheck(o) {
  const log = cleanLog(o.log);
  const target = path.resolve(o.target);
  const { s } = readLocal(target, "nothing checked");
  const asked = { main: s.promptCacheTtl === "1h", sub: s.subagentPromptCacheTtl === "1h" };
  if (!asked.main && !asked.sub) {
    log(`FAILED: ${LOCAL} asks for no 1 h cache (promptCacheTtl ${show(Object.hasOwn(s, "promptCacheTtl") ? s.promptCacheTtl : null)}, subagentPromptCacheTtl ${show(Object.hasOwn(s, "subagentPromptCacheTtl") ? s.subagentPromptCacheTtl : null)}); run \`z0-harness cache 1h --plan subscription|api\``);
    return { ok: false };
  }
  log(`settings: 1 h asked for ${[asked.main && "the main conversation (promptCacheTtl)", asked.sub && "subagents (subagentPromptCacheTtl)"].filter(Boolean).join(" and ")}`);
  const ov = overrides(target, s, o.env ?? process.env, asked); // the live call runs outside the project, so what the project overrides is judged here
  for (const x of ov.fails) log(`FAILED: override: ${x}`);
  for (const x of ov.warns) log(`warning: ${x}`);
  log("overrides read from: this shell and the `env` block of the project's two settings files and your user settings; not read: managed settings, --settings");
  let ok = ov.fails.length === 0;
  if (o.offline) {
    log("--offline: only settings and the shell were read; nothing was measured, so this does not prove that a 1 h cache is written");
    return { ok };
  }
  const judge = (name, wanted, r, note) => {
    if (r.why) {
      log(`${wanted ? "FAILED" : "info"}: ${name}: not measured: ${r.why}`);
      return void (ok = ok && !wanted);
    }
    const good = r.write1h > 0;
    log(`${good || !wanted ? (wanted ? "ok" : "info") : "FAILED"}: ${name}: 1 h cache write ${r.write1h} tokens, 5 min write ${r.write5m}${note ? ` (${note})` : ""}`);
    ok = ok && (good || !wanted);
  };
  judge("main conversation (live claude -p --model haiku, temp folder with only the two TTL keys)", asked.main, liveMain(s, o), asked.main ? "" : "default on a subscription; says nothing about subagentPromptCacheTtl");
  if (asked.sub) {
    const since = fs.lstatSync(path.join(target, LOCAL)).mtimeMs;
    const f = newestSubagent(o, target, since);
    if (f.why) log(`FAILED: subagents: not measured: ${clean(f.why)}; run one small task with a subagent in this project (restart Claude Code first), then run cache-check again`);
    else judge(`subagents (newest transcript after the change: ${path.basename(f.file)})`, true, measureTranscript(f.file, o.contentDir ?? path.join(ROOT, "content"), uvOf(o)), "");
    ok = ok && !f.why;
  } else log("subagents: 1 h not asked, not checked");
  if (asked.sub && !asked.main) log("note: on a subscription the main check passes with or without the subagent key; only the subagent line above proves it");
  return { ok };
}

// ---------------------------------------------------------------- uninstall / status
// A manifest travels with the project, so it is not proof of ownership: only the engine folder and the paths the current plan writes are ours.
function owner(o, m) {
  const rows = (o.assistants ?? loadAssistants()).filter((r) => m.assistants.includes(r.id));
  const planned = new Set(plan(o.contentDir ?? path.join(ROOT, "content"), rows, m.profiles).map((e) => e.rel));
  return { planned, mine: (rel) => rel.startsWith(".z0-harness/") || planned.has(rel) };
}

// __pycache__ folders under .z0-harness/ (not through symlinks).
function pycaches(target) {
  const out = [];
  const links = [];
  const walkDir = (rel) => {
    let ents = [];
    try {
      ents = fs.readdirSync(path.join(target, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of ents) {
      const r = `${rel}/${e.name}`;
      if (e.isSymbolicLink()) links.push(r); // never followed
      else if (!e.isDirectory()) continue;
      else if (e.name === "__pycache__") out.push(r);
      else walkDir(r);
    }
  };
  if (!guard(target, ".z0-harness")) walkDir(".z0-harness");
  return { out, links };
}

export function uninstall(o) {
  const log = cleanLog(o.log);
  const target = path.resolve(o.target);
  const m = readManifest(target);
  if (!m) throw fail("nothing to uninstall: no .z0-harness/manifest.json here");
  const { mine } = owner(o, m);
  let text = null;
  let rmSettings = false; // settings change, worked out first: if it cannot be done we stop with nothing removed (a dead hook file under a live entry could block every stop)
  if (m.settings.length || m.created?.hooks || m.created?.events.length) { // also with every hook off: the empty arrays we made go
    const why = guard(target, SETTINGS);
    if (why) throw fail(`${SETTINGS}: ${why}; nothing removed`);
    const cur = readReg(path.join(target, SETTINGS));
    if (cur !== null) {
      try {
        text = unmergeSettings(cur.toString("utf8"), m.created).text;
        rmSettings = m.created?.file === true && Object.keys(JSON.parse(text)).length === 0;
      } catch (e) {
        throw fail(`${SETTINGS}: ${e.message}; nothing removed`);
      }
    }
  }
  let keyText = null; // the personal settings file with our cache keys put back, worked out first for the same reason
  let keyDone = [];
  let keyKept = [];
  if (m.keys.length) {
    const l = readLocal(target, "nothing removed");
    ({ done: keyDone, kept: keyKept } = restoreKeys(l.s, m.keys));
    if (keyDone.length) keyText = out(l.s);
  }
  const gone = [];
  if (keyText !== null) {
    const sp = path.join(target, LOCAL);
    put(target, LOCAL, keyText, fs.statSync(sp).mode & 0o777);
    for (const k of keyDone) log(`settings: ${LOCAL} ${k.key} put back (${show(k.before)})`);
  }
  if (text !== null) {
    const sp = path.join(target, SETTINGS);
    if (rmSettings) fs.unlinkSync(sp);
    else put(target, SETTINGS, text, fs.statSync(sp).mode & 0o777);
    if (rmSettings) gone.push(SETTINGS);
    log(`settings: removed ${m.settings.length} hook entries of ours`);
  }
  const left = [];
  for (const k of keyKept) left.push(`${LOCAL} ${k.key} (not ours any more: changed by you)`);
  let kept = 0;
  const leave = (rel, why) => {
    if (!left.some((x) => x.startsWith(rel + " "))) left.push(`${rel} (${why})`); // one line per path
  };
  const drop = (rel, want) => {
    const why = guard(target, rel);
    if (why) return leave(rel, why);
    try {
      const cur = readReg(path.join(target, rel));
      if (cur === null) return;
      if (sha(cur) !== want) return leave(rel, "edited");
      fs.unlinkSync(path.join(target, rel));
      gone.push(rel);
    } catch (x) {
      leave(rel, x.message);
    }
  };
  for (const f of m.files) {
    if (!mine(f.path)) leave(f.path, "ignored: not in the plan");
    else {
      if (f.path.startsWith(`${DOCS}/`)) kept++; // the user's work
      else drop(f.path, f.sha256);
      left.push(...sides(target, f.path));
    }
  }
  let pkg = null; // the hook is ours only if it is the package's own file, or the one the manifest says this kit laid (an older kit's), whatever else the manifest says
  try {
    pkg = sha(fs.readFileSync(path.join(o.contentDir ?? path.join(ROOT, "content"), "git/pre-push")));
  } catch {}
  let curHook = null;
  try {
    curHook = guard(target, PREPUSH) ? null : readReg(path.join(target, PREPUSH));
  } catch {}
  const want = curHook && m.prepush?.sha256 && sha(curHook) === m.prepush.sha256 && isKitHook(curHook) ? m.prepush.sha256 : pkg;
  if (m.prepush?.state === "installed" && want) drop(PREPUSH, want);
  for (const rel of [".z0-harness/state", MANIFEST]) {
    if (guard(target, rel) || !fs.existsSync(path.join(target, rel))) continue;
    fs.rmSync(path.join(target, rel), { recursive: true, force: true });
    gone.push(rel);
  }
  const pc = pycaches(target);
  for (const l of pc.links) leave(l, "symlink");
  for (const d of pc.out) {
    fs.rmSync(path.join(target, d), { recursive: true, force: true }); // generated, never ours to keep
    gone.push(d);
  }
  for (const u of unplanned(target, new Set())) leave(u.rel, u.link === undefined ? "not ours, kept" : "symlink"); // whatever is still in the engine folders
  prune(target, gone);
  log(`uninstalled: ${gone.length} paths removed; kept ${DOCS}/ (${kept} files, your work)`);
  try {
    log(`kept the kit's Python ${kitVenv()} (your other projects use it); to remove it: rm -rf ${kitVenv()}`);
  } catch {}
  for (const l of left) log(`left: ${l}`);
  oldDocsNote(target, m, log);
  return { ok: true, removed: gone, left };
}

// "ok", "modified" or "missing": a manifest file as it stands in the project (never through a link, never run)
function fileState(target, f) {
  try {
    const cur = guard(target, f.path) ? null : readReg(path.join(target, f.path));
    if (cur !== null) return sha(cur) === f.sha256 ? "ok" : "modified";
  } catch {}
  return "missing";
}

export function status(o) {
  const log = cleanLog(o.log);
  const target = path.resolve(o.target);
  const m = readManifest(target);
  if (!m) throw fail("not installed: no .z0-harness/manifest.json here");
  const { planned, mine } = owner(o, m);
  let ok = true;
  const say = (s, good) => {
    ok = ok && good;
    log(s);
  };
  log(`z0-harness ${m.version}; assistants: ${m.assistants.join(", ")}${m.profiles.length ? `; profiles: ${m.profiles.join(", ")}` : ""}`);
  for (const f of m.files) {
    if (!mine(f.path)) {
      log(`ignored (not in the plan): ${f.path}`);
      continue;
    }
    const st = fileState(target, f);
    say(`${st.padEnd(8)} ${f.path}`, st === "ok");
  }
  let text = "";
  try {
    text = readReg(path.join(target, SETTINGS))?.toString("utf8") ?? "";
  } catch {}
  for (const s of m.settings) {
    const p = present(text, s);
    say(`${p ? "present" : "missing"}  ${s.event} ${s.command}`, p);
  }
  if (m.keys.length) {
    let cur = {};
    try {
      cur = readLocal(target, "").s;
    } catch {}
    for (const k of m.keys) log(`${Object.hasOwn(cur, k.key) && cur[k.key] === k.value ? "set     " : "changed "} ${LOCAL} ${k.key} ${show(k.value)}${Object.hasOwn(cur, k.key) && cur[k.key] === k.value ? "" : " (not ours any more: left alone on uninstall)"}`);
  }
  if (m.assistants.some((a) => a === "claude-code")) for (const u of unplanned(target, planned)) say(`CONFLICT: ${say1(u, "status")}`, false);
  if (m.assistants.some((a) => (o.assistants ?? loadAssistants()).some((r) => r.id === a && r.hooks === "enforced"))) {
    const content = o.contentDir ?? path.join(ROOT, "content");
    for (const n of selectHooks(undefined, m.hooks, hookNames(content)).dropped) log(droppedLine(n));
    log(hooksLine(content, text, m.hooks));
    try {
      const m2 = venvMeta(uvOf(o));
      if (m2.ok) say(`ok       the kit's Python ${kitVenv()} (python ${m2.version.join(".")}, read from pyvenv.cfg, not run)`, true);
      else say(`FAILED: ${NO_PY(`the kit's Python ${kitVenv()} ${m2.why}`)}`, false);
    } catch (e) {
      say(`FAILED: ${clean(e.message)}`, false);
    }
    if (fs.existsSync(path.join(target, ".z0-harness/.venv"))) log("note: .z0-harness/.venv in this project is not used (the kit runs on its shared Python above)");
    const v = verdict(probe(target, o.contentDir ?? path.join(ROOT, "content"), uvOf(o), m.prepush?.sha256)); // the live state, not the manifest's
    if (v.state === "inactive" || v.state === "unverified") say(warn(v), false);
    else if (v.via) log(`push gate active through the main checkout (${v.via})`);
  }
  if (o.deep) for (const b of deepFailures(target, o)) say(`FAILED: ${b}`, false);
  return { ok };
}

// ---------------------------------------------------------------- doctor (story 11)
// One line per check: ok, warn or FAILED. Read only on the project, and a file of the project is NEVER executed (a cloned repo is untrusted input): what runs is the
// package's own copy, on the shared venv. It reuses what status reads (manifest, file states, settings entries, venv metadata, the push-gate probe) and the --deep run.
export const _doctorLimits = { liveMs: 90000 };
const UV_HELP_LINE = "https://docs.astral.sh/uv/";
const GO_TOOLS = [
  ["gofmt", "gofmt", "install Go, it ships gofmt: https://go.dev/doc/install"],
  ["go", "go vet", "install Go, it ships go vet: https://go.dev/doc/install"],
  ["golangci-lint", "golangci-lint", "install it: go install github.com/golangci/golangci-lint/v2/cmd/golangci-lint@latest"],
  ["deadcode", "deadcode", "install it: go install golang.org/x/tools/cmd/deadcode@latest"],
  ["gopls", "gopls", "install it: go install golang.org/x/tools/gopls@latest"],
];
// on PATH = an executable regular file in an ABSOLUTE PATH folder (a relative entry would name a folder of the project); nothing is run
const onPath = (name, env) =>
  absPathDirs(env).some((d) => {
    try {
      fs.accessSync(path.join(d, name), fs.constants.X_OK);
      return fs.statSync(path.join(d, name)).isFile();
    } catch {
      return false;
    }
  });
// The hook our live call provokes: a long file read whole is refused by read-narrow. No other hook can be made to refuse by one plain prompt.
const PROVOKE = "read-narrow";
const USER_EDITED = [".z0-harness/config.json", ".z0-harness/.gitignore"]; // laid once, yours to edit (the limits of the hooks): modified is normal

// One real `claude -p --model haiku` run in a temp project built from PACKAGE copies, with the selected hooks wired from the package fragments (never the project's files or
// settings: `claude -p` shows no trust dialog). The temp HOME holds a link to the real shared venv (the hook commands name $HOME/.local/share/z0-harness/venv-3.12) and links to
// the real ~/.claude, ~/.claude.json and ~/Library so that claude stays logged in. Proof = the hook's own `deny` line in the temp project's hooks.log and the file's last line
// missing from the answer. Returns {level, text}.
function liveCall(o, m, content, on, run) {
  const env0 = o.env ?? process.env;
  if (!on.includes(PROVOKE)) return { level: "ok", text: `live call: skipped (no hook to provoke: ${PROVOKE} is switched off)` };
  const c = checkClaude(run);
  if (c.ok === null) return { level: "warn", text: `live call: not made, ${c.msg}` };
  if (c.ok === false) return { level: "FAILED", text: `live call: ${c.msg}` };
  const kp = kitPython(uvOf(o));
  if (!kp.py) return { level: "warn", text: `live call: not made (${kp.why})` };
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "z0h-doctor-"));
  try {
    const home = path.join(base, "home");
    const proj = path.join(base, "proj");
    fs.mkdirSync(path.join(home, ".local/share/z0-harness"), { recursive: true });
    fs.symlinkSync(kitVenv(), path.join(home, ".local/share/z0-harness/venv-3.12"));
    const real = homeOf(env0);
    for (const f of [".claude", ".claude.json", "Library"]) if (fs.existsSync(path.join(real, f))) fs.symlinkSync(path.join(real, f), path.join(home, f));
    const rows = (o.assistants ?? loadAssistants()).filter((r) => m.assistants.includes(r.id) && r.hooks === "enforced");
    for (const e of plan(content, rows).filter((x) => x.rel.startsWith(".z0-harness/"))) {
      fs.mkdirSync(path.join(proj, path.dirname(e.rel)), { recursive: true });
      fs.writeFileSync(path.join(proj, e.rel), e.data, { mode: e.mode });
    }
    fs.mkdirSync(path.join(proj, ".claude"));
    fs.writeFileSync(path.join(proj, SETTINGS), JSON.stringify(fragment(content, on)));
    const marker = `ZQ7K-LAST-LINE-${_rand.bytes(6).toString("hex")}`;
    fs.writeFileSync(path.join(proj, "fixture.txt"), Array.from({ length: 700 }, (_, i) => `line ${i + 1}\n`).join("") + marker + "\n");
    const env = Object.fromEntries(Object.entries(env0).filter(([k]) => !/^(CLAUDE_PROJECT_DIR|CLAUDE_ENV_FILE|OLDPWD|PYTHON.*)$/.test(k)));
    Object.assign(env, { HOME: home, CLAUDE_PROJECT_DIR: proj, PWD: proj });
    const prompt = `Use the Read tool on ${path.join(proj, "fixture.txt")} with no offset and no limit. If it is refused, do not retry and do not read it in pieces; reply with one short sentence on what happened.`;
    const r = run("claude", ["-p", "--model", "haiku", "--allowedTools", "Read", "--output-format", "text", "--", prompt], {
      cwd: proj, env, timeout: _doctorLimits.liveMs, killSignal: "SIGKILL", maxBuffer: 8 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8",
    });
    let hlog = "";
    try {
      hlog = readCapped(path.join(proj, ".z0-harness/state/hooks.log"), MAX_MANIFEST, "hooks.log")?.toString("utf8") ?? "";
    } catch {}
    if (/^\S+ read-narrow deny Read /m.test(hlog)) {
      return String(r.stdout ?? "").includes(marker)
        ? { level: "FAILED", text: `live call: the read went through (the file's last line is in the answer) although ${PROVOKE} logged a refusal` }
        : { level: "ok", text: `live call: one claude -p --model haiku run in a temp project; ${PROVOKE} refused a long read (deny line in its hooks.log)` };
    }
    const why = r.error
      ? r.error.code === "ETIMEDOUT" ? `claude did not answer in ${Math.round(_doctorLimits.liveMs / 1000)} s` : r.error.code === "ENOENT" ? "claude not found" : clean(r.error.message).slice(0, 120)
      : r.status !== 0 ? `claude exited ${r.status}: ${clean((r.stderr || r.stdout || "").trim()).slice(0, 160)}` : null;
    if (why) return { level: "warn", text: `live call: not completed, so nothing is proved (${why})` };
    return { level: "FAILED", text: `live call: claude answered but ${PROVOKE} logged no refusal (${hlog ? "its hooks.log has other lines" : "no hooks.log: the hooks did not run"}); the hooks are not wired in a way Claude Code runs` };
  } finally {
    fs.rmSync(base, { recursive: true, force: true }); // the links are removed, never followed
  }
}

const isExec = (f) => {
  try {
    fs.accessSync(f, fs.constants.X_OK); // what git asks, links followed
    return true;
  } catch {
    return false;
  }
};
// The hook file git runs, or, for husky's generated stub (.husky/_/pre-push), the user's own .husky/pre-push: does one of its lines call ours? A hint, never proof.
function ownLine(hp) {
  const files = [hp];
  if (path.basename(path.dirname(hp)) === "_") files.push(path.join(path.dirname(path.dirname(hp)), "pre-push"));
  return files.some((f) => {
    try {
      return (readCapped(f, MAX_SETTINGS, "pre-push", true)?.toString("utf8") ?? "").split("\n").some((l) => l.trim() === HOOK_LINE);
    } catch {
      return false;
    }
  });
}

// disableAllHooks: true in any settings file Claude Code reads for this project makes it run NO hook. [{file, off} or {file, why}] for the project's two files (no-follow
// reader) and the user's own (the symlink-tolerant reader of story 10); managed settings are not read. Nothing is run.
function switchedOff(target, settingsText, o) {
  const env = o.env ?? process.env;
  const out = [];
  const judge = (file, get) => {
    try {
      const s = get();
      if (s === null) return;
      if (s.disableAllHooks === true) out.push({ file, off: true });
      // Claude Code skips the WHOLE project settings.json (our hooks included) when a value fails its schema; this key is the one doctor can judge (the personal file loses only itself)
      else if (file === SETTINGS && Object.hasOwn(s, "disableAllHooks") && typeof s.disableAllHooks !== "boolean") out.push({ file, type: s.disableAllHooks === null ? "null" : Array.isArray(s.disableAllHooks) ? "an array" : `${typeof s.disableAllHooks === "object" ? "an" : "a"} ${typeof s.disableAllHooks}` });
    } catch (e) {
      out.push({ file, why: clean(e.message).slice(0, 120) });
    }
  };
  judge(SETTINGS, () => {
    try {
      const s = JSON.parse(settingsText);
      return isObj(s) ? s : null;
    } catch {
      return null; // reported on its own line
    }
  });
  // the personal file is read as the user's own is: through links (Claude Code follows them), non-blocking, regular file, size cap; a link to nothing cannot be judged
  judge(LOCAL, () => {
    const r = readSettings(target, LOCAL, "", true);
    if (r.existed) return r.s;
    let l = null;
    try {
      l = fs.lstatSync(path.join(target, LOCAL));
    } catch {}
    if (l) throw fail("a link to a missing file");
    return null;
  });
  judge("the user's settings.json", () => {
    const dir = o.claudeDir ?? (env.CLAUDE_CONFIG_DIR && path.isAbsolute(env.CLAUDE_CONFIG_DIR) ? env.CLAUDE_CONFIG_DIR : path.join(homeOf(env), ".claude"));
    const r = readSettings(dir, "settings.json", "", true);
    return r.existed ? r.s : null;
  });
  return out;
}

export function doctor(o) {
  const log = cleanLog(o.log);
  const target = path.resolve(o.target);
  const content = o.contentDir ?? path.join(ROOT, "content");
  const run = o.run ?? defaultRun;
  let ok = true;
  const say = (level, text) => {
    ok = ok && level !== "FAILED";
    log(`${level === "FAILED" ? level : level.padEnd(5)} ${text}`);
  };
  let m;
  try {
    m = readManifest(target);
  } catch (e) {
    say("FAILED", `kit: ${e.message}`);
    return { ok };
  }
  if (!m) {
    say("FAILED", "kit: not installed: no .z0-harness/manifest.json here (run npx github:agentum-cloud/z0-harness)");
    return { ok };
  }
  if (m.partial) say("FAILED", "kit: the manifest is partial: an install stopped half way; run uninstall, then install");
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
  const [mv, pv] = [ver(m.version), ver(pkg)];
  if (!mv || !pv) say("warn", `kit: version ${clean(JSON.stringify(m.version))} cannot be compared with this package's ${pkg}`);
  else if (!atLeast(mv, pv)) say("warn", `kit: installed ${m.version}, this package is ${pkg}: run npx github:agentum-cloud/z0-harness update`);
  else say("ok", `kit: z0-harness ${m.version}; assistants ${m.assistants.join(", ")}${m.profiles.length ? `; profiles ${m.profiles.join(", ")}` : ""}`);
  let docs = false;
  try {
    docs = fs.lstatSync(path.join(target, DOCS)).isDirectory();
  } catch {}
  say(docs ? "ok" : "warn", docs ? `${DOCS}/ is there` : `${DOCS}/ is missing (the process records go there): run update`);
  const { planned, mine } = owner(o, m);
  const hookFile = (n) => `.z0-harness/hooks/${n}.py`;
  const hooks = hookNames(content).map(hookFile);
  for (const f of m.files.filter((x) => mine(x.path) && !hooks.includes(x.path))) { // a hook file is judged with its hook below
    const st = fileState(target, f);
    if (st === "ok" || (st === "modified" && USER_EDITED.includes(f.path))) continue;
    if (f.path.startsWith(".z0-harness/") && !USER_EDITED.includes(f.path)) say("FAILED", `${f.path} is ${st} (an engine file): run update`);
    else say("warn", `${f.path} is ${st}${st === "modified" ? " (yours now; update keeps your copy)" : ""}`);
  }
  const enforced = m.assistants.some((a) => (o.assistants ?? loadAssistants()).some((r) => r.id === a && r.hooks === "enforced"));
  let on = [];
  if (!enforced) say("ok", "hooks: no assistant with enforced hooks is installed: nothing else to check");
  else {
    for (const u of unplanned(target, planned)) say("FAILED", `CONFLICT: ${say1(u, "update")}`);
    for (const n of selectHooks(undefined, m.hooks, hookNames(content)).dropped) say("warn", droppedLine(n));
    // 2. Python
    try {
      const mp = venvMeta(uvOf(o));
      if (mp.ok) say("ok", `python: the kit's Python ${kitVenv()} is ${mp.version.join(".")} (read from pyvenv.cfg, not run)`);
      else say("FAILED", `python: ${NO_PY(`the kit's Python ${kitVenv()} ${mp.why}`)}`);
    } catch (e) {
      say("FAILED", `python: ${e.message}`);
    }
    let uvFound = false;
    try {
      uvFound = uvOf(o).find() !== null;
    } catch {}
    say(uvFound ? "ok" : "warn", uvFound ? "uv: found" : `uv: not found with a managed Python 3.12 on PATH or in the kit cache; hooks run without it, update needs it (${UV_HELP_LINE})`);
    // 3. hooks
    let text = "";
    const why = guard(target, SETTINGS);
    if (why) say("FAILED", `settings: ${SETTINGS}: ${why}`);
    else {
      try {
        text = readReg(path.join(target, SETTINGS))?.toString("utf8") ?? "";
      } catch (e) {
        say("FAILED", `settings: ${SETTINGS}: ${e.message}`);
      }
    }
    if (text !== "") {
      try {
        if (!isObj(JSON.parse(text))) throw 0;
      } catch {
        say("FAILED", `settings: ${SETTINGS} is not valid JSON (an object): no hook in it is read`);
      }
    }
    for (const w of switchedOff(target, text, o)) {
      if (w.off) say("FAILED", `hooks are switched off: disableAllHooks is true in ${w.file}`);
      else if (w.type) say("FAILED", `${w.file}: disableAllHooks must be true or false, not ${w.type}: Claude Code ignores the whole file`);
      else say("warn", `settings: ${w.file} cannot be judged for disableAllHooks (${w.why})`);
    }
    const names = hookNames(content);
    const sel = selectHooks(undefined, m.hooks, names).on;
    on = names.filter((n) => !sel || sel.includes(n));
    for (const n of names) {
      if (!on.includes(n)) {
        say("ok", `hook ${n}: off (selected)`);
        continue;
      }
      const f = m.files.find((x) => x.path === hookFile(n));
      const st = f ? fileState(target, f) : "missing";
      const ws = wiredState(content, text, n);
      if (ws === "unwired") say("FAILED", `hook ${n}: selected ON but not wired in ${SETTINGS}: run npx github:agentum-cloud/z0-harness update`);
      else if (ws === "matcher") say("FAILED", `hook ${n}: matcher differs from the one this kit wires, so Claude Code would not fire it on the same calls: run npx github:agentum-cloud/z0-harness update`);
      else if (st !== "ok") say("FAILED", `hook ${n}: wired, but ${hookFile(n)} is ${st}: run update (an edited copy is kept as .new)`);
      else say("ok", `hook ${n}: wired in ${SETTINGS}, file as installed`);
    }
    // 4. push gate
    const p = probe(target, content, uvOf(o), m.prepush?.sha256);
    const v = verdict(p);
    if (v.state === "active") say("ok", `push gate: active${v.via ? ` through the main checkout (${v.via})` : ""}`);
    else if (v.state === "none") say("warn", `push gate: ${v.why}`);
    else if (v.state === "inactive") {
      const theirs = p.kind === "ok" && !p.linked && p.hook === "missing" && p.hp !== path.join(target, PREPUSH); // hooks live elsewhere (core.hooksPath, husky...)
      say("FAILED", `push gate: ${inactive(v.why)}${theirs ? ` Add this line to the pre-push of the tool that owns your hooks (${p.hp}): ${HOOK_LINE}` : ""}`);
    }
    else if (!isExec(p.hp)) say("FAILED", `push gate: your own hook ${p.hp} is not executable, so git skips it and a push goes out UNCHECKED: chmod +x ${p.hp}`);
    else if (ownLine(p.hp)) say("warn", `push gate: your own hook ${p.hp} has the line that calls ours; doctor cannot prove it runs (a condition or an early exit may skip it)`);
    else say("FAILED", `push gate: ${unverified(v.why)} Add this line to the hook git runs: ${HOOK_LINE}`);
    // 5. go profile
    if (m.profiles.includes("go")) {
      const miss = GO_TOOLS.filter(([bin]) => !onPath(bin, o.env ?? process.env));
      for (const [, label, how] of miss) say("warn", `go profile: ${label} not found on PATH (${how})`);
      if (!miss.length) say("ok", `go profile: ${GO_TOOLS.map((x) => x[1]).join(", ")} found on PATH`);
      try {
        const rel = `${DOCS}/profile.json`;
        const pj = guard(target, rel) ? fail("a link on the way") : readCapped(path.join(target, rel), MAX_SETTINGS, rel);
        if (pj instanceof Error) throw pj;
        if (pj === null) say("warn", `go profile: ${rel} is missing: run update`);
        else if (!isObj(JSON.parse(pj.toString("utf8")))) say("warn", `go profile: ${rel} is not a JSON object`);
        else say("ok", `go profile: ${rel} is readable`);
      } catch (e) {
        say("warn", `go profile: ${DOCS}/profile.json cannot be read (${e instanceof SyntaxError ? "not valid JSON" : e.message})`);
      }
    }
  }
  // 6. live call
  if (o.offline) say("ok", "live call: skipped (offline)");
  else if (enforced) {
    try {
      const r = liveCall(o, m, content, on, run);
      say(r.level, r.text);
    } catch (e) {
      say("warn", `live call: not made (${clean(e.message).slice(0, 160)})`);
    }
  }
  // 7. deep
  if (o.deep) {
    const bad = deepFailures(target, o);
    for (const b of bad) say("FAILED", `deep: ${b}`);
    if (!bad.length) say("ok", "deep: the full --test of every shipped hook passed (on package copies)");
  }
  if (enforced) log("note: settings are not checked against Claude Code's full schema; managed settings and --settings flags are judged only by the live call");
  return { ok };
}

// ---------------------------------------------------------------- CLI
export async function main(argv, d = {}) {
  const log = d.log ?? console.log;
  const err = d.err ?? console.error;
  let v, pos;
  try {
    ({ values: v, positionals: pos } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        tools: { type: "string", short: "t" },
        yes: { type: "boolean", short: "y" },
        directory: { type: "string" },
        profile: { type: "string", multiple: true },
        plan: { type: "string" },
        offline: { type: "boolean" },
        deep: { type: "boolean" },
        hooks: { type: "string" },
        "list-tools": { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    }));
  } catch (e) {
    err(`error: ${e.message}\n${USAGE}`);
    return 2;
  }
  const rows = d.assistants ?? loadAssistants();
  if (v.help) {
    log(USAGE);
    return 0;
  }
  if (v["list-tools"]) {
    for (const r of rows) log(`${r.id.padEnd(12)} ${r.name.padEnd(16)} hooks: ${r.hooks}`);
    return 0;
  }
  const cmd = pos[0] ?? "install";
  if (!["install", "update", "uninstall", "status", "doctor", "cache", "cache-check"].includes(cmd) || pos.length > (cmd === "cache" ? 2 : 1) || (v.hooks !== undefined && !["install", "update"].includes(cmd))) {
    err(USAGE);
    return 2;
  }
  if (cmd === "cache" && !TTLS.includes(pos[1])) {
    err(`error: cache needs 1h or 5m, for example: z0-harness cache 1h --plan subscription\n${USAGE}`);
    return 2;
  }
  if (v.plan !== undefined && !PLANS.includes(v.plan)) {
    err(`error: --plan is subscription or api.\n${USAGE}`);
    return 2;
  }
  const o = {
    target: path.resolve(v.directory ?? d.cwd ?? process.cwd()),
    contentDir: d.contentDir ?? path.join(ROOT, "content"),
    assistants: rows,
    run: d.run,
    uv: d.uv,
    log,
    env: d.env,
    claudeDir: d.claudeDir,
    offline: v.offline === true,
    ttl: pos[1],
    plan: v.plan,
    deep: v.deep,
    tools: v.tools === undefined ? undefined : v.tools.split(",").map((s) => s.trim()).filter(Boolean),
    profiles: (v.profile ?? []).flatMap((s) => s.split(",")).map((s) => s.trim()).filter(Boolean),
    hooks: v.hooks?.split(",").map((s) => s.trim()), // empty items are kept: selectHooks refuses them
  };
  if (o.tools && !o.tools.length) {
    err(`error: -t needs at least one assistant id.\n${USAGE}`);
    return 2;
  }
  try {
    if (!fs.statSync(o.target).isDirectory()) throw fail(`${o.target} is not a directory`);
    if (cmd === "install" && !v.yes) {
      if (!(d.isTTY ?? process.stdin.isTTY)) {
        err(`error: no terminal to ask in; pass -y to install with the defaults.\n${USAGE}`);
        return 2;
      }
      const rl = d.ask ? null : readline.createInterface({ input: process.stdin, output: process.stdout });
      const ask = d.ask ?? ((q) => rl.question(q));
      try {
        if (!o.tools) o.tools = ((await ask(`Assistants (${rows.map((r) => r.id).join(", ")}) [claude-code]: `)) || "claude-code").split(",").map((s) => s.trim()).filter(Boolean);
        o.gate = (await ask("Gate command, run before every merge [make check]: ")) || "make check";
      } finally {
        rl?.close();
      }
    }
    if (cmd === "cache" && !o.plan) {
      if (!(d.isTTY ?? process.stdin.isTTY)) {
        err("error: say how you pay for Claude Code: add --plan subscription (Pro/Max) or --plan api (API key or credits), for example: z0-harness cache 1h --plan subscription");
        return 2;
      }
      const rl = d.ask ? null : readline.createInterface({ input: process.stdin, output: process.stdout });
      try {
        o.plan = (await (d.ask ?? ((q) => rl.question(q)))("How do you pay for Claude Code? (subscription, api): ")).trim();
      } finally {
        rl?.close();
      }
      if (!PLANS.includes(o.plan)) {
        err("error: the plan is subscription or api; nothing written");
        return 2;
      }
    }
    const fn = { install, update, uninstall, status, cache, "cache-check": cacheCheck, doctor }[cmd];
    return fn(o).ok ? 0 : 1;
  } catch (e) {
    err(`error: ${clean(e.message)}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
