import { createHash } from "node:crypto";
import {
  lstat,
  readFile,
  readdir,
  mkdir,
  mkdtemp,
  writeFile,
  rename,
  rm,
} from "node:fs/promises";
import path from "node:path";
import { homedir } from "node:os";
import { artifactKey, compatible, wheelUrl, type Artifact } from "./packages";
import { moduleHash } from "./archives";

const maxPackage = 128 * 1024 * 1024;
async function fetchPackage(url: string, signal: AbortSignal) {
  const dest = new URL(url);
  if (
    dest.protocol !== "https:" ||
    dest.href !== url ||
    dest.username ||
    dest.password ||
    dest.port ||
    dest.search ||
    dest.hash ||
    ![
      "registry.npmjs.org",
      "pypi.org",
      "files.pythonhosted.org",
      "static.crates.io",
      "proxy.golang.org",
    ].includes(dest.hostname)
  )
    throw Error("Unexpected registry destination.");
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
    if (dest.hostname === "pypi.org" && size > 4 * 1024 ** 2)
      throw Error("Wheel metadata exceeds 4 MB.");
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

export class CacheMiss extends Error {}
function missing(e: NodeJS.ErrnoException) {
  if (e.code !== "ENOENT") throw e;
}
export type Verified = { data: Buffer; filename?: string };
type Flight = {
  controller: AbortController;
  count: number;
  done: Promise<number>;
};
async function verify(item: Artifact, data: Buffer) {
  if (data.length > 128 * 1024 ** 2) throw Error("Package exceeds 128 MB.");
  const hash =
    item.kind === "module" || item.kind === "go.mod"
      ? await moduleHash(item, data)
      : createHash(item.kind === "tarball" ? "sha512" : "sha256")
          .update(data)
          .digest("hex");
  if (!item.hashes.includes(hash))
    throw new CacheMiss("Package integrity mismatch for " + item.name + ".");
  return hash;
}
export class VerifiedStore {
  private flights = new Map<string, Flight>();
  constructor(
    private cache = process.env.npm_config_cache ||
      (process.platform === "win32"
        ? path.join(process.env.LOCALAPPDATA ?? homedir(), "npm-cache")
        : path.join(homedir(), ".npm")),
    private download: (
      url: string,
      signal: AbortSignal,
    ) => Promise<Buffer> = fetchPackage,
    private verified?: string,
  ) {}
  async cached(hash: string, signal: AbortSignal) {
    const rel = contentPath(hash);
    const saved = this.verified && path.join(this.verified, rel);
    const file =
      saved && (await lstat(saved).catch(missing))
        ? saved
        : path.join(this.cache, rel);
    const stat = await lstat(file).catch(missing);
    if (!stat) return;
    if (!stat.isFile() || stat.size > maxPackage)
      throw new CacheMiss("Invalid npm cache entry.");
    const data = await readFile(file, { signal });
    if (createHash("sha512").update(data).digest("hex") !== hash)
      throw new CacheMiss(
        "Package integrity mismatch. Review downloads to replace it.",
      );
    return data;
  }

  private location(item: Artifact, hash: string) {
    const root = this.verified;
    if (!root) throw Error("Verified package storage unavailable.");
    if (item.kind === "tarball") return path.join(root, contentPath(hash));
    return path.join(
      root,
      item.kind,
      createHash("sha256").update(hash).digest("hex"),
    );
  }
  async read(
    item: Artifact,
    signal: AbortSignal,
  ): Promise<Verified | undefined> {
    signal.throwIfAborted();
    if (item.kind === "tarball") {
      const data = await this.cached(item.hashes[0], signal);
      return data ? { data } : undefined;
    }
    if (!this.verified) return;
    for (const hash of item.hashes) {
      try {
        let file = this.location(item, hash),
          filename: string | undefined;
        if (item.kind === "wheel") {
          if (!(await lstat(file)).isDirectory())
            throw new CacheMiss("Invalid wheel directory.");
          filename = (await readdir(file)).find(
            (f) =>
              compatible(f, item.name, item.version) &&
              (!item.filename || item.filename === f),
          );
          if (!filename) continue;
          file = path.join(file, filename);
        }
        const st = await lstat(file);
        if (!st.isFile() || st.size > 128 * 1024 ** 2)
          throw new CacheMiss("Invalid package file.");
        const data = await readFile(file, { signal });
        if (
          (await verify(item, data).catch(() => {
            throw new CacheMiss("Invalid cached file for " + item.name + ".");
          })) !== hash
        )
          throw new CacheMiss("Incorrect package cache key.");
        return { data, filename };
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
    }
  }
  // Each caller owns a subscription. The transfer stops only after the last one leaves.
  async obtain(item: Artifact, signal: AbortSignal) {
    signal.throwIfAborted();
    const key = artifactKey(item);
    let flight = this.flights.get(key);
    if (!flight || flight.controller.signal.aborted) {
      const controller = new AbortController();
      const done = this.fetch(item, controller.signal).finally(() => {
        if (this.flights.get(key)?.controller === controller)
          this.flights.delete(key);
      });
      flight = { controller, count: 0, done };
      this.flights.set(key, flight);
    }
    flight.count++;
    let abort: () => void;
    const cancelled = new Promise<never>((_, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
    });
    try {
      return await Promise.race([flight.done, cancelled]);
    } finally {
      signal.removeEventListener("abort", abort!);
      if (--flight.count === 0) flight.controller.abort();
    }
  }
  private async fetch(item: Artifact, signal: AbortSignal) {
    if (!this.verified) throw Error("Verified package storage unavailable.");
    try {
      if (await this.read(item, signal)) return 0;
    } catch (e) {
      if (!(e instanceof CacheMiss)) throw e;
    }
    signal.throwIfAborted();
    let url = item.url,
      filename = item.filename;
    if (item.kind === "wheel" && !filename) {
      const metadata = await this.download(url, signal);
      if (metadata.length > 4 * 1024 ** 2)
        throw Error("Wheel metadata exceeds 4 MB.");
      type Entry = {
        filename: string;
        url: string;
        digests?: { sha256?: string };
        yanked?: boolean;
      };
      const files: Entry[] = JSON.parse(metadata.toString("utf8")).urls;
      const wheel = files.find(
        (w) =>
          !w.yanked &&
          compatible(w.filename, item.name, item.version) &&
          item.hashes.includes(w.digests?.sha256 ?? ""),
      );
      if (!wheel)
        throw Error(
          "No pinned universal Python 3 wheel. Supply a compatible wheel locally.",
        );
      filename = wheelUrl(wheel.url, item.name, item.version);
      if (filename !== wheel.filename) throw Error("Unexpected wheel name.");
      url = wheel.url;
    }
    signal.throwIfAborted();
    const data = await this.download(url, signal);
    const hash = await verify(item, data);
    const location = this.location(item, hash);
    const dest = filename ? path.join(location, filename) : location;
    await mkdir(path.dirname(dest), { recursive: true, mode: 0o700 });
    const temp = await mkdtemp(path.join(path.dirname(dest), ".partial-"));
    try {
      const file = path.join(temp, "data");
      await writeFile(file, data, { mode: 0o600, signal });
      signal.throwIfAborted();
      await rename(file, dest);
    } finally {
      await rm(temp, { recursive: true, force: true, maxRetries: 3 });
    }
    return data.length;
  }
}
