import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import {
  copyFile,
  stat,
  utimes,
  mkdir,
  mkdtemp,
  rm,
  realpath,
} from "node:fs/promises";
import path from "node:path";
import type { Repository, Revision, Task } from "./types";

const exec = promisify(execFile);
export const gitExe =
  (process.platform === "win32"
    ? [
        path.join(
          process.env.ProgramFiles ?? "C:\\Program Files",
          "Git",
          "cmd",
          "git.exe",
        ),
      ]
    : ["/opt/homebrew/bin/git", "/usr/local/bin/git", "/usr/bin/git"]
  ).find(existsSync) ?? "git";
export class MergeConflict extends Error {}
export async function git(
  cwd: string,
  args: string[],
  env: NodeJS.ProcessEnv = {},
  signal?: AbortSignal,
) {
  const vars = { ...process.env };
  for (const name of Object.keys(vars))
    if (name.startsWith("GIT_") || /TOKEN|SECRET|PASSWORD|API_KEY/i.test(name))
      delete vars[name];
  try {
    const { stdout } = await exec(
      gitExe,
      [
        "-c",
        "core.hooksPath=" +
          (process.platform === "win32" ? "NUL" : "/dev/null"),
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.quotePath=false",
        "-c",
        "protocol.allow=never",
        ...args,
      ],
      {
        cwd,
        signal,
        windowsHide: true,
        timeout: 60000,
        maxBuffer: 32 * 1024 * 1024,
        env: {
          ...vars,
          GIT_TERMINAL_PROMPT: "0",
          GIT_NO_LAZY_FETCH: "1",
          GIT_NO_REPLACE_OBJECTS: "1",
          GIT_OPTIONAL_LOCKS: "0",
          ...env,
        },
      },
    );
    return stdout;
  } catch (err) {
    signal?.throwIfAborted();
    const e = err as { stderr?: string; code?: string | number };
    if (
      args[0] === "merge-file" &&
      typeof e.code === "number" &&
      e.code > 0 &&
      e.code <= 127 &&
      !e.stderr &&
      /^<<<<<<< /m.test((err as { stdout: string }).stdout)
    )
      throw new MergeConflict();
    if (args[0] === "grep" && e.code === 1 && !e.stderr) return "";
    if (e.code === "ENOENT")
      throw Error(
        "Git or the selected folder is unavailable. Check your Git installation and path.",
      );
    if (e.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER")
      throw Error(
        "This snapshot exceeds the 32 MB preview limit. Inspect the worktree directly.",
      );
    throw Error(
      e.stderr
        ?.trim()
        .replace(/https?:\/\/[^\s/]*@/g, "[redacted]@")
        .slice(0, 600) || "Git could not complete the local operation.",
    );
  }
}
export async function inspect(
  folder: string,
  includeStatus = true,
): Promise<Repository> {
  const root = await realpath(
    (await git(folder, ["rev-parse", "--show-toplevel"])).trimEnd(),
  );
  const [refs, head, sha, status, origin] = await Promise.all([
    git(root, [
      "for-each-ref",
      "--format=%(refname:short)%09%(objectname)",
      "refs/heads",
    ]),
    git(root, ["branch", "--show-current"]),
    git(root, ["rev-parse", "--verify", "HEAD^{commit}"]).catch(() => {
      throw Error("Choose a repository with at least one commit.");
    }),
    includeStatus
      ? git(root, ["status", "--porcelain", "--untracked-files=normal"])
      : "",
    git(root, ["remote", "get-url", "origin"]).catch(() => ""),
  ]);
  const branches = refs
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((row) => {
      const [name, sha] = row.trim().split("\t");
      return { name, sha };
    });
  const name = head.trim() || "HEAD";
  const remote = origin
    .trim()
    .match(/github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?$/i)?.[1];
  return {
    root,
    dirty: !!status,
    remote,
    ticket: randomUUID(),
    branches: [
      { name, sha: sha.trim() },
      ...branches.filter((b) => b.name !== name),
    ],
  };
}
export async function createWorkspace(t: Task) {
  await mkdir(path.dirname(t.folder), { recursive: true, mode: 0o700 });
  await git(t.root, ["worktree", "add", "-b", t.branch, t.folder, t.base.sha]);
}
export async function manifest(
  t: Pick<Task, "root" | "base">,
  tree = t.base.sha,
) {
  const items = (await git(t.root, ["ls-tree", "-rz", tree])).split("\0");
  const files = new Map<string, string>();
  for (const row of items) {
    const m = row.match(/^100(?:644|755) blob ([a-f0-9]+)\t(.+)$/);
    if (m && permitted(m[2])) files.set(m[2], m[1]);
  }
  return files;
}
export function permitted(file: string) {
  return (
    !!file &&
    file.length < 512 &&
    !/[\\:\x00-\x1f<>|?*"]/u.test(file) &&
    file
      .split("/")
      .every(
        (part) =>
          Boolean(part) &&
          !/[. ]$/.test(part) &&
          !/^(?:\.{1,2}|\.git.*~\d+|node_modules|\.git|git~\d+|\.codex|\.agents|\.ssh|\.aws|\.env.*|\.netrc|\.npmrc|auth\.json|credentials.*|secrets?\..*|id_rsa.*|id_ed25519.*|.*\.(?:pem|pfx|key|p12)|(?:con|aux|prn|nul|com\d|lpt\d)(?:\..*)?)$/i.test(
            part,
          ),
      )
  );
}
export async function blob(t: Pick<Task, "root">, oid: string, limit = 256000) {
  const bytes = Number(await git(t.root, ["cat-file", "-s", oid]));
  if (bytes > limit)
    throw Error("File exceeds the " + limit / 1000 + " KB text limit.");
  const body = await git(t.root, ["cat-file", "blob", oid]);
  if (/[\0\uFFFD]/.test(body))
    throw Error("Only UTF-8 text files are supported.");
  return body;
}
export async function snapshot(t: Task, cwd = t.folder): Promise<Revision> {
  if (
    (await realpath(cwd)) !==
    (await realpath(
      (await git(cwd, ["rev-parse", "--show-toplevel"])).trimEnd(),
    ))
  )
    throw Error("The task worktree moved. Inspect its folder.");
  await mkdir(path.dirname(t.folder), { recursive: true, mode: 0o700 });
  const temp = await mkdtemp(path.join(path.dirname(t.folder), ".capture-"));
  const env = { GIT_INDEX_FILE: path.join(temp, "index") };
  try {
    // A private index captures staged, unstaged and new files without touching the user's staging area.
    const index = (
      await git(cwd, [
        "rev-parse",
        "--path-format=absolute",
        "--git-path",
        "index",
      ])
    ).trimEnd();
    // A fresh timestamp on the copy can hide same-size edits within the
    // original index timestamp's precision. Keep Git's racy-file checks
    // active for that entire second, including on coarse filesystems.
    const indexTime = Math.max(
      1,
      Math.floor((await stat(index)).mtimeMs / 1000) - 1,
    );
    await copyFile(index, env.GIT_INDEX_FILE);
    await utimes(env.GIT_INDEX_FILE, indexTime, indexTime);
    // Exclude only the dependency directory this task restored. Never edit
    // the repository's ignore rules or a developer's real index.
    const excluded =
      t.installed?.modules && cwd === t.folder
        ? [":(top,exclude)node_modules"]
        : [];
    await git(cwd, ["add", "-A", "--", ".", ...excluded], env);
    const tree = (await git(cwd, ["write-tree"], env)).trim();
    const diff = (mode: string, from = t.feature?.start ?? t.base.sha) =>
      git(
        cwd,
        [
          "diff",
          "--no-ext-diff",
          "--no-textconv",
          "--no-color",
          "--find-renames",
          "--src-prefix=a/",
          "--dst-prefix=b/",
          "--no-relative",
          ...(mode === "--patch" ? ["--unified=3"] : []),
          mode,
          from,
          tree,
          "--",
        ],
        env,
      );
    const [patch, stats] = await Promise.all([
      diff("--patch"),
      diff("--shortstat"),
    ]);
    const previous = t.review?.history.at(-1)?.revision;
    const delta = previous
      ? await diff("--patch", previous.tree).catch(() => undefined)
      : undefined;
    return { patch, stats: stats.trim(), tree, captured: Date.now(), delta };
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

export function compareTrees(t: Task, from: string, to: string) {
  return git(t.folder, [
    "diff",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "--find-renames",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    "--no-relative",
    "--unified=3",
    "--patch",
    from,
    to,
    "--",
  ]);
}

export async function importWorkspace(t: Task) {
  const original = await snapshot(t, t.root);
  if (!original.patch)
    throw Error(
      "No changes from this base. Choose a different branch or checkout.",
    );
  return copyTree(t, original.tree);
}
export async function copyTree(t: Task, tree: string, head = t.base.sha) {
  // Only populate a fresh worktree. No writes to the source tree or its index.
  await git(t.root, [
    "worktree",
    "add",
    "--no-checkout",
    "-b",
    t.branch,
    t.folder,
    head,
  ]);
  await git(t.folder, ["read-tree", tree]);
  await git(t.folder, ["checkout-index", "--all"]);
  await git(t.folder, ["read-tree", t.feature?.start ?? head]);
  const copy = await snapshot(t);
  if (copy.tree !== tree)
    throw Error("The isolated copy differs from the original. Review stopped.");
  return copy;
}
