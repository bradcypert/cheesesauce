import { execFile } from "node:child_process";
import {
  profileApi,
  cliEnvironment,
  githubBinary,
  type Api,
} from "../issues/github";
import type { CodeHost, Target } from "./host";
import type { Pull, Signal } from "./types";
import { pushCommit } from "./git";

type RawPull = {
  number: number;
  state: string;
  draft: boolean;
  head: { ref: string; sha: string; repo: { full_name: string } | null };
  base: { ref: string };
};
type Note = {
  id: number;
  user?: { login: string };
  body: string;
  path?: string;
  line?: number;
  original_line?: number;
  state?: string;
};
type Check = {
  id: number;
  app?: { slug: string };
  details_url?: string;
  name: string;
  conclusion?: string;
  output?: {
    title?: string;
    summary?: string;
    text?: string;
    annotations_count: number;
  };
};
type Status = {
  id: number;
  context: string;
  state: string;
  description: string;
};
type Annotation = { path: string; start_line: number; message: string };
const root = (t: Target) => "repos/" + t.repository;
function pull(t: Target, p: RawPull): Pull {
  if (
    !Number.isSafeInteger(p.number) ||
    p.state !== "open" ||
    p.base.ref !== t.base ||
    p.head.ref !== t.branch ||
    p.head.repo?.full_name.toLowerCase() !== t.repository.toLowerCase()
  )
    throw Error(
      "The pull request is closed or its destination changed. Check GitHub.",
    );
  return {
    number: p.number,
    url: "https://github.com/" + t.repository + "/pull/" + p.number,
  };
}
function clean(text: string) {
  return text
    .replace(/\x1b\[[0-9;]*m/g, "")
    .replace(
      /\b(?:gh[pousr]_|github_pat_|sk-(?:proj-)?|lin_api_)[\w-]{20,}|(?:authorization|api[_-]?key|password|access[_-]?token|secret)\s*[:=]\s*[^\r\n]+/gi,
      "[redacted]",
    )
    .trim()
    .slice(0, 8000);
}
function failedLog(repository: string, job: string): Promise<string> {
  return new Promise((resolve) => {
    execFile(
      githubBinary(),
      [
        "run",
        "view",
        "--job",
        job,
        "--log-failed",
        "--repo",
        "github.com/" + repository,
      ],
      {
        windowsHide: true,
        timeout: 20000,
        maxBuffer: 4 * 1024 * 1024,
        encoding: "utf8",
        env: cliEnvironment(),
      },
      (err, stdout) =>
        resolve(err ? "Failed step log unavailable." : stdout.slice(-4500)),
    );
  });
}
export class GitHubHost implements CodeHost {
  constructor(
    private external: (url: string) => Promise<void>,
    private api: Api = profileApi,
    private log = failedLog,
  ) {}
  private async pages<T>(path: string, field?: string) {
    const rows: T[] = [];
    for (let page = 1; page <= 10; page++) {
      const data = await this.api(
        path + (path.includes("?") ? "&" : "?") + "per_page=100&page=" + page,
      );
      const batch = field ? (data as Record<string, unknown>)[field] : data;
      if (!Array.isArray(batch))
        throw Error("GitHub returned an incomplete list.");
      rows.push(...batch);
      if (batch.length < 100) return rows;
    }
    throw Error("Too many GitHub results. Check the pull request directly.");
  }
  async inspect(t: Target) {
    const path = root(t);
    const actor = (await this.api("user")) as { id: number; login: string };
    const repo = (await this.api(path)) as {
      id: number;
      full_name: string;
      visibility: string;
      archived: boolean;
    };
    if (
      !actor.id ||
      !repo.id ||
      repo.archived ||
      !repo.visibility ||
      repo.full_name.toLowerCase() !== t.repository.toLowerCase()
    )
      throw Error("Check the GitHub account and repository destination.");
    const [base, refs, prs] = await Promise.all([
      this.api(path + "/branches/" + encodeURIComponent(t.base)) as Promise<{
        commit: { sha: string };
      }>,
      this.pages<{ ref: string; object: { sha: string } }>(
        path + "/git/matching-refs/heads/" + t.branch,
      ),
      this.pages<RawPull>(
        path +
          "/pulls?state=all&head=" +
          encodeURIComponent(t.repository.split("/")[0] + ":" + t.branch),
      ),
    ]);
    const baseHead = base.commit.sha;
    if (baseHead !== t.start) {
      const comparison = (await this.api(
        path + "/compare/" + t.start + "..." + baseHead,
      )) as { merge_base_commit: { sha: string } };
      if (comparison.merge_base_commit.sha !== t.start)
        throw Error(
          "The base contains unpublished or divergent commits. Start from a published base branch.",
        );
    }
    const remoteHead = refs.find((r) => r.ref === "refs/heads/" + t.branch)
      ?.object.sha;
    if (prs.length > 1)
      throw Error("Multiple pull requests use this task branch. Check GitHub.");
    const existing = prs[0] ? pull(t, prs[0]) : undefined;
    if (existing && prs[0].head.sha !== remoteHead)
      throw Error("GitHub is updating this pull request. Refresh shortly.");
    return {
      destination: {
        host: "GitHub",
        repository: repo.full_name,
        repositoryId: String(repo.id),
        visibility: repo.visibility,
        account: actor.login + " (" + actor.id + ")",
        base: t.base,
      },
      baseHead,
      remoteHead,
      existing,
    };
  }
  async push(t: Target, folder: string) {
    const gh = githubBinary().replaceAll("\\", "/");
    if (!/^[\w .:/()-]+$/.test(gh))
      throw Error("Unsupported GitHub CLI location.");
    await pushCommit(
      folder,
      t.head,
      t.branch,
      "https://github.com/" + t.repository + ".git",
      '!"' + gh + '" auth git-credential',
    );
  }
  async draft(t: Target, title: string, body: string) {
    const result = (await this.api(root(t) + "/pulls", "POST", {
      head: t.branch,
      base: t.base,
      draft: true,
      title,
      body,
    })) as RawPull;
    if (!result.draft || result.head.sha !== t.head)
      throw Error("Check the pull request on GitHub.");
    return pull(t, result);
  }
  async feedback(t: Target, pr: Pull) {
    const path = root(t),
      number = pr.number,
      commit = path + "/commits/" + t.head;
    const [checks, statuses, reviews, comments, discussion] = await Promise.all(
      [
        this.pages<Check>(commit + "/check-runs?filter=latest", "check_runs"),
        this.pages<Status>(commit + "/status", "statuses"),
        this.pages<Note>(path + "/pulls/" + number + "/reviews"),
        this.pages<Note>(path + "/pulls/" + number + "/comments"),
        this.pages<Note>(path + "/issues/" + number + "/comments"),
      ],
    );
    let passed = 0,
      running = 0,
      skipped = 0;
    const items: Signal[] = [];
    for (const c of checks) {
      if (!c.conclusion) {
        running++;
        continue;
      }
      if (["neutral", "skipped"].includes(c.conclusion)) {
        skipped++;
        continue;
      }
      if (c.conclusion === "success") {
        passed++;
        continue;
      }
      const output = c.output;
      const lines = output?.annotations_count
        ? await this.pages<Annotation>(
            path + "/check-runs/" + c.id + "/annotations",
          )
        : [];
      const job =
        c.app?.slug === "github-actions" &&
        c.details_url?.match(/\/actions\/runs\/\d+\/job\/(\d+)/)?.[1];
      const log = job ? await this.log(t.repository, job) : undefined;
      const text = clean(
        [
          output?.title,
          log,
          ...lines.map((a) => a.path + ":" + a.start_line + " " + a.message),
          output?.summary,
          output?.text,
        ]
          .filter(Boolean)
          .join("\n"),
      );
      items.push({
        id: "check-" + c.id,
        kind: "check",
        title: clean(c.name) + " · " + c.conclusion,
        text: text || "No diagnostic output was reported for this check.",
      });
    }
    for (const s of statuses) {
      if (s.state === "pending") running++;
      else if (s.state === "success") passed++;
      else
        items.push({
          id: "status-" + s.id,
          kind: "check",
          title: clean(s.context) + " · " + s.state,
          text: clean(s.description || "No status description."),
        });
    }
    for (const [source, notes] of [
      ["review", reviews],
      ["inline", comments],
      ["discussion", discussion],
    ] as const)
      for (const n of notes) {
        if (!n.body?.trim() || n.state === "DISMISSED" || n.state === "PENDING")
          continue;
        const author = "@" + (n.user?.login ?? "unknown");
        items.push({
          id: source + "-" + n.id,
          kind: source === "review" ? "review" : "comment",
          title: clean(
            author +
              " · " +
              (n.path
                ? n.path +
                  ":" +
                  (n.line ?? n.original_line ?? "file") +
                  (n.line ? "" : " (original)")
                : (n.state?.toLowerCase().replaceAll("_", " ") ??
                  "conversation")),
          ),
          text: clean(n.body),
          path: n.path,
          line: n.line ?? n.original_line,
        });
      }
    return {
      head: t.head,
      items,
      passed,
      running,
      skipped,
      fetched: Date.now(),
    };
  }
  async open(pr: Pull) {
    if (
      !/^https:\/\/github\.com\/[\w-]+\/[\w.-]+\/pull\/[1-9]\d*$/.test(pr.url)
    )
      throw Error("Invalid pull request URL.");
    await this.external(pr.url);
  }
}
