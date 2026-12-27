import { Dependencies } from "../dependencies/service";
import { CacheMiss, contentPath } from "../dependencies/store";
import { lockedPackages } from "../dependencies/npm";
export { CacheMiss, contentPath, lockedPackages };
import path from "node:path";
import { lstat, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { git } from "./git";
import type { Task, Recipe } from "./types";
import type { CheckRunner } from "./checks";

export interface Toolchain {
  readonly dependencies?: Dependencies;
  detect(t: Task): Promise<Recipe | undefined>;
  verify(t: Task, runner: CheckRunner, signal: AbortSignal): Promise<void>;
  restore(
    t: Task,
    runner: CheckRunner,
    signal: AbortSignal,
    log: (s: string) => void,
  ): Promise<void>;
}
const command =
  "npm ci --offline --ignore-scripts --no-audit --no-fund --no-update-notifier --cache .cache";
async function metadata(t: Pick<Task, "root">, tree: string) {
  const refs = await git(t.root, [
    "ls-tree",
    tree,
    "--",
    "package.json",
    "package-lock.json",
    "npm-shrinkwrap.json",
  ]);
  const file = (name: string) =>
    refs
      .split("\n")
      .find((row) => row.endsWith("\t" + name) && row.startsWith("100"))
      ?.split(" ")[2]
      .split("\t")[0];
  const manifest = file("package.json"),
    lock = file("package-lock.json");
  if (!manifest || !lock) return;
  if (file("npm-shrinkwrap.json"))
    throw Error("npm shrinkwrap is not supported.");
  return { manifest, lock };
}
async function contents(t: Pick<Task, "root">, id: string) {
  if (Number(await git(t.root, ["cat-file", "-s", id])) > 4 * 1024 * 1024)
    throw Error("Dependency metadata exceeds 4 MB.");
  return git(t.root, ["cat-file", "blob", id]);
}
async function exists(p: string) {
  try {
    await lstat(p);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw e;
  }
}
export class NpmToolchain implements Toolchain {
  constructor(readonly dependencies = new Dependencies()) {}
  async detect(t: {
    root: string;
    base: { sha: string };
    feature?: { start?: string };
  }): Promise<Recipe | undefined> {
    const ids = await metadata(t, t.feature?.start ?? t.base.sha);
    if (!ids) return;
    const packages = lockedPackages(await contents(t, ids.lock));
    return { tool: "npm", ...ids, packages: packages.length, command };
  }
  private async runtime(
    folder: string,
    runner: CheckRunner,
    signal: AbortSignal,
    log?: (s: string) => void,
  ) {
    let output = "";
    const result = await runner.run(
      folder,
      "node --version && npm --version",
      signal,
      (s) => {
        output = (output + s).slice(-2000);
        log?.(s);
      },
    );
    const versions = output
      .split(/\r?\n/)
      .filter((line) => /^v?\d+\.\d+\.\d+/.test(line.trim()));
    if (result.status !== "passed" || versions.length !== 2)
      throw Error("Setup needs Node.js and npm on the desktop PATH.");
    return versions.join(" · ");
  }
  async verify(t: Task, runner: CheckRunner, signal: AbortSignal) {
    if (!t.installed) return;
    const actual = await metadata(t, t.run!.tree!);
    if (
      actual?.lock !== t.installed.lock ||
      actual.manifest !== t.installed.manifest
    )
      throw Error(
        "Dependency metadata changed after setup. Review a new plan.",
      );
    const stage = await mkdtemp(path.join(path.dirname(t.folder), ".runtime-"));
    try {
      if ((await this.runtime(stage, runner, signal)) !== t.installed.runtime)
        throw Error(
          "Node or npm changed since setup. Restore the previous runtime before continuing.",
        );
      if (
        t.installed.modules &&
        !(
          await lstat(path.join(t.folder, "node_modules")).catch(
            () => undefined,
          )
        )?.isDirectory()
      )
        throw Error(
          "The restored dependencies are missing or were replaced by a link.",
        );
    } finally {
      await rm(stage, { recursive: true, force: true, maxRetries: 3 });
    }
  }
  async restore(
    t: Pick<Task, "root" | "folder" | "recipe" | "installed"> & {
      run?: { tree?: string };
    },
    runner: CheckRunner,
    signal: AbortSignal,
    log: (s: string) => void,
  ) {
    const recipe = t.recipe;
    if (!recipe || recipe.tool !== "npm" || recipe.command !== command)
      throw Error("Review a supported dependency recipe first.");
    const actual = await metadata(t, t.run!.tree!);
    if (actual?.lock !== recipe.lock || actual.manifest !== recipe.manifest)
      throw Error("Dependency metadata changed. Review a new plan.");
    const modules = path.join(t.folder, "node_modules");
    if (await exists(modules))
      throw Error(
        "Existing node_modules preserved. Inspect the worktree before retrying.",
      );
    const stage = await mkdtemp(path.join(path.dirname(t.folder), ".npm-"));
    try {
      const runtime = await this.runtime(stage, runner, signal, log);
      log("Node and npm · " + runtime + "\n");
      const [lock, pkg] = await Promise.all([
        contents(t, recipe.lock),
        contents(t, recipe.manifest),
      ]);
      const entries = lockedPackages(lock);
      await writeFile(path.join(stage, "package-lock.json"), lock);
      await writeFile(path.join(stage, "package.json"), pkg);
      let bytes = 0;
      for (const { hash, url } of entries) {
        signal.throwIfAborted();
        const rel = contentPath(hash),
          dest = path.join(stage, ".cache", rel);
        const data = await this.dependencies.store.cached(hash, signal);
        if (!data)
          throw new CacheMiss(
            "Missing from the npm cache: " +
              url.split("/").at(-1) +
              ". Review dependencies to see the full batch.",
          );
        if ((bytes += data.length) > 1024 ** 3)
          throw Error("Setup exceeds the 1 GB package limit.");
        await mkdir(path.dirname(dest), { recursive: true });
        await writeFile(dest, data, { flag: "wx" });
      }
      log("Verified " + entries.length + " packages offline\n");
      const result = await runner.run(stage, command, signal, log);
      signal.throwIfAborted();
      if (result.status !== "passed")
        throw Error(
          "npm ci failed. Check the lockfile, local Node and npm installation, and setup log.",
        );
      if (await exists(modules))
        throw Error("Worktree dependencies changed during setup.");
      const staged = path.join(stage, "node_modules");
      const hasModules = await exists(staged);
      if (hasModules) {
        if (!(await lstat(staged)).isDirectory())
          throw Error("Unexpected dependency directory.");
        await rename(staged, modules);
      }
      t.installed = { ...actual, runtime, modules: hasModules };
    } finally {
      await rm(stage, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}
