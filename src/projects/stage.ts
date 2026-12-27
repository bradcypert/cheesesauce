import { execFile } from "node:child_process";
import {
  mkdir,
  writeFile,
  lstat,
  readdir,
  realpath,
  readFile,
} from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { git, gitExe, permitted } from "../tasks/git";
import type { Target } from "./model";

// Read raw blobs. Checking out an index here would run checkout filters and apply
// attributes from the developer's worktree to the supposedly clean snapshot.
export async function stage(
  root: string,
  tree: string,
  folder: string,
  signal: AbortSignal,
  include?: (file: string) => boolean,
) {
  const rows = (await git(root, ["ls-tree", "-rlz", tree], {}, signal)).split(
    "\0",
  );
  const files = rows.flatMap((row) => {
    const m = /^(100644|100755) blob ([a-f0-9]+) +(\d+)\t(.+)$/.exec(row);
    if (
      !m ||
      !permitted(m[4]) ||
      (include && !include(m[4])) ||
      /(^|\/)(?:\.go-proxy|\.cs-tools|\.venv|\.offline-store|\.pnpmfile.cjs|\.pnpmfile.js|\.cargo\/config(?:\.toml)?|\.locked.txt)(?:\/|$)/i.test(
        m[4],
      )
    )
      return [];
    return [
      {
        oid: m[2],
        size: Number(m[3]),
        file: m[4],
        mode: m[1] === "100755" ? 0o700 : 0o600,
      },
    ];
  });
  if (
    !files.length ||
    files.length > 50000 ||
    files.reduce((sum, f) => sum + f.size, 0) > 1024 ** 3
  )
    throw Error("Choose a nonempty directory under 1 GB and 50,000 files.");
  for (let start = 0; start < files.length;) {
    signal.throwIfAborted();
    let bytes = 0;
    const batch: typeof files = [];
    do {
      const f = files[start++];
      bytes += f.size;
      batch.push(f);
    } while (
      start < files.length &&
      batch.length < 500 &&
      bytes + files[start].size < 16000000
    );
    if (bytes > 128 * 1024 ** 2) throw Error("Project file exceeds 128 MB.");
    const out = await new Promise<Buffer>((resolve, reject) => {
      const proc = execFile(
        gitExe,
        [
          "--no-replace-objects",
          "-c",
          "protocol.allow=never",
          "cat-file",
          "--batch",
        ],
        {
          cwd: root,
          signal,
          windowsHide: true,
          timeout: 60000,
          encoding: "buffer",
          maxBuffer: bytes + 100000,
          env: {
            PATH: process.env.PATH,
            SystemRoot: process.env.SystemRoot,
            GIT_NO_LAZY_FETCH: "1",
            GIT_TERMINAL_PROMPT: "0",
          },
        },
        (err, data) =>
          err
            ? reject(Error("Unable to read the pinned project files."))
            : resolve(data),
      );
      proc
        .stdin!.on("error", () => {})
        .end(batch.map((x) => x.oid + "\n").join(""));
    });
    let offset = 0;
    for (const f of batch) {
      const end = out.indexOf(10, offset);
      if (
        end < 0 ||
        out.toString("ascii", offset, end) !== f.oid + " blob " + f.size
      )
        throw Error("Project contents changed. Try again.");
      offset = end + 1;
      const dest = path.join(folder, f.file);
      await mkdir(path.dirname(dest), { recursive: true });
      await writeFile(dest, out.subarray(offset, offset + f.size), {
        flag: "wx",
        mode: f.mode,
        signal,
      });
      offset += f.size + 1;
    }
  }
}

export async function inputs(
  t: Target,
  base?: string,
  dest?: string,
  signal?: AbortSignal,
) {
  if (
    !t.restore ||
    !base ||
    !["pip", "uv", "pnpm", "cargo"].includes(t.manager)
  )
    return "";
  const sub = t.manager === "pip" || t.manager === "uv" ? "wheels" : t.manager;
  const root = path.join(base, sub);
  const target =
    sub === "pnpm" ? ".offline-store" : sub === "cargo" ? "vendor" : "wheels";
  const hash = createHash("sha256");
  let bytes = 0,
    count = 0;
  async function visit(dir: string) {
    signal?.throwIfAborted();
    const full = path.join(root, dir);
    const st = await lstat(full);
    if (
      st.isSymbolicLink() ||
      (await realpath(full)) !== full ||
      ++count > 75000
    )
      throw Error(
        "Use a dedicated offline directory without links, up to 75,000 entries.",
      );
    if (st.isDirectory()) {
      for (const entry of (await readdir(full)).sort()) {
        const file = path.posix.join(dir, entry);
        if (permitted(file)) await visit(file);
      }
      return;
    }
    if (sub === "wheels" && !/^[\w.+-]+\.whl$/.test(dir)) return;
    if (
      sub === "pnpm" &&
      !/^v\d+\/(?:files\/[a-f0-9]{2}\/[a-f0-9]+(?:-exec)?|index\/[a-f0-9]{2}\/[^/]+\.json)$/.test(
        dir,
      )
    )
      return;
    if (
      !st.isFile() ||
      st.nlink !== 1 ||
      st.size > 128 * 1024 ** 2 ||
      (bytes += st.size) > 1024 ** 3
    )
      throw Error("Use regular offline files under 128 MB each, 1 GB total.");
    const content = await readFile(full, { signal });
    hash.update(JSON.stringify([dir, content.length])).update(content);
    if (dest) {
      const output = path.join(dest, target, dir);
      await mkdir(path.dirname(output), { recursive: true });
      await writeFile(output, content, { flag: "wx", signal });
    }
  }
  if ((await realpath(base)) !== base)
    throw Error("Offline directory moved. Select it again.");
  if (!(await lstat(root).catch(() => undefined))) return "";
  await visit("");
  return hash.digest("hex");
}
