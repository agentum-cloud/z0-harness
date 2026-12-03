// The kit's own Python: `uv` (found, cached or fetched once) makes a uv-managed Python 3.12 and a virtual env of it. The user's Python is never read, never run.
import { spawnSync as rawSpawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Pinned release, from https://github.com/astral-sh/uv/releases/tag/0.13.12 (published 2026-12-01; archive hashes copied from its `.sha256` files and re-computed
// on 2026-12-02 from the downloaded archives; `bin` is the sha256 of the extracted `uv` file, so a cached copy can be checked without running it).
export const UV_VERSION = "0.13.12";
export const UV_ASSETS = {
  "darwin-arm64": { triple: "aarch64-apple-darwin", archive: "d905e1a64548255c3ed1235fc933e5f7d0d5b7351d2b458c715d47577fe1412c", bin: "fb57fbc82951dbe55d3d2733ec4632fc3ce7988a546cc82b998841d56fb6c2ce" },
  "darwin-x64": { triple: "x86_64-apple-darwin", archive: "ed4e96c5b2c69dc1d3f0866ad5e3b659eeb6bd3e0f2dcf60b7c7d8fa39e77e72", bin: "bba1831de4be067c5ff526e2273f1a754f789960291759d081eddd215e5a0e73" },
  "linux-x64": { triple: "x86_64-unknown-linux-gnu", archive: "0bc2e0afabc7791518b20545e54bc5dec8c401b4063ce4b5060133a73210f8ee", bin: "c08c4ed6732dbf98df97084193c0bf37e377ffac7ea84be32e6ffd00e04c4b33" },
  "linux-arm64": { triple: "aarch64-unknown-linux-gnu", archive: "33566e9a9736a658745e843cae59e9d749c46b370ec1a96394a1bbae4cfc64bc", bin: "cb19f3e2195c0208d90e51283c1eb325bf7e0559f03957fa048b8ad795b82186" },
};
// `--managed-python` (what keeps the user's Python out) arrived in uv 0.6.8, and uv 0.8.0 made it strict (a Python that is not managed is ignored when it is given):
// https://raw.githubusercontent.com/astral-sh/uv/main/changelogs/0.6.x.md and .../0.8.x.md (the 0.8.0 entries on `--managed-python` / `--no-managed-python`),
// read 2026-12-02. A uv older than 0.8.0 on PATH is IGNORED (the cache or the pinned download is used instead, never a refusal).
export const UV_MIN = [0, 8, 0];
export const UV_HELP = "install uv yourself: https://docs.astral.sh/uv/";
export const FETCH_MS = 120000;
export const UV_MS = 180000;
const BASE = "https://github.com/astral-sh/uv/releases/download/";
// The ONE rule for PATH (a cloned project is untrusted: a relative or empty entry names a folder of the project, so a `uv`, `claude` or `git` file there would run):
// only ABSOLUTE entries count. Every child of the installer is started through `spawnSync` below, which hands it a PATH of absolute entries only.
export const absPathDirs = (env) => String(env.PATH ?? "").split(path.delimiter).filter((d) => d && path.isAbsolute(d));
export const safeEnv = (env) => (env.PATH === undefined ? env : { ...env, PATH: absPathDirs(env).join(path.delimiter) || "/dev/null/z0-harness-none" });
export const spawnSync = (cmd, args, opts = {}) => rawSpawn(cmd, args, { ...opts, env: safeEnv(opts.env ?? process.env) });
const sha = (b) => createHash("sha256").update(b).digest("hex");
const clean = (s) => String(s).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u2069\u061c\ufeff]/g, "?");

export const uvVersionOf = (text) => {
  const m = /^uv (\d+)\.(\d+)\.(\d+)/.exec(text ?? "");
  return m ? [+m[1], +m[2], +m[3]] : null;
};
const atLeast = (v, min) => {
  for (let i = 0; i < 3; i++) if (v[i] !== min[i]) return v[i] > min[i];
  return true;
};

// bytes of `url` (a child node process, so the caller stays synchronous); throws with the reason. Only the pinned release's URL is ever asked.
export function defaultFetch(url, ms = FETCH_MS) {
  if (!url.startsWith(BASE)) throw new Error(`refusing to fetch ${clean(url)}`);
  const code = 'const r = await fetch(process.argv[1], { signal: AbortSignal.timeout(Number(process.argv[2])) }); if (!r.ok) { console.error("HTTP " + r.status); process.exit(3); } process.stdout.write(Buffer.from(await r.arrayBuffer()));';
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", code, url, String(ms - 5000)], { timeout: ms, killSignal: "SIGKILL", maxBuffer: 256 << 20 });
  if (r.error) throw new Error(r.error.code === "ETIMEDOUT" ? `no answer in ${ms / 1000} s` : r.error.message);
  if (r.status !== 0) throw new Error(clean(String(r.stderr ?? "")).trim().slice(0, 200) || `exit ${r.status}`);
  return r.stdout;
}

const defaultRun = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 22, killSignal: "SIGKILL", ...opts });

// d: { run, fetch, env, home, platform, arch } (all optional: the seams of the tests).
// The returned object: bin(log) the uv to run, python(log) the uv-managed 3.12 (installed when absent), venv(dest, log) a venv at dest. Each throws an Error whose message
// says why and the manual route; none writes in the user's project. Results are remembered per object.
export function createUv(d = {}) {
  const run = d.run ?? defaultRun;
  const fetchBytes = d.fetch ?? defaultFetch;
  const env = d.env ?? process.env;
  const home = d.home ?? os.homedir();
  const xdg = env.XDG_CACHE_HOME && path.isAbsolute(env.XDG_CACHE_HOME) ? env.XDG_CACHE_HOME : path.join(home, ".cache");
  const cacheRoot = path.join(xdg, "z0-harness", "uv");
  const key = `${d.platform ?? process.platform}-${d.arch ?? process.arch}`;
  const asset = UV_ASSETS[key];
  // what a uv child sees: no Python or venv variable of the caller can steer it (the flags and --no-config do the rest)
  const childEnv = () => Object.fromEntries(Object.entries(env).filter(([k]) => !/^(PYTHON|UV_PYTHON$|UV_PYTHON_PREFERENCE$|UV_NO_MANAGED_PYTHON$|VIRTUAL_ENV$|UV_PROJECT_ENVIRONMENT$)/.test(k)));
  const inTemp = (fn) => {
    const t = fs.mkdtempSync(path.join(os.tmpdir(), "z0-uv-"));
    try {
      return fn(t);
    } finally {
      fs.rmSync(t, { recursive: true, force: true });
    }
  };
  const uv = (bin, args, cwd, ms) => run(bin, args, { cwd, env: childEnv(), timeout: ms });
  const stop = (why) => new Error(`${why}; ${UV_HELP}`);

  const onPath = () => {
    const r = run("uv", ["--version"], { timeout: 10000, env });
    const v = r.error || r.status !== 0 ? null : uvVersionOf(String(r.stdout ?? "").trim());
    return v && atLeast(v, UV_MIN) ? "uv" : null;
  };
  const cached = () => {
    if (!asset) return null;
    const f = path.join(cacheRoot, UV_VERSION, "uv");
    try {
      const st = fs.lstatSync(f);
      return st.isFile() && sha(fs.readFileSync(f)) === asset.bin ? f : null; // a partial or foreign file there is not used
    } catch {
      return null;
    }
  };
  const download = (log) => {
    if (!asset) throw stop(`no uv is pinned for ${clean(key)} (macOS arm64 or x64, Linux x64 or arm64 only)`);
    const dest = path.join(cacheRoot, UV_VERSION);
    log(`getting uv ${UV_VERSION} into ${dest} (about 20 MB, first time only)`);
    let tmp = null;
    try {
      fs.mkdirSync(cacheRoot, { recursive: true });
      const bytes = fetchBytes(`${BASE}${UV_VERSION}/uv-${asset.triple}.tar.gz`);
      if (!Buffer.isBuffer(bytes) || sha(bytes) !== asset.archive) throw new Error("the download does not match the pinned sha256: refused, nothing used");
      tmp = fs.mkdtempSync(path.join(cacheRoot, ".tmp-")); // inside the cache folder, so the final rename never crosses a disk
      fs.writeFileSync(path.join(tmp, "a.tar.gz"), bytes);
      fs.mkdirSync(path.join(tmp, "x"));
      const t = run("tar", ["-xzf", path.join(tmp, "a.tar.gz"), "-C", path.join(tmp, "x")], { timeout: 60000, env });
      if (t.error || t.status !== 0) throw new Error(`tar could not unpack the archive (${clean(t.error?.message ?? t.stderr ?? "").trim().slice(0, 120)})`);
      const bin = path.join(tmp, "x", `uv-${asset.triple}`, "uv");
      const st = fs.lstatSync(bin);
      if (!st.isFile() || sha(fs.readFileSync(bin)) !== asset.bin) throw new Error("the unpacked uv does not match the pinned sha256: refused");
      fs.chmodSync(bin, 0o755);
      const v = run(bin, ["--version"], { timeout: 10000, encoding: "utf8" });
      if (v.error || v.status !== 0 || !String(v.stdout).startsWith(`uv ${UV_VERSION}`)) throw new Error("the downloaded uv does not answer `--version`");
      fs.mkdirSync(dest, { recursive: true });
      fs.renameSync(bin, path.join(dest, "uv"));
    } catch (e) {
      throw stop(`could not get uv ${UV_VERSION} (${clean(e.message)}); nothing written in the project`);
    } finally {
      if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
    }
    return path.join(dest, "uv");
  };

  let binPath = null;
  let pyPath = null;
  const self = {
    bin(log = () => {}) {
      return (binPath ??= onPath() ?? cached() ?? download(log));
    },
    // What status needs: the managed 3.12 if uv is already here (PATH or cache) and has it; never downloads anything, null when it cannot tell.
    find() {
      const bin = binPath ?? onPath() ?? cached();
      if (!bin) return null;
      return inTemp((t) => {
        const r = uv(bin, ["--no-config", "python", "find", "--managed-python", "3.12"], t, 30000);
        const out = r.error || r.status !== 0 ? "" : String(r.stdout).trim();
        return path.isAbsolute(out) && fs.existsSync(out) ? out : null;
      });
    },
    python(log = () => {}) {
      if (pyPath) return pyPath;
      const bin = self.bin(log);
      const find = () =>
        inTemp((t) => {
          const r = uv(bin, ["--no-config", "python", "find", "--managed-python", "3.12"], t, 30000);
          const out = r.error || r.status !== 0 ? "" : String(r.stdout).trim();
          return path.isAbsolute(out) && fs.existsSync(out) ? out : null;
        });
      let p = find();
      if (!p) {
        log("preparing Python 3.12 with uv (first time downloads about 30 MB)");
        const r = inTemp((t) => uv(bin, ["--no-config", "python", "install", "--managed-python", "3.12"], t, UV_MS));
        if (r.error || r.status !== 0) throw stop(`uv could not install Python 3.12 (${clean(r.error?.message ?? r.stderr ?? "").trim().slice(0, 200)}); nothing written in the project`);
        p = find();
        if (!p) throw stop("uv installed Python 3.12 but cannot find it; nothing written in the project");
      }
      return (pyPath = p);
    },
    // dest must not exist: it is made new (the installer builds in a sibling folder and renames it into place)
    venv(dest, log = () => {}) {
      const bin = self.bin(log);
      self.python(log);
      const r = inTemp((t) => uv(bin, ["venv", "--no-config", "--managed-python", "--python", "3.12", dest], t, UV_MS));
      if (r.error || r.status !== 0) throw stop(`uv could not make the virtual env (${clean(r.error?.message ?? r.stderr ?? "").trim().slice(0, 200)}); nothing is kept`);
    },
  };
  return self;
}

// `key = value` lines of a pyvenv.cfg, as an object (the file comes from the project: only the keys read below are looked at, nothing is run).
export function parsePyvenv(text) {
  const o = {};
  for (const l of String(text).split("\n")) {
    const m = /^([A-Za-z_-]+)\s*=\s*(.*)$/.exec(l.trim());
    if (m && !Object.hasOwn(o, m[1])) o[m[1]] = m[2];
  }
  return o;
}
// The Python version a pyvenv.cfg claims ([3,12,13]; [3,12,0] for `3.12`) or null; the venv is ours only if it was made by uv (a `uv` key) and names a 3.x version.
export function pyvenvVersion(text) {
  const o = parsePyvenv(text);
  if (!Object.hasOwn(o, "uv")) return null;
  // uv 0.13 writes `3.12` (no patch): X.Y or X.Y.Z, patch 0 when absent; `3.12.`, `3.12.x`, `3.` are not versions
  const m = /^(\d+)\.(\d+)(?:\.(\d+)|(?!\.))(?!\d)/.exec(o.version_info ?? o.version ?? "");
  return m ? [+m[1], +m[2], +(m[3] ?? 0)] : null;
}
