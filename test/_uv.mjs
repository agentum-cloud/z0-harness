// The uv of the tests: a FAKE that makes venvs of the uv-managed Python 3.12 without any network (so the unit tests stay fast and offline), installed as the
// default of the installer for every call that passes none; and the real thing for the end-to-end tests (`realUv`). The managed 3.12 must already be on this
// machine (`uv python install 3.12` once). Imported first by every test file; the child processes of the tests import it too.
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createUv } from "../bin/uv.mjs";
import { _seam } from "../bin/z0-harness.mjs";

const out = (args) => {
  const r = spawnSync("uv", args, { encoding: "utf8", cwd: path.dirname(new URL(import.meta.url).pathname) });
  if (r.status !== 0) throw new Error(`the tests need uv with a managed Python 3.12 (uv ${args.join(" ")}: ${r.stderr || r.error})`);
  return r.stdout.trim();
};
export const PY312 = out(["--no-config", "python", "find", "--managed-python", "3.12"]);
export const PYVERSION = /Python (\d+\.\d+\.\d+)/.exec(spawnSync(PY312, ["--version"], { encoding: "utf8" }).stdout)[1];
// children and fake-HOME tests still find the managed Python through uv itself
process.env.UV_PYTHON_INSTALL_DIR ??= out(["--no-config", "python", "dir"]);

export const fakeUv = {
  calls: [],
  versionInfo: undefined, // what pyvenv.cfg says: the full version, or `3.12` the way uv 0.13 writes it

  bin: () => "uv",
  python() {
    return PY312;
  },
  find() {
    return PY312;
  },
  venv(dest) {
    fakeUv.calls.push(dest);
    assert.ok(!fs.existsSync(dest), "the installer builds in a new sibling folder");
    fs.mkdirSync(path.join(dest, "bin"), { recursive: true });
    fs.symlinkSync(PY312, path.join(dest, "bin/python"));
    fs.writeFileSync(path.join(dest, "pyvenv.cfg"), `home = ${path.dirname(PY312)}\nimplementation = CPython\nuv = 0.0.0-test\nversion_info = ${fakeUv.versionInfo ?? PYVERSION}\ninclude-system-site-packages = false\n`);
  },
};
// a uv that fails the way offline does
export const brokenUv = (why = "offline") => ({ bin: () => "uv", find: () => null, python: () => { throw new Error(`could not get uv (${why}); install uv yourself: https://docs.astral.sh/uv/`); }, venv() { throw new Error(why); } });
export const realUv = (d) => createUv(d);
_seam.uv = fakeUv;
// every test runs with its OWN HOME: the shared venv of the kit ($HOME/.local/share/z0-harness/venv-3.12) is made in a temp folder, the real one is never touched
const own = process.env.Z0_TEST_HOME === undefined; // a child process of a test shares the HOME of the test process that started it
export const HOME = process.env.Z0_TEST_HOME ?? fs.mkdtempSync(path.join(os.tmpdir(), "z0-home-"));
process.env.HOME = HOME;
process.env.Z0_TEST_HOME = HOME;
if (own) process.on("exit", () => fs.rmSync(HOME, { recursive: true, force: true }));
export const KITVENV = path.join(HOME, ".local/share/z0-harness/venv-3.12");
// the kit's shared venv in this test's HOME, made by the fake uv when it is not there yet (what a previous install would have left)
export const ensureKit = () => {
  if (!fs.existsSync(KITVENV)) {
    fs.mkdirSync(path.dirname(KITVENV), { recursive: true });
    fakeUv.venv(KITVENV);
  }
};
