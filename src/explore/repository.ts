import { randomUUID } from "node:crypto";
import { lstat, open, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { blob, git, inspect, manifest, permitted } from "../tasks/git";
import type { Repository } from "../tasks/types";
import type { ChangePreview, Context, Owner, Preview } from "./types";

export type RepositoryContext = {
  root: string;
  identity: string;
  info: Context;
  files: { path: string; text: string | null }[];
};

export async function repositoryIdentity(root: string) {
  const top = (await git(root, ["rev-parse", "--show-toplevel"])).trimEnd();
  if ((await realpath(top)) !== root || (await realpath(root)) !== root)
    throw Error("The repository moved. Choose the original checkout.");
  const dir = (await git(root, ["rev-parse", "--absolute-git-dir"])).trimEnd();
  const meta = await stat(dir, { bigint: true });
  return JSON.stringify([
    await realpath(dir),
    String(meta.dev),
    String(meta.ino),
  ]);
}

export async function verifyRepository({
  root,
  info,
  identity: key,
}: {
  root: string;
  info: Pick<Context, "base">;
  identity: string;
}) {
  const current = await repositoryIdentity(root).catch(() => undefined);
  if (current !== key)
    throw Error(
      "The original repository is unavailable. Restore the checkout in its original location or start a new session.",
    );
  const commit = await git(root, [
    "rev-parse",
    "--verify",
    info.base.sha + "^{commit}",
  ]).catch(() => "");
  if (commit.trim() !== info.base.sha)
    throw Error(
      "The saved commit is unavailable. Restore it or choose a new commit in the repository picker.",
    );
}

// Only offer ordinary files beneath real directories. Never follow a link from
// the working tree or substitute live contents after the preview is accepted.
async function localText(root: string, name: string) {
  let file = root;
  for (const part of name.split("/")) {
    file = path.join(file, part);
    const meta = await lstat(file).catch((e) => {
      if (e.code === "ENOENT") return null;
      throw e;
    });
    if (!meta) return null;
    if (meta.isSymbolicLink() || (meta.isFile() && meta.nlink > 1))
      throw Error("Linked path");
    if (
      file === path.join(root, name) &&
      (!meta.isFile() || meta.size > 256000)
    )
      throw Error("Unsupported file");
  }
  if ((await realpath(file)) !== file) throw Error("Unexpected path");
  const handle = await open(file, "r");
  try {
    const meta = await handle.stat();
    const now = await lstat(file);
    if (
      !meta.isFile() ||
      meta.ino !== now.ino ||
      meta.dev !== now.dev ||
      meta.nlink !== 1 ||
      meta.size > 256000 ||
      (await realpath(file)) !== file
    )
      throw Error("File changed");
    const text = await handle.readFile("utf8");
    if (/[\0\uFFFD]/.test(text) || Buffer.byteLength(text) > 256000)
      throw Error("Unsupported text");
    return text;
  } finally {
    await handle.close();
  }
}

type Choice = { owner: Owner; repo: Repository; key: string; preview: Preview };
export class RepositoryPicker {
  private choice?: Choice;
  private check(owner: Owner, ticket: string) {
    const c = this.choice;
    if (
      !c ||
      c.preview.ticket !== ticket ||
      c.owner.account !== owner.account ||
      c.owner.provider !== owner.provider ||
      c.owner.session !== owner.session
    )
      throw Error("This preview expired. Choose the repository again.");
    return c;
  }
  async choose(owner: Owner, folder: string, prior?: RepositoryContext) {
    const repo = await inspect(folder);
    const key = await repositoryIdentity(repo.root);
    if (prior && (prior.identity !== key || prior.root !== repo.root))
      throw Error("Start a new session to explore another repository.");
    return this.prepare(owner, repo, key, repo.branches[0]);
  }
  async preview(owner: Owner, ticket: string, ref: string) {
    const { repo, key } = this.check(owner, ticket);
    if ((await repositoryIdentity(repo.root)) !== key)
      throw Error("Repository changed. Choose it again.");
    let base = repo.branches.find(
      (b) => "branch:" + b.name === ref || b.sha === ref,
    );
    if (!base) {
      if (!/^[a-f0-9]{7,64}$/i.test(ref))
        throw Error("Choose a branch or enter a commit ID.");
      const sha = (
        await git(repo.root, ["rev-parse", "--verify", ref + "^{commit}"])
      ).trim();
      base = { name: "Commit", sha };
    }
    return this.prepare(owner, repo, key, base);
  }
  private async prepare(
    owner: Owner,
    repo: Repository,
    key: string,
    base: Repository["branches"][number],
  ) {
    const { root, branches } = repo;
    const current =
      base.sha === (await git(root, ["rev-parse", "HEAD"])).trim();
    const changes: ChangePreview[] = [];
    let skipped = 0,
      bytes = 0;
    if (current) {
      const [tracked, added, entries] = await Promise.all([
        git(root, [
          "diff",
          "--no-ext-diff",
          "--no-textconv",
          "--name-only",
          "--no-renames",
          "-z",
          base.sha,
          "--",
        ]),
        git(root, ["ls-files", "-z", "--others", "--exclude-standard"]),
        manifest({ root, base }),
      ]);
      const names = [
        ...new Set((tracked + "\0" + added).split("\0").filter(Boolean)),
      ];
      for (const name of names) {
        if (!permitted(name) || changes.length >= 100 || bytes >= 2_000_000) {
          skipped++;
          continue;
        }
        try {
          const oid = entries.get(name);
          const before = oid ? await blob({ root }, oid) : null;
          const after = await localText(root, name);
          if (before === after) continue;
          const size =
            Buffer.byteLength(before ?? "") + Buffer.byteLength(after ?? "");
          if (bytes + size > 2_000_000) {
            skipped++;
            continue;
          }
          bytes += size;
          changes.push({ path: name, before, after });
        } catch {
          skipped++;
        }
      }
    }
    const preview = {
      ticket: randomUUID(),
      name: path.basename(root),
      branches,
      base,
      current,
      changes,
      skipped,
    };
    this.choice = { owner, repo, key, preview };
    return preview;
  }
  take(owner: Owner, ticket: string, paths: string[]): RepositoryContext {
    const { repo, key, preview } = this.check(owner, ticket);
    if (!Array.isArray(paths) || new Set(paths).size !== paths.length)
      throw Error("Invalid selection.");
    const files = paths.map((name) => {
      const edit = preview.changes.find((c) => c.path === name);
      if (!edit) throw Error("Choose only previewed edits.");
      return { path: name, text: edit.after };
    });
    if (Buffer.byteLength(JSON.stringify(files)) > 512000)
      throw Error("Select fewer changes (512 KB maximum).");
    this.choice = undefined;
    return {
      root: repo.root,
      identity: key,
      info: {
        name: preview.name,
        base: preview.base,
        edits: paths,
        version: randomUUID(),
      },
      files,
    };
  }
}

export interface CodeReader {
  paths: string[];
  checkoutChanged: boolean;
  read(name: string): Promise<string>;
  search(
    term: string,
    signal: AbortSignal,
  ): Promise<{ matches: { path: string; line: number }[]; limited: boolean }>;
}
export async function reader(context: RepositoryContext): Promise<CodeReader> {
  await verifyRepository(context);
  const { root, info, files } = context;
  const entries = await manifest({ root, base: info.base });
  const checkoutChanged =
    (await git(root, ["rev-parse", "--verify", "HEAD"])).trim() !==
    info.base.sha;
  const overrides = new Map(files.map((f) => [f.path, f.text]));
  for (const [name, text] of overrides) {
    if (text === null) entries.delete(name);
    else entries.set(name, "");
  }
  const paths = [...entries.keys()];
  return {
    paths,
    checkoutChanged,
    async read(name) {
      if (!entries.has(name)) throw Error("File unavailable");
      return overrides.get(name) ?? (await blob({ root }, entries.get(name)!));
    },
    async search(term, signal) {
      if (!term.trim() || term.length > 120 || /[\r\n\0]/.test(term))
        throw Error("Choose a short search phrase.");
      const matches: { path: string; line: number }[] = [];
      for (const [name, text] of overrides) {
        text?.split("\n").forEach((line, i) => {
          if (
            matches.length < 41 &&
            line.toLowerCase().includes(term.toLowerCase())
          )
            matches.push({ path: name, line: i + 1 });
        });
      }
      signal.throwIfAborted();
      // No local index or working files. Filter paths before returning any
      // matches. The caller must request permitted excerpts separately.
      const result = await git(
        root,
        ["grep", "-InizF", "--no-textconv", "-e", term, info.base.sha, "--"],
        {},
        signal,
      );
      signal.throwIfAborted();
      for (const row of result.split("\n")) {
        const [key, n] = row.split("\0");
        const name = key.slice(info.base.sha.length + 1);
        if (
          !key.startsWith(info.base.sha + ":") ||
          !entries.has(name) ||
          overrides.has(name) ||
          !Number(n)
        )
          continue;
        matches.push({ path: name, line: Number(n) });
        if (matches.length > 40) break;
      }
      return { matches: matches.slice(0, 40), limited: matches.length > 40 };
    },
  };
}
