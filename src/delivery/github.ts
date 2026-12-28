import { GitHubMerges } from "./github-merges";
import { execFile } from "node:child_process";
import {
  profileApi,
  cliEnvironment,
  githubBinary,
  type Api,
} from "../issues/github";
import type { CodeHost, Target } from "./host";
import type { Pull, Signal, Destination, Lifecycle } from "./types";
import { GitHubAuthor } from "../reading/github-author";
import type { PullKey } from "../reading/types";
import { NotFound } from "../issues/tracker";
import { pushCommit, fetchHead } from "./git";

type RawPull = {
  number: number;
  state: string;
  draft: boolean;
  user?: { id: number };
  head: {
    ref: string;
    sha: string;
    repo: { full_name: string; id?: number } | null;
  };
  base: { ref: string; repo?: { id: number } };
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
export function failedLog(
  repository: string,
  job: string,
  env: NodeJS.ProcessEnv = cliEnvironment(),
): Promise<string> {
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
        env,
      },
      (err, stdout) =>
        resolve(
          err ? "Failed step log unavailable." : clean(stdout.slice(-4500)),
        ),
    );
  });
}
export class GitHubHost implements CodeHost {
  get merges() {
    return new GitHubMerges(this.api);
  }
  constructor(
    private external: (url: string) => Promise<void>,
    private api: Api = profileApi,
    private log = failedLog,
  ) {}
  private async pages<T>(
    path: string,
    field?: string,
    incomplete?: (limited: boolean) => void,
  ) {
    const rows: T[] = [];
    // Probe once past ten full pages to distinguish exactly 1,000 from truncation.
    for (let page = 1; page <= 11; page++) {
      try {
        const data = await this.api(
          path + (path.includes("?") ? "&" : "?") + "per_page=100&page=" + page,
        );
        const batch = field ? (data as Record<string, unknown>)[field] : data;
        if (!Array.isArray(batch))
          throw Error("GitHub returned an incomplete list.");
        if (page === 11 && batch.length) break;
        rows.push(...batch);
        if (batch.length < 100) return rows;
      } catch (error) {
        if (!incomplete) throw error;
        incomplete(false);
        return rows;
      }
    }
    if (!incomplete)
      throw Error("Too many GitHub results. Check the pull request directly.");
    incomplete(true);
    return rows;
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
      this.api(path + "/branches/" + encodeURIComponent(t.base)).catch((e) => {
        if (e instanceof NotFound)
          throw Error(
            "Target branch missing on GitHub. Check whether it was deleted or access changed.",
          );
        throw e;
      }) as Promise<{
        commit: { sha: string };
      }>,
      !t.branch
        ? []
        : this.pages<{ ref: string; object: { sha: string } }>(
            path +
              "/git/matching-refs/heads/" +
              t.branch.split("/").map(encodeURIComponent).join("/"),
          ),
      !t.branch
        ? []
        : t.existingPull
          ? this.api(path + "/pulls/" + t.existingPull).then((p) => [
              p as RawPull,
            ])
          : this.pages<RawPull>(
              path +
                "/pulls?state=all&head=" +
                encodeURIComponent(t.repository.split("/")[0] + ":" + t.branch),
            ),
    ]);
    const baseHead = base.commit.sha;
    if (
      t.existingPull &&
      (prs[0]?.number !== t.existingPull ||
        prs[0].user?.id !== actor.id ||
        prs[0].head.repo?.id !== repo.id ||
        prs[0].base.repo?.id !== repo.id ||
        !/^[a-f0-9]{40}$/.test(baseHead))
    )
      throw Error("Check the author, source branch and repository of this PR.");
    if (!t.existingPull && baseHead !== t.start) {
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
    if (existing && (!remoteHead || prs[0].head.sha !== remoteHead))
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
  author(key: PullKey, head: string, base: string) {
    return new GitHubAuthor(this.api, this.log).details({ key, head, base });
  }
  private helper() {
    const gh = githubBinary().replaceAll("\\", "/");
    if (!/^[\w .:/()-]+$/.test(gh))
      throw Error("Unsupported GitHub CLI location.");
    return '!"' + gh + '" auth git-credential';
  }
  async fetchHead(t: Target, folder: string) {
    await fetchHead(
      folder,
      t.head,
      t.branch,
      "https://github.com/" + t.repository + ".git",
      this.helper(),
    );
  }
  async push(t: Target, folder: string) {
    if (t.existingPull && !t.expected)
      throw Error("Verify the published PR commit before pushing.");
    await pushCommit(
      folder,
      t.head,
      t.branch,
      "https://github.com/" + t.repository + ".git",
      this.helper(),
      t.expected,
    );
  }
  async draft(t: Target, title: string, body: string) {
    if (t.existingPull) throw Error("This task already has a pull request.");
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
    const warnings = new Set<string>();
    const read = <T>(label: string, url: string, field?: string) =>
      this.pages<T>(url, field, (limited) => {
        warnings.add(
          limited
            ? label + " limited to the first 1,000 results."
            : label + " could not be fully loaded.",
        );
      });
    const [checks, statuses, reviews, comments, discussion] = await Promise.all(
      [
        read<Check>(
          "Checks",
          commit + "/check-runs?filter=latest",
          "check_runs",
        ),
        read<Status>("Commit statuses", commit + "/status", "statuses"),
        read<Note>("Reviews", path + "/pulls/" + number + "/reviews"),
        read<Note>("Inline comments", path + "/pulls/" + number + "/comments"),
        read<Note>("Discussion", path + "/issues/" + number + "/comments"),
      ],
    );
    let passed = 0,
      running = 0,
      skipped = 0;
    const items: Signal[] = [];
    for (const c of checks) {
      if (!c || !Number.isSafeInteger(c.id)) {
        warnings.add("Some checks could not be read.");
        continue;
      }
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
        ? await read<Annotation>(
            "Check annotations",
            path + "/check-runs/" + c.id + "/annotations",
          )
        : [];
      const job =
        c.app?.slug === "github-actions" &&
        c.details_url?.match(/\/actions\/runs\/\d+\/job\/(\d+)/)?.[1];
      const log = job
        ? await this.log(t.repository, job).catch(
            () => "Failed step log unavailable.",
          )
        : undefined;
      const text = clean(
        [
          output?.title,
          log,
          ...lines
            .filter(Boolean)
            .map((a) => a.path + ":" + a.start_line + " " + a.message),
          output?.summary,
          output?.text,
        ]
          .filter(Boolean)
          .join("\n"),
      );
      items.push({
        id: "check-" + c.id,
        kind: "check",
        title: clean(c.name || "Check") + " · " + c.conclusion,
        text: text || "No diagnostic output was reported for this check.",
      });
    }
    for (const s of statuses) {
      if (!s || !Number.isSafeInteger(s.id)) {
        warnings.add("Some commit statuses could not be read.");
        continue;
      }
      if (s.state === "pending") running++;
      else if (s.state === "success") passed++;
      else
        items.push({
          id: "status-" + s.id,
          kind: "check",
          title: clean(s.context || "Status") + " · " + s.state,
          text: clean(s.description || "No status description."),
        });
    }
    for (const [source, notes] of [
      ["review", reviews],
      ["inline", comments],
      ["discussion", discussion],
    ] as const)
      for (const n of notes) {
        if (
          !n ||
          !Number.isSafeInteger(n.id) ||
          (n.body != null && typeof n.body !== "string")
        ) {
          warnings.add("Some review comments could not be read.");
          continue;
        }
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
      warnings: [...warnings].sort(),
      fetched: Date.now(),
    };
  }
  async lifecycle(
    d: Destination,
    pr: Pull,
    branch: string,
  ): Promise<Lifecycle> {
    const path = "repos/" + d.repository;
    const p = (await this.api(path + "/pulls/" + pr.number)) as RawPull & {
      base: { repo: { id: number } };
      merged: boolean;
      merged_at: string | null;
      merge_commit_sha: string | null;
      merged_by?: { login: string };
    };
    if (
      p.number !== pr.number ||
      String(p.base.repo.id) !== d.repositoryId ||
      p.base.ref !== d.base ||
      p.head.ref !== branch ||
      !["open", "closed"].includes(p.state) ||
      typeof p.merged !== "boolean"
    )
      throw Error("GitHub could not verify the linked pull request.");
    const result: Lifecycle = {
      checked: Date.now(),
      stage: p.merged
        ? "merged"
        : p.state === "closed"
          ? "closed"
          : p.draft
            ? "draft"
            : "open",
      head: p.head.sha,
    };
    if (!p.merged) return result;
    result.mergedAt = p.merged_at ?? undefined;
    result.mergedBy = p.merged_by?.login;
    const sha = p.merge_commit_sha;
    if (!sha || !/^[a-f0-9]{40}$/.test(sha))
      return { ...result, incomplete: true };
    result.mergeSha = sha;
    // Prefer a stable release. A publication date or a shared base branch alone
    // does not prove that a release contains the merge.
    type Release = {
      tag_name: string;
      published_at: string;
      draft: boolean;
      prerelease: boolean;
    };
    let releases: Release[];
    try {
      releases = (await this.pages<Release>(path + "/releases"))
        .filter(
          (r) =>
            !r.draft &&
            r.published_at &&
            (!p.merged_at ||
              Date.parse(r.published_at) >= Date.parse(p.merged_at)),
        )
        .sort(
          (a, b) =>
            Number(a.prerelease) - Number(b.prerelease) ||
            Date.parse(b.published_at) - Date.parse(a.published_at),
        );
    } catch {
      return { ...result, incomplete: true };
    }
    type ObjectRef = { sha: string; type: string };
    for (const r of releases.slice(0, 12)) {
      try {
        const tag = encodeURIComponent(r.tag_name);
        let { object } = (await this.api(path + "/git/ref/tags/" + tag)) as {
          object: ObjectRef;
        };
        for (let n = 0; n < 4 && object.type === "tag"; n++)
          object = (
            (await this.api(path + "/git/tags/" + object.sha)) as {
              object: ObjectRef;
            }
          ).object;
        if (object.type !== "commit" || !/^[a-f0-9]{40}$/.test(object.sha))
          throw Error("Unverified tag");
        if (object.sha !== sha) {
          const comparison = (await this.api(
            path + "/compare/" + sha + "..." + object.sha + "?per_page=1",
          )) as { merge_base_commit: { sha: string } };
          if (comparison.merge_base_commit.sha !== sha) continue;
        }
        return {
          ...result,
          release: {
            tag: r.tag_name,
            publishedAt: r.published_at,
            prerelease: r.prerelease,
          },
        };
      } catch {
        result.incomplete = true;
      }
    }
    if (releases.length > 12) result.incomplete = true;
    return result;
  }
  async openRelease(d: Destination, tag: string) {
    if (
      !/^[\w-]+\/[\w.-]+$/.test(d.repository) ||
      !tag ||
      tag === "." ||
      tag === ".."
    )
      throw Error("Invalid release link.");
    await this.external(
      "https://github.com/" +
        d.repository +
        "/releases/tag/" +
        encodeURIComponent(tag),
    );
  }
  async open(pr: Pull) {
    if (
      !/^https:\/\/github\.com\/[\w-]+\/[\w.-]+\/pull\/[1-9]\d*$/.test(pr.url)
    )
      throw Error("Invalid pull request URL.");
    await this.external(pr.url);
  }
}
