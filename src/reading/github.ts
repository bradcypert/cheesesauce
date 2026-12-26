import { GitHubAuthor } from "./github-author";
import { failedLog } from "../delivery/github";
import { githubApi, type Api } from "../issues/github";
import { permitted } from "../tasks/git";
import { parsePatch, type FileDiff } from "../review/diff";
import type { ReviewHost, Snapshot } from "./host";
import type { PullData, PullKey, Outgoing, Receipt } from "./types";
type Raw = {
  number: number;
  title: string;
  state: string;
  body?: string;
  user: { login: string };
  head: { sha: string; ref: string; repo?: { id: number } | null };
  base: { sha: string; ref: string; repo: { id: number; full_name: string } };
  changed_files: number;
};
type File = {
  filename: string;
  previous_filename?: string;
  patch?: string;
  status: string;
  additions: number;
  deletions: number;
};
const sha = (s: string) => typeof s === "string" && /^[a-f0-9]{40}$/.test(s);
function root(k: PullKey) {
  if (
    k.host !== "github" ||
    !/^[-\w]+\/[-\w.]+$/.test(k.repository) ||
    /\/\.{1,2}$/.test(k.repository) ||
    !Number.isSafeInteger(k.number) ||
    k.number < 1
  )
    throw Error("Invalid review destination.");
  return "repos/" + k.repository;
}
function fileDiff(f: File): FileDiff {
  const path = f.filename,
    oldPath = f.previous_filename ?? path;
  const allowed = permitted(path) && permitted(oldPath);
  const rows =
    allowed && f.patch
      ? (parsePatch("diff --git a/file b/file\n" + f.patch)[0]?.rows ?? [])
      : [];
  const complete =
    rows.filter((r) => r.kind === "add").length === f.additions &&
    rows.filter((r) => r.kind === "del").length === f.deletions;
  return {
    path,
    oldPath,
    rows,
    added: f.additions,
    removed: f.deletions,
    note: !allowed
      ? "Restricted file · contents excluded"
      : !f.patch
        ? "No text patch · " + f.status
        : !complete
          ? "Incomplete patch · check GitHub"
          : "",
  };
}
type RemoteReview = {
  id: number;
  user: { id: number; login: string };
  commit_id: string;
  html_url: string;
  state: string;
  body?: string;
  submitted_at?: string;
};
const events = {
  comment: "COMMENT",
  approve: "APPROVE",
  changes: "REQUEST_CHANGES",
};
const states = {
  comment: "COMMENTED",
  approve: "APPROVED",
  changes: "CHANGES_REQUESTED",
};
function inline({ point: p, text }: Outgoing["comments"][number]) {
  const side = p.side === "old" ? "LEFT" : "RIGHT";
  return {
    path: p.path,
    body: text,
    line: p.last,
    side,
    ...(p.last > p.line ? { start_line: p.line, start_side: side } : {}),
  };
}
function receipt(
  k: PullKey,
  review: Outgoing,
  r: RemoteReview,
): Receipt | undefined {
  if (
    !Number.isSafeInteger(r?.id) ||
    r.id < 1 ||
    !r.user?.login ||
    String(r.user.id) !== k.account ||
    r.commit_id !== review.head ||
    r.state !== states[review.verdict] ||
    (r.body ?? "").replaceAll("\r\n", "\n") !== review.summary ||
    r.html_url?.toLowerCase() !==
      (
        "https://github.com/" +
        k.repository +
        "/pull/" +
        k.number +
        "#pullrequestreview-" +
        r.id
      ).toLowerCase()
  )
    return;
  return {
    id: r.id,
    head: review.head,
    verdict: review.verdict,
    login: r.user.login,
    url: r.html_url,
    at: Date.parse(r.submitted_at ?? "") || Date.now(),
  };
}
export class GitHubReviews implements ReviewHost {
  get publication() {
    return this;
  }
  readonly authors: GitHubAuthor;
  constructor(private api: Api = githubApi) {
    this.authors = new GitHubAuthor(api, (repo, job) =>
      failedLog(repo, job, {
        ...process.env,
        GH_PROMPT_DISABLED: "1",
        GH_DEBUG: "",
        GH_NO_UPDATE_NOTIFIER: "1",
      }),
    );
  }
  private async current(k: PullKey) {
    const repo = root(k);
    const [actor, p] = await Promise.all([
      this.api("user") as Promise<{ id: number; login: string }>,
      this.api(repo + "/pulls/" + k.number) as Promise<Raw>,
    ]);
    if (
      !actor.id ||
      String(actor.id) !== k.account ||
      p.number !== k.number ||
      !p.base?.repo?.id ||
      String(p.base.repo.id) !== k.repositoryId ||
      p.base.repo.full_name.toLowerCase() !== k.repository.toLowerCase() ||
      !sha(p.head?.sha) ||
      !sha(p.base.sha)
    )
      throw Error("Check your GitHub account and repository access.");
    if (p.state !== "open")
      throw Error(
        "This pull request has closed. Open it on GitHub for the final review.",
      );
    return { ...p, login: actor.login };
  }
  async status(k: PullKey) {
    const p = await this.current(k);
    return {
      head: p.head.sha,
      base: p.base.sha,
      title: p.title,
      login: p.login,
    };
  }
  private async pages<T>(url: string) {
    const all: T[] = [];
    for (let page = 1; page <= 10; page++) {
      const rows = await this.api(url + "?per_page=100&page=" + page);
      if (!Array.isArray(rows)) throw Error("Could not verify GitHub reviews.");
      all.push(...rows);
      if (rows.length < 100) return all;
    }
    throw Error("Too many reviews to verify safely. Review on GitHub.");
  }
  private reviews(k: PullKey) {
    return root(k) + "/pulls/" + k.number + "/reviews";
  }
  async inspect(data: PullData) {
    const reviews = await this.pages<RemoteReview>(this.reviews(data.key));
    const p = await this.current(data.key);
    if (p.head.sha !== data.head || p.base.sha !== data.base || !p.login)
      throw Error(
        "The account or comparison changed. Refresh before submitting.",
      );
    if (p.login.toLowerCase() === p.user.login.toLowerCase())
      throw Error("Use GitHub to review your own pull request.");
    const own = reviews.filter((r) => String(r.user?.id) === data.key.account);
    if (own.some((r) => r.state === "PENDING"))
      throw Error(
        "You have a pending review on GitHub. Finish or discard it there first. Your desktop drafts are safe.",
      );
    return { login: p.login, existing: own.map((r) => r.id) };
  }
  async publish(data: PullData, review: Outgoing, login: string) {
    const r = (await this.api(this.reviews(data.key), "POST", {
      commit_id: review.head,
      event: events[review.verdict],
      ...(review.summary ? { body: review.summary } : {}),
      ...(review.comments.length
        ? { comments: review.comments.map(inline) }
        : {}),
    })) as RemoteReview;
    const result = receipt(data.key, review, r);
    if (!result || result.login !== login)
      throw Error("Unexpected review response.");
    return result;
  }
  async recover(k: PullKey, review: Outgoing, existing: number[]) {
    await this.current(k);
    const url = this.reviews(k);
    const rows = await this.pages<RemoteReview>(url);
    const hits = rows.filter(
      (r) => !existing.includes(r.id) && receipt(k, review, r),
    );
    if (hits.length !== 1) return;
    const r = hits[0];
    type Comment = {
      body: string;
      path: string;
      line?: number;
      original_line?: number;
      side: string;
      start_line?: number;
      original_start_line?: number;
      start_side?: string;
    };
    const remote = await this.pages<Comment>(url + "/" + r.id + "/comments");
    if (remote.length !== review.comments.length) return;
    for (const comment of review.comments) {
      const expected = inline(comment);
      const i = remote.findIndex(
        (c) =>
          c.path === expected.path &&
          c.side === expected.side &&
          (c.original_line ?? c.line) === expected.line &&
          (c.original_start_line ?? c.start_line ?? undefined) ===
            expected.start_line &&
          (!expected.start_line || c.start_side === expected.start_side) &&
          c.body.replaceAll("\r\n", "\n") === expected.body,
      );
      if (i === -1) return;
      remote.splice(i, 1);
    }
    await this.current(k);
    return receipt(k, review, r);
  }
  async since(data: PullData, previous: string) {
    if (!sha(previous) || previous === data.head)
      throw Error("No newer commit to compare.");
    await this.verify(data);
    const diff = (await this.api(
      root(data.key) +
        "/compare/" +
        previous +
        "..." +
        data.head +
        "?per_page=1",
    )) as { merge_base_commit?: { sha: string }; files?: File[] };
    if (diff.merge_base_commit?.sha !== previous || !Array.isArray(diff.files))
      throw Error(
        "History has diverged or the reviewed commit is unavailable. Use the full comparison. Earlier feedback is preserved.",
      );
    const warnings: string[] = [];
    if (diff.files.length >= 300)
      warnings.push("GitHub may have limited this comparison to 300 files.");
    const files = diff.files.map(fileDiff);
    if (files.some((f) => f.note))
      warnings.push("Some patches are incomplete. Check the file notices.");
    await this.verify(data);
    return { ...data, mergeBase: previous, files, warnings };
  }
  async verify(data: PullData) {
    const latest = await this.current(data.key);
    if (latest.head.sha !== data.head || latest.base.sha !== data.base)
      throw Error(
        "The pull request changed. Refresh to review the new comparison.",
      );
  }
  async open(key: PullKey): Promise<PullData> {
    const p = await this.current(key),
      repo = root(key),
      pr = repo + "/pulls/" + p.number;
    const head = p.head.sha,
      base = p.base.sha;
    const warnings: string[] = [];
    const pages = async <T>(url: string, name: string, field?: string) => {
      const rows: T[] = [];
      let bytes = 0;
      for (let i = 1; i <= 10; i++) {
        try {
          const response = await this.api(url + "?per_page=100&page=" + i);
          const batch = field
            ? (response as Record<string, unknown>)[field]
            : response;
          if (!Array.isArray(batch)) throw Error();
          bytes += Buffer.byteLength(JSON.stringify(batch));
          if (bytes > 16_000_000) {
            warnings.push(
              name +
                " exceeded the download limit. Check GitHub for missing items.",
            );
            return rows;
          }
          rows.push(...batch);
          if (batch.length < 100) return rows;
        } catch {
          warnings.push(name + " incomplete. Check GitHub for missing items.");
          return rows;
        }
      }
      warnings.push(name + " limited to 1,000 results.");
      return rows;
    };
    type Note = {
      user?: { login: string };
      body?: string;
      path?: string;
      line?: number;
      commit_id?: string;
      state?: string;
    };
    const [comparison, changes, reviews, inline, comments, checks] =
      await Promise.all([
        this.api(
          repo + "/compare/" + base + "..." + head + "?per_page=1",
        ) as Promise<{ merge_base_commit: { sha: string } }>,
        pages<File>(pr + "/files", "Files"),
        pages<Note>(pr + "/reviews", "Reviews"),
        pages<Note>(pr + "/comments", "Inline comments"),
        pages<Note>(repo + "/issues/" + p.number + "/comments", "Discussion"),
        pages<{ name: string; status: string; conclusion?: string }>(
          repo + "/commits/" + head + "/check-runs",
          "Checks",
          "check_runs",
        ),
      ]);
    const mergeBase = comparison.merge_base_commit?.sha;
    if (!sha(mergeBase)) throw Error("Could not verify the starting commit.");
    const files: FileDiff[] = [];
    let bytes = 0;
    const names = new Set<string>();
    for (const f of changes) {
      if (!f?.filename || names.has(f.filename)) continue;
      names.add(f.filename);
      bytes += Buffer.byteLength(f.patch ?? "");
      if (bytes > 8_000_000) {
        warnings.push("Large diff. Only the first 8 MB are shown.");
        break;
      }
      files.push(fileDiff(f));
    }
    if (files.length !== p.changed_files)
      warnings.push(
        "Showing " +
          files.length +
          " of " +
          p.changed_files +
          " changed files.",
      );
    if (files.some((f) => f.note))
      warnings.push(
        "Some files have no complete text diff. Inspect the file notices.",
      );
    const data: PullData = {
      key,
      head,
      base,
      mergeBase,
      title: p.title,
      body: p.body?.slice(0, 12000) ?? "",
      author: p.user.login,
      headRepositoryId: p.head.repo?.id ? String(p.head.repo.id) : undefined,
      branch: p.head.ref,
      target: p.base.ref,
      files,
      warnings,
      checks: checks.map((c) => ({
        name: c.name,
        status: c.conclusion ?? c.status,
      })),
      discussion: [...reviews, ...inline, ...comments]
        .filter((n) => n.body || n.state)
        .map((n) => ({
          author: n.user?.login ?? "unknown",
          text: [n.state, n.body?.slice(0, 4000)].filter(Boolean).join(" · "),
          path: n.path,
          line: n.commit_id === head ? n.line : undefined,
        })),
    };
    if (p.login && p.user.login.toLowerCase() === p.login.toLowerCase()) {
      data.mine = true;
      try {
        data.authorDetails = await this.authors.details(data);
      } catch {
        data.warnings.push(
          "Author feedback unavailable. Check GitHub access and refresh.",
        );
      }
    }
    await this.verify(data);
    return data;
  }
  sources(data: PullData) {
    const snapshot = (id: string): Snapshot => {
      const repo = root(data.key);
      type Tree = {
        sha: string;
        tree: { mode: string; path: string; sha: string; size: number }[];
        truncated: boolean;
      };
      let cached: Promise<Tree> | undefined;
      const load = async () => {
        const commit = (await this.api(repo + "/git/commits/" + id)) as {
          sha: string;
          tree: { sha: string };
        };
        if (commit.sha !== id || !sha(commit.tree?.sha))
          throw Error("Cannot verify this commit.");
        const listing = (await this.api(
          repo + "/git/trees/" + commit.tree.sha + "?recursive=1",
        )) as Tree;
        if (listing.sha !== commit.tree.sha || !Array.isArray(listing.tree))
          throw Error("Cannot verify the reviewed source.");
        return listing;
      };
      const tree = () =>
        (cached ??= load().catch((e) => {
          cached = undefined;
          throw e;
        }));
      const eligible = (e: Tree["tree"][number]) =>
        /^100(644|755)$/.test(e.mode) &&
        sha(e.sha) &&
        e.size <= 256000 &&
        permitted(e.path);
      return {
        async list() {
          const t = await tree();
          return {
            paths: t.tree.filter(eligible).map((e) => e.path),
            limited: !!t.truncated,
          };
        },
        read: async (path) => {
          const entry = (await tree()).tree.find(
            (e) => e.path === path && eligible(e),
          );
          if (!entry)
            throw Error("File is unavailable or excluded from this snapshot.");
          const blob = (await this.api(repo + "/git/blobs/" + entry.sha)) as {
            encoding: string;
            sha: string;
            content: string;
          };
          if (blob.sha !== entry.sha || blob.encoding !== "base64")
            throw Error("Could not verify file contents.");
          const bytes = Buffer.from(blob.content, "base64");
          if (bytes.length !== entry.size || bytes.includes(0))
            throw Error("Only complete text files can be opened.");
          return new TextDecoder("utf8", { fatal: true }).decode(bytes);
        },
      };
    };
    return { old: snapshot(data.mergeBase), next: snapshot(data.head) };
  }
}
