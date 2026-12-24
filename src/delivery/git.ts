import { git, snapshot, permitted, compareTrees } from "../tasks/git";
import type { Task } from "../tasks/types";
import type { Commit } from "./types";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

export async function verifyLocal(t: Task) {
  if (
    t.phase !== "review" ||
    !t.revision ||
    t.review?.accepted !== t.revision.tree
  )
    throw Error("Accept the latest local revision first.");
  const [branch, current, fresh] = await Promise.all([
    git(t.folder, ["symbolic-ref", "--quiet", "HEAD"]),
    git(t.folder, ["rev-parse", "HEAD"]),
    snapshot(t),
  ]);
  if (fresh.tree !== t.revision.tree)
    throw Error("Files changed. Refresh the diff and accept the new revision.");
  if (
    branch.trim() !== "refs/heads/" + t.branch ||
    t.branch !== "cheesesauce/" + t.id.slice(0, 12)
  )
    throw Error("The task branch changed. Check the worktree.");
  const head = current.trim(),
    expected = t.delivery?.commits.at(-1)?.sha ?? t.base.sha;
  if (head !== expected)
    throw Error(
      "The branch moved outside Cheesesauce. Check the commit history before continuing.",
    );
  return head;
}
export async function origin(t: Task) {
  const raw = (
    await git(t.folder, ["remote", "get-url", "--push", "--all", "origin"])
  ).trim();
  const match = raw.match(
    /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w-]+\/[\w.-]+?)(?:\.git)?\/?$/i,
  );
  if (!match || /\/(\.|\.\.)$/.test(match[1]))
    throw Error(
      "Set a single GitHub.com origin without embedded credentials to push this branch.",
    );
  return match[1];
}
export function checkText(text: string) {
  if (
    /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:gh[pousr]_|github_pat_|sk-(?:proj-)?|lin_api_)[\w-]{20,}|(?:api[_-]?key|password|access[_-]?token|secret)\s*[:=]\s*["']?[^\s"']{12,}|https?:\/\/[^/\s]+:[^/\s]+@/i.test(
      text,
    )
  )
    throw Error("Possible credential detected. Remove it and review again.");
}
export async function commitPreview(t: Task, head: string) {
  const tree = t.revision!.tree;
  const [patch, paths, index, base, ident] = await Promise.all([
    compareTrees(t, head, tree),
    git(t.folder, [
      "diff",
      "--no-renames",
      "--name-only",
      "-z",
      head,
      tree,
      "--",
    ]),
    git(t.folder, ["write-tree"]),
    git(t.folder, ["rev-parse", head + "^{tree}"]),
    git(t.folder, ["var", "GIT_AUTHOR_IDENT"]),
  ]);
  if (!patch) throw Error("No new changes to commit.");
  if (![base.trim(), tree].includes(index.trim()))
    throw Error(
      "The task has separately staged changes. Preserve or unstage them before committing.",
    );
  if (
    paths
      .split("\0")
      .filter(Boolean)
      .some((f) => !permitted(f)) ||
    /^(Binary files |new file mode 160000)/m.test(patch)
  )
    throw Error(
      "This change includes a restricted path, binary or submodule. Inspect it manually.",
    );
  checkText(
    patch
      .split("\n")
      .filter((l) => l.startsWith("+"))
      .join("\n"),
  );
  return { patch, author: ident.trim().replace(/ \d+ [+-]\d+$/, "") };
}
export async function commit(
  t: Task,
  head: string,
  message: string,
  save: () => void,
) {
  const d = t.delivery!,
    tree = t.revision!.tree;
  const sha = (
    await git(t.folder, ["commit-tree", tree, "-p", head, "-m", message])
  ).trim();
  d.pendingCommit = { sha, tree, message };
  save();
  await git(t.folder, ["update-ref", "refs/heads/" + t.branch, sha, head]);
  await finishCommit(t, d.pendingCommit, save);
}
async function finishCommit(t: Task, item: Commit, save: () => void) {
  const d = t.delivery!;
  const [index, previous] = await Promise.all([
    git(t.folder, ["write-tree"]),
    git(t.folder, ["rev-parse", item.sha + "^1^{tree}"]),
  ]);
  if (index.trim() === previous.trim())
    await git(t.folder, ["read-tree", item.tree]);
  else if (index.trim() !== item.tree)
    throw Error(
      "Commit recorded, but the task index changed. Inspect the staged changes before continuing.",
    );
  d.commits.push(item);
  d.pendingCommit = undefined;
  t.events.push("Committed " + item.sha.slice(0, 12) + " on " + t.branch);
  save();
}
export async function reconcile(t: Task, save: () => void) {
  const item = t.delivery?.pendingCommit;
  if (!item) return;
  const branch = (await git(t.folder, ["symbolic-ref", "HEAD"])).trim();
  if (branch !== "refs/heads/" + t.branch)
    throw Error("Check the interrupted commit on the task branch.");
  const head = (await git(t.folder, ["rev-parse", "HEAD"])).trim();
  if (head === item.sha) await finishCommit(t, item, save);
  else if (head === (t.delivery!.commits.at(-1)?.sha ?? t.base.sha)) {
    t.delivery!.pendingCommit = undefined;
    save();
  } else throw Error("The branch changed during commit. Check its history.");
}

// Push one pinned object from a disposable bare repository. The checkout's
// push defaults, URL rewrites, hooks, remote helpers and tags do not apply.
export async function pushCommit(
  folder: string,
  sha: string,
  branch: string,
  url: string,
  helper: string,
) {
  const objects = (
    await git(folder, [
      "rev-parse",
      "--path-format=absolute",
      "--git-path",
      "objects",
    ])
  ).trimEnd();
  const temp = await mkdtemp(path.join(tmpdir(), "cheesesauce-push-"));
  const env = {
    GH_PROMPT_DISABLED: "1",
    GH_DEBUG: "",
    GH_NO_UPDATE_NOTIFIER: "1",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: path.join(temp, "empty"),
    GIT_ALTERNATE_OBJECT_DIRECTORIES: objects,
  };
  try {
    await git(temp, ["init", "--bare"], env);
    await git(
      temp,
      [
        "-c",
        path.isAbsolute(url)
          ? "protocol.file.allow=always"
          : "protocol.https.allow=always",
        "-c",
        "http.followRedirects=false",
        "-c",
        "credential.helper=" + helper,
        "push",
        "--porcelain",
        "--no-follow-tags",
        "--recurse-submodules=no",
        url,
        sha + ":refs/heads/" + branch,
      ],
      env,
    );
  } catch {
    throw Error(
      "Push not confirmed. Check GitHub CLI access and refresh to verify the branch before retrying.",
    );
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
