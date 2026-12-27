import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { realpath, stat, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { git } from "../tasks/git";
import type { Target } from "./model";

export async function originStamp(root: string) {
  const url = await git(root, ["remote", "get-url", "origin"]).catch(() => "");
  return createHash("sha256").update(url.trim()).digest("hex");
}
export async function stableRust() {
  const parent = path.join(homedir(), ".rustup", "toolchains");
  const stable = (await readdir(parent).catch(() => [])).find((x) =>
    /^stable-[a-z0-9_-]+$/i.test(x),
  );
  if (!stable) return "";
  const root = await realpath(path.join(parent, stable));
  if (path.dirname(root) !== parent)
    throw Error("Choose a regular Rust installation.");
  return root;
}
// Capture installation identity without running any binaries during discovery.
export async function runtimeInfo(t: Target) {
  if (!t.restore) return { stamp: "", missing: [] as string[] };
  const entries = (process.env.PATH ?? "")
    .split(path.delimiter)
    .filter((x) => path.isAbsolute(x));
  const win = process.platform === "win32";
  if (t.manager === "cargo") {
    const rust = await stableRust();
    if (rust) entries.unshift(path.join(rust, "bin"));
  }
  const py = win ? "python" : "python3";
  const tools = {
    manual: [],
    npm: ["node", "npm"],
    pnpm: ["node", "pnpm"],
    uv: ["uv", py],
    pip: [py],
    cargo: ["cargo", "rustc"],
    go: ["go"],
  }[t.manager];
  const values = await Promise.all(
    tools.map(async (name) => {
      const file = entries
        .flatMap((d) =>
          (win ? [".exe", ".cmd"] : [""]).map((ext) =>
            path.join(d, name + ext),
          ),
        )
        .find(existsSync);
      if (!file) return [name, "missing"];
      const target = await realpath(file),
        meta = await stat(target);
      return [target, meta.size, meta.mtimeMs];
    }),
  );
  return {
    stamp: createHash("sha256").update(JSON.stringify(values)).digest("hex"),
    missing: tools.filter((_, i) => values[i][1] === "missing"),
  };
}
export async function runtimeStamp(t: Target) {
  return (await runtimeInfo(t)).stamp;
}
