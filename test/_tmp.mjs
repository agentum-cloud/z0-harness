// The temp dirs of the tests: one root per test process, removed when the process exits (and after the tests of the file), however the dirs
// were left: read-only folders are made writable again first; a FIFO or a symlink is unlinked, never opened or followed.
import { after } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "z0-test-"));

const unlock = (p) => {
  try {
    if (!fs.lstatSync(p).isDirectory()) return; // a symlink is a leaf here, a file or FIFO needs no mode to be unlinked
    fs.chmodSync(p, 0o700);
    for (const n of fs.readdirSync(p)) unlock(path.join(p, n));
  } catch {}
};

export function cleanup() {
  try {
    fs.rmSync(root, { recursive: true, force: true });
  } catch {
    unlock(root);
    try {
      fs.rmSync(root, { recursive: true, force: true });
    } catch {}
  }
}

process.on("exit", cleanup);
after(cleanup);

export const tmp = (prefix = "z0h-") => fs.mkdtempSync(path.join(root, prefix));
