import { createHash } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { git } from "./git";
import type { Task, Recipe } from "./types";
import type { CheckRunner } from "./checks";

export class CacheMiss extends Error {}
export interface Toolchain {
  detect(t: Task): Promise<Recipe | undefined>;
  verify(t: Task, runner: CheckRunner, signal: AbortSignal): Promise<void>;
  restore(
    t: Task,
    runner: CheckRunner,
    download: boolean,
    signal: AbortSignal,
    log: (s: string) => void,
  ): Promise<void>;
}
const command =
  "npm ci --offline --ignore-scripts --no-audit --no-fund --no-update-notifier --cache .cache";
const maxPackage = 128 * 1024 * 1024;
type Tarball = { url: string; hash: string };
function supported(list: string[] | undefined, current: string) {
  if (!list) return true;
  return (
    !list.includes("!" + current) &&
    (list.every((x) => x.startsWith("!")) || list.includes(current))
  );
}
export function lockedPackages(lock: string) {
  const data = JSON.parse(lock);
  if (![2, 3].includes(data.lockfileVersion) || !data.packages?.[""])
    throw Error("Use a committed npm lockfile (version 2 or 3).");
  const packages = new Map<string, Tarball>();
  for (const [key, item] of Object.entries(data.packages) as [
    string,
    {
      resolved?: string;
      link?: boolean;
      integrity?: string;
      cpu?: string[];
      os?: string[];
    },
  ][]) {
    if (!key) continue;
    const url = item.resolved,
      integrity = item.integrity;
    if (
      item.link ||
      key.length > 1024 ||
      !key.match(
        /^node_modules\/(?:@[\w.-]+\/)?[\w.-]+(?:\/node_modules\/(?:@[\w.-]+\/)?[\w.-]+)*$/,
      ) ||
      key.split("/").some((p) => p === "." || p === "..") ||
      !url ||
      !/^https:\/\/registry\.npmjs\.org\/(?:@[\w.-]+\/)?[a-zA-Z0-9_-][\w.-]*\/-\/[\w.-]+\.tgz$/.test(
        url,
      ) ||
      new URL(url).href !== url ||
      !integrity ||
      !/^sha512-[\w+/]{86}==$/.test(integrity)
    )
      throw Error(
        "Setup supports only public npm registry tarballs pinned with SHA-512. Check " +
          key.slice(0, 160) +
          ".",
      );
    if (
      !supported(item.cpu, process.arch) ||
      !supported(item.os, process.platform)
    )
      continue;
    const hash = Buffer.from(integrity.slice(7), "base64").toString("hex");
    packages.set(hash, { url, hash });
  }
  if (packages.size > 3000)
    throw Error("This lockfile exceeds the setup limit.");
  return [...packages.values()];
}
async function fetchPackage(url: string, signal: AbortSignal) {
  const response = await fetch(url, {
    redirect: "error",
    credentials: "omit",
    signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]),
  });
  if (!response.ok || !response.body)
    throw Error("Registry download failed (" + response.status + ").");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const part of response.body) {
    size += part.length;
    if (size > maxPackage) throw Error("Package exceeds 128 MB.");
    chunks.push(part);
  }
  return Buffer.concat(chunks);
}
export function contentPath(hash: string) {
  return path.join(
    "_cacache",
    "content-v2",
    "sha512",
    hash.slice(0, 2),
    hash.slice(2, 4),
    hash.slice(4),
  );
}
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
  constructor(
    private cache = process.env.npm_config_cache ||
      (process.platform === "win32"
        ? path.join(process.env.LOCALAPPDATA ?? homedir(), "npm-cache")
        : path.join(homedir(), ".npm")),
    private download = fetchPackage,
    private verified?: string,
  ) {}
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
    download: boolean,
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
      let downloaded = 0,
        bytes = 0;
      for (const { hash, url } of entries) {
        signal.throwIfAborted();
        const rel = contentPath(hash),
          saved = this.verified && path.join(this.verified, rel),
          source =
            saved && (await exists(saved)) ? saved : path.join(this.cache, rel),
          dest = path.join(stage, ".cache", rel);
        let data: Buffer | undefined;
        try {
          const stat = await lstat(source);
          if (stat.isFile() && stat.size <= maxPackage)
            data = await readFile(source, { signal });
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
        }
        const fetched = !data;
        if (!data) {
          if (!download)
            throw new CacheMiss(
              "Missing from the npm cache: " +
                url.split("/").at(-1) +
                ". Populate the cache or approve a registry download.",
            );
          log("Fetching " + url.split("/").at(-1) + "\n");
          data = await this.download(url, signal);
          downloaded++;
        }
        bytes += data.length;
        if (bytes > 1024 ** 3)
          throw Error("Setup exceeds the 1 GB package limit.");
        if (createHash("sha512").update(data).digest("hex") !== hash)
          throw Error("Package integrity mismatch. Refresh the npm cache.");
        if (fetched && saved) {
          await mkdir(path.dirname(saved), { recursive: true, mode: 0o700 });
          const temp = await mkdtemp(
            path.join(path.dirname(saved), ".package-"),
          );
          try {
            const file = path.join(temp, "data");
            await writeFile(file, data, { mode: 0o600, signal });
            await rename(file, saved);
          } finally {
            await rm(temp, { recursive: true, force: true, maxRetries: 3 });
          }
        }
        await mkdir(path.dirname(dest), { recursive: true });
        await writeFile(dest, data, { flag: "wx" });
      }
      log(
        "Verified " +
          entries.length +
          " packages · " +
          downloaded +
          " downloaded\n",
      );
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
