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
      // cannot list. Use the native implementation in the pnpm process only.
      await writeFile(
        path.join(bin, "canonical.cjs"),
        `
const fs = require("node:fs");
for (const key of ["realpath", "realpathSync"]) {
  const native = fs[key].native;
  fs[key] = Object.assign((...args) => native(...args), {native});
}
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
