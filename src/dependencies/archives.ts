import { createHash } from "node:crypto";
import { gunzip } from "node:zlib";
import { promisify } from "node:util";
import { buffer } from "node:stream/consumers";
import { extract } from "tar-stream";
import { fromBufferPromise } from "yauzl";
import path from "node:path";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import type { Manager } from "../projects/model";
import type { Verified } from "./store";
import { type Artifact, pnpmIndex, goEscape } from "./packages";

const max = 128 * 1024 ** 2;
const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");
function safe(file: string) {
  if (
    !file ||
    file.length > 512 ||
    /[\\:\x00-\x1f<>|?*"]/.test(file) ||
    file
      .split("/")
      .some(
        (p) =>
          !p ||
          /[. ]$/.test(p) ||
          /^(?:\.git|con|aux|prn|nul|com\d|lpt\d)(?:\..*)?$/i.test(p),
      )
  )
    throw Error("Unsafe path in dependency archive.");
}
// Go's h1 sum covers a sorted manifest of file digests, not the ZIP byte stream.
export async function moduleHash(item: Artifact, data: Buffer) {
  const lines = new Map<string, string>();
  if (item.kind === "go.mod") lines.set("go.mod", sha(data));
  else {
    const zip = await fromBufferPromise(data, {
      lazyEntries: true,
      strictFileNames: true,
    });
    try {
      let bytes = 0;
      const prefix = item.name + "@" + item.version + "/";
      for await (const entry of zip.eachEntry()) {
        const name = entry.fileName;
        if (
          !name.startsWith(prefix) ||
          lines.has(name) ||
          lines.size >= 50000 ||
          (bytes += entry.uncompressedSize) > max ||
          ((entry.externalFileAttributes >>> 16) & 0xf000) === 0xa000
        )
          throw Error("Invalid Go module archive.");
        safe(name.replace(/\/$/, ""));
        lines.set(
          name,
          sha(await buffer(await zip.openReadStreamPromise(entry))),
        );
      }
    } finally {
      zip.close();
    }
  }
  const digest = createHash("sha256");
  for (const name of [...lines.keys()].sort((a, b) =>
    Buffer.compare(Buffer.from(a), Buffer.from(b)),
  ))
    digest.update(lines.get(name) + "  " + name + "\n");
  return "h1:" + digest.digest("base64");
}
export async function install(
  folder: string,
  manager: Manager,
  item: Artifact,
  value: Verified,
  signal: AbortSignal,
) {
  async function put(file: string, bytes: string | Buffer, shared = false) {
    safe(file);
    const dest = path.join(folder, file);
    await mkdir(path.dirname(dest), { recursive: true });
    try {
      await writeFile(dest, bytes, { flag: "wx", signal });
    } catch (e) {
      if (
        !shared ||
        (e as NodeJS.ErrnoException).code !== "EEXIST" ||
        !(await readFile(dest)).equals(Buffer.from(bytes))
      )
        throw e;
    }
  }
  const { name, version, kind } = item;
  if (kind === "wheel") return put("wheels/" + value.filename, value.data);
  if (kind === "module" || kind === "go.mod") {
    const prefix = ".go-proxy/" + goEscape(name) + "/@v/" + goEscape(version);
    if (kind === "module")
      await put(prefix + ".info", JSON.stringify({ Version: version }));
    return put(prefix + (kind === "module" ? ".zip" : ".mod"), value.data);
  }
  if (manager !== "pnpm" && manager !== "cargo") return;
  const isCrate = kind === "crate";
  const root = isCrate ? name + "-" + version : "package";
  const files: Record<string, unknown> = Object.create(null);
  const reader = extract();
  const raw = await promisify(gunzip)(value.data, { maxOutputLength: max });
  reader.end(raw);
  let count = 0;
  for await (const entry of reader) {
    signal.throwIfAborted();
    const { name: file, type, mode = 420 } = entry.header;
    if (++count > 50000) throw Error("Too many archive entries.");
    if (type === "directory") {
      entry.resume();
      continue;
    }
    if (type !== "file" || !file.startsWith(root + "/"))
      throw Error("Expected regular package files without links.");
    const relative = file.slice(root.length + 1);
    safe(relative);
    if (Object.hasOwn(files, relative)) throw Error("Duplicate archive file.");
    const bytes = await buffer(entry);
    if (isCrate) {
      files[relative] = sha(bytes);
      await put("vendor/" + root + "/" + relative, bytes);
    } else {
      const digest = createHash("sha512").update(bytes).digest(),
        hex = digest.toString("hex");
      const exec = !!(mode & 0o111);
      await put(
        ".offline-store/v10/files/" +
          hex.slice(0, 2) +
          "/" +
          hex.slice(2) +
          (exec ? "-exec" : ""),
        bytes,
        true,
      );
      files[relative] = {
        integrity: "sha512-" + digest.toString("base64"),
        mode: exec ? 493 : 420,
        size: bytes.length,
        checkedAt: Date.now(),
      };
    }
  }
  if (isCrate) {
    if (!files["Cargo.toml"]) throw Error("Missing Cargo.toml in crate.");
    await put(
      "vendor/" + root + "/.cargo-checksum.json",
      JSON.stringify({ package: item.hashes[0], files }),
    );
  } else {
    if (!files["package.json"]) throw Error("Missing package.json in tarball.");
    await put(
      pnpmIndex(item).split(path.sep).join("/"),
      JSON.stringify({ name, version, requiresBuild: true, files }),
    );
  }
}
