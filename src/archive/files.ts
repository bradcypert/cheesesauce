import { createHash } from "node:crypto";
import { lstat, readdir, realpath } from "node:fs/promises";
import path from "node:path";
import { repositoryIdentity } from "../explore/repository";
import { git } from "../tasks/git";
import type { Task } from "../tasks/types";
import type { Folder } from "./model";

export const fingerprint = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export async function absent(file: string) {
  try {
    await lstat(file);
    return false;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return true;
    throw e;
  }
}
export async function repository(t: Task) {
  if (
    !t.checkoutIdentity ||
    (await repositoryIdentity(t.root)) !== t.checkoutIdentity
  )
    throw Error("Reconnect the original repository before continuing.");
}
export async function managed(root: string, folder: string, branch: string) {
  const name = path.basename(folder);
  if (
    !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(name) ||
    branch !== "cheesesauce/" + name.slice(0, 12) ||
    path.join(root, name) !== folder ||
    !(await lstat(root)).isDirectory()
  )
    throw Error("Unrecognized worktree location.");
  return path.join(await realpath(root), name);
}
export async function registrations(t: Task) {
  const list = await git(t.root, ["worktree", "list", "--porcelain", "-z"]);
  return list
    .split("\0\0")
    .filter(Boolean)
    .map((r) => r.split("\0"));
}
export async function registered(
  root: string,
  t: Task,
  folder: string,
  branch: string,
) {
  const expected = await managed(root, folder, branch);
  if (
    !(await lstat(folder)).isDirectory() ||
    (await realpath(folder)) !== expected ||
    expected === t.root ||
    !(await lstat(path.join(folder, ".git"))).isFile()
  )
    throw Error("The managed folder moved or was replaced.");
  await repository(t);
  const rows = await registrations(t);
  const row = rows
    .slice(1)
    .find((r) => r[0] === "worktree " + expected.split(path.sep).join("/"));
  if (
    !row ||
    !row.includes("branch refs/heads/" + branch) ||
    row.some((x) => /^(locked|prunable)/.test(x))
  )
    throw Error("The worktree is locked, moved or on another branch.");
  const [top, common, other, meta, symbol, commit] = await Promise.all([
    git(folder, ["rev-parse", "--show-toplevel"]),
    git(folder, ["rev-parse", "--path-format=absolute", "--git-common-dir"]),
    git(t.root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]),
    git(folder, ["rev-parse", "--absolute-git-dir"]),
    git(folder, ["symbolic-ref", "HEAD"]),
    git(folder, ["rev-parse", "--verify", "HEAD^{commit}"]),
  ]);
  const dir = await realpath(meta.trimEnd()),
    head = commit.trim();
  if (
    (await realpath(top.trimEnd())) !== expected ||
    (await realpath(common.trimEnd())) !== (await realpath(other.trimEnd())) ||
    path.dirname(dir) !==
      path.join(await realpath(common.trimEnd()), "worktrees") ||
    symbol.trim() !== "refs/heads/" + branch ||
    !row.includes("HEAD " + head)
  )
    throw Error("The registered worktree identity changed.");
  return { dir, head };
}

// Count private file contents only. Directory links, hard links and Git metadata
// cannot contribute to the estimate. Independently check disk against the index
// because ignored files and empty directories can escape ordinary Git status.
async function measure(folder: string, tracked: Set<string>) {
  let bytes = 0,
    extra = false,
    link = false;
  const hash = createHash("sha256");
  async function visit(relative: string) {
    const file = path.join(folder, relative);
    const s = await lstat(file, { bigint: true });
    hash.update(
      JSON.stringify([
        relative,
        ...[
          s.dev,
          s.ino,
          s.birthtimeNs,
          s.ctimeNs,
          s.mtimeNs,
          s.size,
          s.mode,
        ].map(String),
      ]),
    );
    if (s.isDirectory()) {
      const names = (await readdir(file)).sort();
      if (!names.length) extra = true;
      for (const name of names)
        if (relative || name !== ".git")
          await visit(relative ? relative + "/" + name : name);
    } else {
      if (!tracked.delete(relative)) extra = true;
      if (!s.isFile()) link = true;
      else if (s.nlink === 1n) bytes += Number(s.size);
    }
  }
  await visit("");
  return {
    bytes,
    extra: extra || !!tracked.size,
    link,
    stamp: hash.digest("hex"),
  };
}
export async function inspectFolder(root: string, t: Task, row: Folder) {
  const { dir, head } = await registered(root, t, row.path, row.branch);
  row.open = true;
  row.head = head;
  const index = await git(row.path, ["ls-files", "-v", "-z", "--stage"]);
  const files = index.split("\0").filter(Boolean);
  const data = await measure(
    row.path,
    new Set(files.map((f) => f.slice(f.indexOf("\t") + 1))),
  );
  row.bytes = data.bytes;
  if (row.blocked || row.keep) return;
  const expected = t.delivery?.commits.at(-1)?.sha ?? t.base.sha;
  const tree = (await git(row.path, ["rev-parse", "HEAD^{tree}"])).trim();
  if (head !== expected)
    row.keep = "The branch moved away from the recorded commit.";
  else if (data.link) row.keep = "Contains a link or special file.";
  else if (files.some((f) => !/^H 100(644|755) [a-f0-9]+ 0\t/.test(f)))
    row.keep = "Special index entries, submodules or hidden changes.";
  else if (
    (await readdir(dir)).some((f) =>
      /^(MERGE_HEAD|rebase-|sequencer|CHERRY_PICK_HEAD|REVERT_HEAD|BISECT_START)|\.lock$/.test(
        f,
      ),
    )
  )
    row.keep = "Git operation in progress.";
  else {
    // A partial checkout may have local files whose backing objects are
    // unavailable offline. Verify the commit's tree without fetching history.
    const objects = await git(row.path, [
      "rev-list",
      "--no-walk",
      "--objects",
      "--no-object-names",
      "--missing=print",
      head,
    ]);
    if (/^\?/m.test(objects)) {
      row.keep = "The recorded commit has missing local objects.";
      return;
    }
    const status = await git(row.path, [
      "-c",
      "core.trustctime=true",
      "-c",
      "core.checkStat=default",
      "-c",
      "core.untrackedCache=false",
      "status",
      "--porcelain=v1",
      "-z",
      "--untracked-files=all",
      "--ignored=matching",
      "--ignore-submodules=none",
    ]);
    if (status || data.extra)
      row.keep =
        "Keep staged, unstaged, untracked or ignored files. Resolve local edits first.";
    else if (!t.archived && t.revision?.tree !== tree)
      row.keep = "Review the changed files before cleanup.";
  }
  if (!row.keep) {
    const final = await registered(root, t, row.path, row.branch);
    if (final.head !== head || final.dir !== dir)
      row.keep = "The worktree changed during the scan.";
  }
  return { stamp: data.stamp, tree, index: fingerprint(index), dir };
}
