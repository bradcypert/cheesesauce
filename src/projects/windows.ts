import path from "node:path";
import {
  copyFile,
  cp,
  lstat,
  mkdir,
  readdir,
  writeFile,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import type { Manager } from "./model";
import { stableRust } from "./runtime";

// AppContainer cannot normally read per-user installations. Put only the
// selected distribution in the disposable tree so virtual environments keep
// the same interpreter path across commands. Never change installation ACLs.
export async function stageWindows(
  folder: string,
  manager: Manager,
  signal: AbortSignal,
) {
  if (process.platform !== "win32" || manager === "npm" || manager === "manual")
    return;
  const dirs = (process.env.PATH ?? "")
    .split(";")
    .filter((d) => path.isAbsolute(d));
  const find = (name: string) =>
    dirs.find((d) => existsSync(path.join(d, name)));
  const bin = path.join(folder, ".cs-tools");
  await mkdir(bin);
  const copy = async (source: string, dest: string) =>
    cp(source, dest, {
      recursive: true,
      force: false,
      errorOnExist: true,
      filter: async (file) => {
        signal.throwIfAborted();
        // pnpm forces clone-or-copy for buildable packages even with
        // --package-import-method=copy. Its native clone aborts on denied
        // volume queries. Omit it here so pnpm falls back to ordinary copies.
        if (
          manager === "pnpm" &&
          /^reflink\.win32-.*\.node$/i.test(path.basename(file))
        )
          return false;
        const stat = await lstat(file);
        return (
          !stat.isSymbolicLink() &&
          !/^(?:site-packages|__pycache__|test|tests|doc|docs|\.git|\.npmrc|\.env.*)$/i.test(
            path.basename(file),
          )
        );
      },
    });
  if (manager === "uv" || manager === "pip") {
    const python = dirs.find(
      (d) =>
        existsSync(path.join(d, "python.exe")) &&
        existsSync(path.join(d, "Lib", "venv")),
    );
    if (python) {
      for (const file of await readdir(python))
        if (
          /^(?:python.exe|python\d+.*\.dll|vcruntime.*\.dll|Lib|DLLs)$/i.test(
            file,
          )
        )
          await copy(path.join(python, file), path.join(bin, file));
    }
    if (manager === "pip") {
      // Run the interpreter's own bundled pip wheel in the new venv. Python
      // 3.12+ makes mode 0700 directories user-only on Windows, excluding
      // the AppContainer even inside its own scratch directory. Inherit the
      // scratch ACL only for temp directories created by this pip process.
      await writeFile(
        path.join(bin, "pip-runner.py"),
        `
import ensurepip, os, runpy, sys, tempfile
from pathlib import Path

wheel, = (Path(ensurepip.__file__).parent / "_bundled").glob("pip-*.whl")
sys.path.insert(0, str(wheel))
scratch = os.path.normcase(os.path.abspath(os.environ["TMPDIR"]))
tempfile.tempdir = scratch
mkdir = os.mkdir
def make_dir(name, mode=0o777, *, dir_fd=None):
    if mode == 0o700 and dir_fd is None and os.path.normcase(os.path.dirname(os.path.abspath(name))) == scratch:
        return mkdir(name)
    return mkdir(name, mode, dir_fd=dir_fd)
os.mkdir = make_dir
runpy.run_module("pip", run_name="__main__", alter_sys=True)
`,
      );
    }
    const uv = find("uv.exe");
    if (manager === "uv" && uv)
      await copyFile(path.join(uv, "uv.exe"), path.join(bin, "uv.exe"));
  } else if (manager === "go") {
    const go = find("go.exe");
    if (go && path.basename(go).toLowerCase() === "bin") {
      const root = path.dirname(go);
      await mkdir(path.join(bin, "bin"));
      await copyFile(path.join(go, "go.exe"), path.join(bin, "bin/go.exe"));
      for (const file of [
        "src",
        "pkg/tool",
        "pkg/include",
        "lib",
        "VERSION",
        "go.env",
      ])
        if (existsSync(path.join(root, file)))
          await copy(path.join(root, file), path.join(bin, file));
    }
  } else if (manager === "cargo") {
    const root = await stableRust();
    if (root)
      for (const file of ["bin", "lib"])
        await copy(path.join(root, file), path.join(bin, file));
  } else if (manager === "pnpm") {
    const entry = dirs
      .map((d) => path.join(d, "node_modules", "pnpm"))
      .find((d) => existsSync(path.join(d, "bin", "pnpm.cjs")));
    if (entry) {
      await copy(entry, path.join(bin, "pnpm"));
      // Node's JS realpath walks the drive root, which the AppContainer
      // cannot list. Even the native API may need volume metadata. For local
      // files only, verify each path segment from a known canonical root.
      // Leave links and paths outside these disposable trees to the OS.
      await writeFile(
        path.join(bin, "canonical.cjs"),
        `
const fs = require("node:fs");
const path = require("node:path");
const roots = [process.cwd(), process.env.TMPDIR];
const native = fs.realpathSync.native;
function resolve(file, options) {
  try { return native(file, options); }
  catch (e) {
    if (typeof file !== "string" || !["EPERM","EACCES"].includes(e.code)) throw e;
    const full = path.resolve(file);
    for (const root of roots) {
      const rel = path.relative(root, full);
      if (path.isAbsolute(rel) || rel.split(path.sep).includes("..")) continue;
      let current = root;
      for (const part of rel.split(path.sep)) {
        current = path.join(current, part);
        if (fs.lstatSync(current).isSymbolicLink()) throw e;
      }
      return options === "buffer" || options?.encoding === "buffer" ? Buffer.from(full) : full;
    }
    throw e;
  }
}
fs.realpathSync = Object.assign(resolve, {native: resolve});
fs.promises.realpath = async (file, options) => resolve(file, options);
function realpath(file, options, callback) {
  if (typeof options === "function") { callback = options; options = undefined; }
  fs.promises.realpath(file, options).then(value => callback(null, value), callback);
}
fs.realpath = Object.assign(realpath, {native:realpath});
`,
      );
      await writeFile(
        path.join(bin, "pnpm.cmd"),
        '@node --require "%~dp0canonical.cjs" "%~dp0pnpm\\bin\\pnpm.cjs" %*\r\n',
      );
    } else {
      const pnpm = find("pnpm.exe");
      if (pnpm)
        await copyFile(path.join(pnpm, "pnpm.exe"), path.join(bin, "pnpm.exe"));
    }
  }
}
