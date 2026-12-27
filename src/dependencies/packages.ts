import { parse as yaml } from "yaml";
import { parse as toml } from "smol-toml";
import { existsSync } from "node:fs";
import { readdir, stat, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { lockedPackages } from "./npm";
import { validRequirements } from "../projects/discovery";
import type { Manager } from "../projects/model";

export type Artifact = {
  name: string;
  version: string;
  url: string;
  hashes: string[];
  kind: "tarball" | "wheel" | "crate" | "module" | "go.mod";
  filename?: string;
  size?: number;
};
type Inventory = { items: Artifact[]; note?: string };
export const sources: Record<Manager, string> = {
  manual: "",
  npm: "package-lock.json",
  pnpm: "pnpm-lock.yaml",
  pip: "requirements.txt",
  uv: "uv.lock",
  go: "go.mod + go.sum",
  cargo: "Cargo.lock",
};
export const artifactKey = (x: Artifact) =>
  JSON.stringify([x.kind, x.name, x.version, x.url, x.hashes, x.filename]);
const sha256 = /^[a-f0-9]{64}$/;
function requirePin(ok: unknown, why: string): asserts ok {
  if (!ok) throw Error(why);
}
const version = /^[0-9][a-zA-Z0-9.+_-]{0,99}$/;
const packageName = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,199}$/;
const normalize = (name: string) => name.toLowerCase().replace(/[-_.]+/g, "-");
export function compatible(file: string, name: string, v: string) {
  const m = /^([\w.]+)-([\w.+!]+)-(?:\d[\w.]*-)?([\w.]+)-none-any\.whl$/.exec(
    file,
  );
  return (
    !!m &&
    m[3].split(".").includes("py3") &&
    normalize(m[1]) === normalize(name) &&
    m[2] === v
  );
}
export function wheelUrl(url: string, name: string, v: string) {
  const file = url.split("/").at(-1)!;
  requirePin(
    /^https:\/\/files\.pythonhosted\.org\/packages\/(?:[a-f0-9]+\/)+[\w.+!-]+\.whl$/.test(
      url,
    ) && compatible(file, name, v),
    "Expected a pinned universal Python 3 wheel on files.pythonhosted.org.",
  );
  return file;
}
export function pnpmIndex(item: Artifact) {
  const h = item.hashes[0];
  return path.join(
    ".offline-store",
    "v10",
    "index",
    h.slice(0, 2),
    h.slice(2, 64) +
      "-" +
      item.name.replace("/", "+") +
      "@" +
      item.version +
      ".json",
  );
}
function pnpm(text: string, folder: string): Inventory {
  requirePin(
    !/(?:git\+|git:|link:|workspace:|\bfile:|tarball:|patch:|^patchedDependencies:)/m.test(
      text,
    ),
    "Use public pnpm packages without links, patches or custom sources.",
  );
  const data = yaml(text, { maxAliasCount: 0, logLevel: "silent" });
  requirePin(
    String(data.lockfileVersion) === "9.0" && !data.patchedDependencies,
    "Use pnpm 10 with a v9 lockfile.",
  );
  const items: Artifact[] = [];
  let local = 0;
  for (const [id, entry] of Object.entries(data.packages ?? {})) {
    const m = /^((?:@[\w.-]+\/)?[a-zA-Z0-9_-][\w.-]*)@(.+)$/.exec(id);
    const { resolution, os, cpu } = entry as {
      resolution?: { integrity?: string };
      os?: string[];
      cpu?: string[];
    };
    const sri = resolution?.integrity;
    requirePin(
      m &&
        id.length < 250 &&
        version.test(m[2]) &&
        sri &&
        /^sha512-[a-zA-Z0-9+/]{86}==$/.test(sri) &&
        Object.keys(resolution!).length === 1,
      "Expected a public pnpm package with SHA-512 for " + id.slice(0, 100),
    );
    const supported = (a: string[] | undefined, x: string) =>
      !a ||
      (!a.includes("!" + x) &&
        (a.every((k) => k.startsWith("!")) || a.includes(x)));
    if (!supported(os, process.platform) || !supported(cpu, process.arch))
      continue;
    const [, name, v] = m;
    const url =
      "https://registry.npmjs.org/" +
      name +
      "/-/" +
      name.split("/").at(-1) +
      "-" +
      v +
      ".tgz";
    const item: Artifact = {
      kind: "tarball",
      url,
      name,
      version: v,
      hashes: [Buffer.from(sri.slice(7), "base64").toString("hex")],
    };
    if (existsSync(path.join(folder, pnpmIndex(item)))) local++;
    else items.push(item);
  }
  return {
    items,
    note: local
      ? local + " supplied pnpm indexes · verify during trial"
      : undefined,
  };
}
type Locked = {
  name: string;
  version: string;
  source?: string;
  checksum?: string;
};
function cargo(text: string, folder: string): Inventory {
  const pkgs = toml(text).package as unknown as Locked[];
  const items: Artifact[] = [];
  let local = 0;
  for (const { name, version: v, source, checksum } of pkgs) {
    if (!source) continue;
    requirePin(
      source === "registry+https://github.com/rust-lang/crates.io-index" &&
        /^[\w-]{1,100}$/.test(name) &&
        version.test(v),
      "Use crates.io registry packages only.",
    );
    if (
      [name, name + "-" + v].some((k) =>
        existsSync(path.join(folder, "vendor", k, ".cargo-checksum.json")),
      )
    ) {
      local++;
      continue;
    }
    requirePin(
      checksum && sha256.test(checksum),
      "Missing Cargo checksum for " + name + ". Supply vendored sources.",
    );
    items.push({
      name,
      version: v,
      kind: "crate",
      hashes: [checksum],
      url:
        "https://static.crates.io/crates/" +
        name +
        "/" +
        name +
        "-" +
        v +
        ".crate",
    });
  }
  return {
    items,
    note: local ? local + " vendored crates · verify during trial" : undefined,
  };
}
export function goEscape(s: string) {
  return s.replace(/[A-Z]/g, (c) => "!" + c.toLowerCase());
}
function go(mod: string, sum: string): Inventory {
  const items: Artifact[] = [];
  const sums = new Map(
    sum
      .trim()
      .split(/\r?\n/)
      .map((x) => {
        const [name, v, h] = x.trim().split(/\s+/);
        return [name + " " + v, h];
      }),
  );
  let block = false;
  for (const line of mod.split(/\r?\n/)) {
    const row = line.split("//")[0].trim();
    if (!row) continue;
    requirePin(
      !/^(replace|exclude)\b/.test(row),
      "Use a vendored Go project for replacements or exclusions.",
    );
    if (/^require\s*\($/.test(row)) {
      block = true;
      continue;
    }
    if (row === ")") {
      block = false;
      continue;
    }
    if (!block && !/^require\b/.test(row)) continue;
    const parts = (block ? row : row.replace(/^require\s+/, "")).split(/\s+/);
    const [name, v] = parts;
    requirePin(
      parts.length === 2 &&
        name.length < 250 &&
        /^[a-z0-9.-]+\.[a-z0-9-]+(?:\/[\w.-]+)+$/.test(name) &&
        name.split("/").every((p) => !/^\.+$/.test(p) && !p.endsWith(".")) &&
        /^v\d+\.\d+\.\d+[\w.+-]*$/.test(v),
      "Use pinned public Go modules or commit vendor/.",
    );
    for (const kind of ["go.mod", "module"] as const) {
      const suffix = kind === "module" ? ".zip" : ".mod";
      const hash = sums.get(
        name + " " + v + (kind === "module" ? "" : "/go.mod"),
      );
      requirePin(
        hash && /^h1:[\w+/]{43}=$/.test(hash),
        "Missing go.sum entry for " +
          name +
          " " +
          v +
          suffix +
          ". Supply vendor/ or complete checksums.",
      );
      items.push({
        kind,
        name,
        version: v,
        hashes: [hash],
        url:
          "https://proxy.golang.org/" +
          goEscape(name) +
          "/@v/" +
          goEscape(v) +
          suffix,
      });
    }
  }
  return { items };
}
async function python(
  manager: "pip" | "uv",
  text: string,
  folder: string,
): Promise<Inventory> {
  const local = path.join(folder, "wheels");
  const files = existsSync(local) ? await readdir(local) : [];
  const items: Artifact[] = [];
  let supplied = 0;
  async function select(
    name: string,
    v: string,
    hashes: string[],
    wheels?: { url: string; size?: number; hash: string }[],
  ) {
    requirePin(
      packageName.test(name) &&
        version.test(v) &&
        hashes.length &&
        hashes.every((h) => sha256.test(h)),
      "Use hashed, pinned wheels for " + name + ".",
    );
    for (const f of files) {
      if (
        !compatible(f, name, v) &&
        !f
          .toLowerCase()
          .startsWith(name.replace(/-/g, "_").toLowerCase() + "-" + v + "-")
      )
        continue;
      const file = path.join(local, f);
      if (!f.endsWith(".whl") || !(await stat(file)).isFile()) continue;
      if (
        hashes.includes(
          createHash("sha256")
            .update(await readFile(file))
            .digest("hex"),
        )
      ) {
        supplied++;
        return;
      }
      if (compatible(f, name, v))
        throw Error(
          "The local wheel " +
            f +
            " does not match the approved hashes. Replace it or clear the offline inputs.",
        );
    }
    if (wheels) {
      const w = wheels.find((w) =>
        compatible(w.url.split("/").at(-1)!, name, v),
      );
      requirePin(
        w,
        "Provide a compatible local wheel for " +
          name +
          ". Automatic downloads require a universal Python 3 wheel.",
      );
      const filename = wheelUrl(w.url, name, v);
      items.push({
        kind: "wheel",
        name,
        version: v,
        url: w.url,
        filename,
        hashes: [w.hash.slice(7)],
        size: Number.isSafeInteger(w.size) && w.size! >= 0 ? w.size : undefined,
      });
    } else {
      items.push({
        kind: "wheel",
        name,
        version: v,
        url: "https://pypi.org/pypi/" + normalize(name) + "/" + v + "/json",
        hashes,
      });
    }
  }
  if (manager === "pip") {
    requirePin(
      validRequirements(text),
      "Pin each requirement with == and SHA-256.",
    );
    for (const line of text.replace(/\\\r?\n/g, " ").split(/\r?\n/)) {
      if (!line.trim() || line.trim().startsWith("#")) continue;
      const [pin, ...entries] = line.trim().split(/\s+/);
      const [name, v] = pin.split("==");
      await select(
        name,
        v,
        entries.map((x) => x.slice("--hash=sha256:".length).toLowerCase()),
      );
    }
  } else {
    type Uv = {
      name: string;
      version: string;
      source: { virtual?: string; editable?: string; registry?: string };
      wheels?: { url: string; hash: string; size?: number }[];
    };
    for (const p of toml(text).package as unknown as Uv[]) {
      if (p.source.virtual === "." || p.source.editable === ".") continue;
      requirePin(
        p.source.registry === "https://pypi.org/simple" &&
          p.wheels?.length &&
          p.wheels.every((w) => /^sha256:[a-f0-9]{64}$/.test(w.hash)),
        "Use locked PyPI wheels for " + p.name + ".",
      );
      await select(
        p.name,
        p.version,
        p.wheels.map((w) => w.hash.replace(/^sha256:/, "")),
        p.wheels,
      );
    }
  }
  return { items, note: supplied ? supplied + " local wheels" : undefined };
}
export async function inventory(
  manager: Manager,
  folder: string,
): Promise<Inventory> {
  async function read(file: string) {
    const p = path.join(folder, file);
    if (!existsSync(p) || (await stat(p)).size > 4 * 1024 ** 2)
      throw Error("Check " + file + " (4 MB limit).");
    return readFile(p, "utf8");
  }
  if (manager === "manual") return { items: [] };
  if (manager === "go" && existsSync(path.join(folder, "vendor/modules.txt")))
    return { items: [], note: "Committed vendor/ · verify during trial" };
  const data = await read(manager === "go" ? "go.mod" : sources[manager]);
  try {
    let result: Inventory;
    switch (manager) {
      case "npm":
        result = {
          items: lockedPackages(data).map(({ name, version, url, hash }) => ({
            name,
            version,
            url,
            hashes: [hash],
            kind: "tarball",
          })),
        };
        break;
      case "pnpm":
        result = pnpm(data, folder);
        break;
      case "go":
        result = go(
          data,
          existsSync(path.join(folder, "go.sum")) ? await read("go.sum") : "",
        );
        break;
      case "cargo":
        result = cargo(data, folder);
        break;
      default:
        result = await python(manager, data, folder);
    }
    requirePin(result.items.length <= 3000, "Too many locked packages.");
    result.items = [
      ...new Map(result.items.map((x) => [artifactKey(x), x])).values(),
    ];
    return result;
  } catch (e) {
    if (
      e instanceof SyntaxError ||
      e instanceof TypeError ||
      (e instanceof Error && e.name !== "Error")
    )
      throw Error(
        "Cannot parse " + sources[manager] + ". Check the pinned file.",
      );
    throw e;
  }
}
