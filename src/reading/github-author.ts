import type { Api } from "../issues/github";
import type { Identity } from "../issues/types";
import type { Incoming } from "../workspace/model";
import type { IncomingPage } from "../workspace/discovery";
import type { AuthorHost } from "./host";
import type {
  AuthorCheck,
  AuthorDetails,
  AuthorSummary,
  PullData,
  PullKey,
  ReviewThread,
} from "./types";

type Connection<T> = { totalCount: number; nodes: T[] };
type Context = {
  id?: string;
  name?: string;
  context?: string;
  conclusion?: string;
  status?: string;
  state?: string;
  isRequired?: boolean;
  summary?: string;
  text?: string;
  description?: string;
  detailsUrl?: string;
};
type Thread = {
  id: string;
  path: string;
  line?: number;
  diffSide: string;
  isResolved: boolean;
  isOutdated: boolean;
  comments: Connection<{
    fullDatabaseId: string;
    author?: { login: string };
    viewerDidAuthor: boolean;
    body: string;
    updatedAt: string;
  }>;
};
type Pull = {
  title: string;
  number: number;
  state: string;
  viewerDidAuthor: boolean;
  headRefOid: string;
  baseRefOid: string;
  updatedAt: string;
  repository: {
    databaseId: number;
    nameWithOwner: string;
    isPrivate: boolean;
    isArchived: boolean;
  };
  isDraft: boolean;
  mergeable: string;
  mergeStateStatus: string;
  reviewDecision?: string;
  reviewThreads: Connection<Thread>;
  commits: {
    nodes: {
      commit: {
        oid: string;
        statusCheckRollup?: { contexts: Connection<Context> };
      };
    }[];
  };
};
type Viewer = {
  login: string;
  databaseId: number;
  pullRequests: Connection<Pull> & {
    pageInfo: { hasNextPage: boolean; endCursor?: string };
  };
};
const fields = (detail: boolean) => `
 title number state viewerDidAuthor headRefOid baseRefOid updatedAt
 repository {databaseId nameWithOwner isPrivate isArchived}
 isDraft mergeable mergeStateStatus reviewDecision
 commits(last:1){nodes{commit{oid statusCheckRollup{contexts(first:100){totalCount nodes{
   ... on CheckRun {id name status conclusion ${detail ? "isRequired(pullRequestNumber:$number) detailsUrl summary text" : ""}}
   ... on StatusContext {id context state ${detail ? "isRequired(pullRequestNumber:$number) description" : ""}}
 }}}}}}
 reviewThreads(first:${detail ? 100 : 40}){totalCount nodes{id path line diffSide isResolved isOutdated
   comments(last:${detail ? 50 : 1}){totalCount nodes{viewerDidAuthor updatedAt ${detail ? "fullDatabaseId author{login} body" : ""}}}
 }}`;
const list = `query MyPulls($after:String){viewer{login databaseId pullRequests(first:15,after:$after,states:[OPEN],orderBy:{field:UPDATED_AT,direction:DESC}){pageInfo{hasNextPage endCursor} nodes{${fields(false)}}}}}`;
const single = `query AuthorPull($owner:String!,$repo:String!,$number:Int!){viewer{login databaseId} repository(owner:$owner,name:$repo){pullRequest(number:$number){${fields(true)}}}}`;
async function query(
  api: Api,
  query: string,
  variables: Record<string, unknown>,
) {
  const r = (await api("graphql", "POST", { query, variables })) as {
    data?: { viewer: Viewer; repository?: { pullRequest: Pull } };
    errors?: unknown[];
  };
  if (!r?.data?.viewer?.databaseId || !r.data.viewer.login || r.errors?.length)
    throw Error("Could not verify GitHub pull request data.");
  return r.data;
}
function keyOf(p: Pull, v: Viewer): PullKey {
  if (
    !p?.viewerDidAuthor ||
    p.state !== "OPEN" ||
    !p.repository?.databaseId ||
    !/^[-\w]+\/[-\w.]+$/.test(p.repository.nameWithOwner) ||
    !Number.isSafeInteger(p.number) ||
    p.number < 1 ||
    !/^[a-f0-9]{40}$/.test(p.headRefOid) ||
    !/^[a-f0-9]{40}$/.test(p.baseRefOid)
  )
    throw Error("Check the PR author, state and repository access.");
  return {
    host: "github",
    repository: p.repository.nameWithOwner,
    repositoryId: String(p.repository.databaseId),
    number: p.number,
    account: String(v.databaseId),
  };
}
function checksFor(p: Pull, warnings: string[]): AuthorCheck[] {
  const commit = p.commits?.nodes[0]?.commit;
  if (commit?.oid !== p.headRefOid) {
    warnings.push("Checks for this commit are unavailable.");
    return [];
  }
  const items = commit.statusCheckRollup?.contexts;
  if (!items || !items.totalCount) {
    warnings.push("Waiting for CI · No results reported.");
    return [];
  }
  if (items.totalCount > items.nodes.length)
    warnings.push("Only the first 100 checks are shown.");
  return items.nodes
    .map((c) => {
      const status = c.conclusion ?? c.state ?? c.status ?? "UNKNOWN";
      const failed = [
        "FAILURE",
        "ERROR",
        "TIMED_OUT",
        "CANCELLED",
        "ACTION_REQUIRED",
        "STARTUP_FAILURE",
        "STALE",
      ].includes(status);
      const pending = [
        "PENDING",
        "IN_PROGRESS",
        "WAITING",
        "QUEUED",
        "REQUESTED",
        "EXPECTED",
      ].includes(status);
      const prefix =
        "https://github.com/" + p.repository.nameWithOwner + "/actions/runs/";
      const job = c.detailsUrl?.startsWith(prefix)
        ? c.detailsUrl
            .slice(prefix.length)
            .match(/^\d+\/job\/(\d+)(?:[?#].*)?$/)?.[1]
        : undefined;
      return {
        id: c.id,
        name: c.name ?? c.context ?? "Check",
        status,
        failed,
        pending,
        required: c.isRequired,
        job,
        details: [c.description, c.summary, c.text]
          .filter(Boolean)
          .join("\n")
          .slice(0, 6000),
      };
    })
    .sort(
      (a, b) =>
        Number(b.failed) - Number(a.failed) ||
        Number(b.pending) - Number(a.pending),
    );
}
function inspect(p: Pull, viewer: Viewer, detail: boolean): AuthorDetails {
  const warnings: string[] = [],
    blockers: string[] = [];
  const checks = checksFor(p, warnings);
  if (p.mergeable === "CONFLICTING" || p.mergeStateStatus === "DIRTY")
    blockers.push("Merge conflicts");
  if (p.mergeStateStatus === "BEHIND") warnings.push("Branch behind base.");
  if (
    !p.mergeStateStatus ||
    p.mergeStateStatus === "UNKNOWN" ||
    p.mergeable === "UNKNOWN"
  )
    warnings.push("Merge requirements unknown.");
  if (checks.some((c) => c.failed && c.required))
    blockers.push("Required check failed");
  else if (p.mergeStateStatus === "BLOCKED") blockers.push("Merge blocked");
  const review = (
    {
      CHANGES_REQUESTED: "Changes requested",
      REVIEW_REQUIRED: "Review required",
      APPROVED: "Approved",
    } as Record<string, string>
  )[p.reviewDecision ?? ""];
  const threads: ReviewThread[] = [];
  let unanswered = 0,
    waiting = 0;
  if (
    !p.reviewThreads ||
    p.reviewThreads.totalCount > p.reviewThreads.nodes.length
  )
    warnings.push("Some review threads are missing.");
  for (const t of p.reviewThreads?.nodes ?? []) {
    const latest = t.comments.nodes.at(-1);
    if (!latest || typeof latest.viewerDidAuthor !== "boolean") {
      warnings.push("A thread could not be verified.");
      continue;
    }
    if (!t.isResolved) {
      if (latest.viewerDidAuthor) waiting++;
      else unanswered++;
    }
    if (!detail) continue;
    const incomplete = t.comments.totalCount !== t.comments.nodes.length;
    const comments = t.comments.nodes.map((c) => {
      if (
        !/^[1-9]\d*$/.test(String(c.fullDatabaseId)) ||
        typeof c.body !== "string"
      )
        throw Error("Incomplete thread");
      return {
        id: String(c.fullDatabaseId),
        author: c.author?.login ?? "unknown",
        mine: c.viewerDidAuthor,
        body: c.body,
        updated: c.updatedAt,
      };
    });
    threads.push({
      id: t.id,
      path: t.path,
      line: t.line ?? undefined,
      side: t.diffSide === "LEFT" ? "old" : "next",
      resolved: t.isResolved,
      outdated: t.isOutdated,
      incomplete,
      comments,
    });
  }
  const rank = (t: ReviewThread) =>
    t.resolved ? 2 : t.comments.at(-1)?.mine ? 1 : 0;
  threads.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      b.comments.at(-1)!.updated.localeCompare(a.comments.at(-1)!.updated),
  );
  const summary: AuthorSummary = {
    draft: p.isDraft,
    review,
    blockers,
    failed: checks.filter((c) => c.failed).map((c) => c.name),
    running: checks.filter((c) => c.pending).length,
    unanswered,
    waiting,
    warnings: [...new Set(warnings)],
  };
  const commit = p.commits?.nodes[0]?.commit,
    contexts = commit?.statusCheckRollup?.contexts;
  const incompleteChecks =
    commit?.oid !== p.headRefOid ||
    (!!contexts && contexts.totalCount !== contexts.nodes.length);
  return { summary, threads, checks, login: viewer.login, incompleteChecks };
}
export async function authoredPage(
  api: Api,
  user: Identity,
  cursor?: string,
): Promise<IncomingPage> {
  const { viewer } = await query(api, list, { after: cursor ?? null });
  if (String(viewer.databaseId) !== user.id)
    throw Error("GitHub account changed.");
  const { nodes, pageInfo } = viewer.pullRequests;
  const items: Incoming[] = [];
  let partial = false;
  for (const p of nodes) {
    try {
      if (p.repository.isArchived) continue;
      const k = keyOf(p, viewer);
      const { summary } = inspect(p, viewer, false);
      items.push({
        id: JSON.stringify([
          "github",
          user.id,
          "authored",
          k.repositoryId,
          k.number,
        ]),
        provider: "GitHub",
        kind: "review",
        authored: summary,
        account: user.id,
        project: k.repository,
        title: p.title,
        display: "PR #" + k.number,
        updated: Date.parse(p.updatedAt),
        version: JSON.stringify([p.headRefOid, p.updatedAt, summary]),
        url: "https://github.com/" + k.repository + "/pull/" + k.number,
        scope: {
          provider: "github",
          user,
          project: {
            id: k.repositoryId,
            name: k.repository,
            private: p.repository.isPrivate,
          },
        },
      });
    } catch {
      partial = true;
    }
  }
  return {
    items,
    partial,
    next: pageInfo.hasNextPage ? pageInfo.endCursor : undefined,
  };
}

export class GitHubAuthor implements AuthorHost {
  constructor(
    private api: Api,
    private logs: (repo: string, job: string) => Promise<string>,
  ) {}
  async resolve(url: string) {
    const m =
      /^https:\/\/github\.com\/([\w-]+\/[\w.-]+)\/pull\/([1-9]\d*)\/?(?:[?#].*)?$/.exec(
        url.trim(),
      );
    if (!m || /\/\.{1,2}$/.test(m[1]))
      throw Error("Enter a GitHub pull request URL.");
    const [viewer, p] = (await Promise.all([
      this.api("user"),
      this.api("repos/" + m[1] + "/pulls/" + m[2]),
    ])) as [
      { id: number },
      {
        number: number;
        state: string;
        user: { id: number };
        base: { repo: { id: number; full_name: string } };
      },
    ];
    if (
      !viewer.id ||
      p.state !== "open" ||
      p.user.id !== viewer.id ||
      p.number !== Number(m[2]) ||
      !p.base.repo.id ||
      p.base.repo.full_name.toLowerCase() !== m[1].toLowerCase()
    )
      throw Error(
        "Choose an open PR you authored with the current GitHub account.",
      );
    return {
      host: "github",
      account: String(viewer.id),
      repository: p.base.repo.full_name,
      repositoryId: String(p.base.repo.id),
      number: p.number,
    };
  }
  async details(data: Pick<PullData, "key" | "head" | "base">) {
    const k = data.key,
      [owner, repo] = k.repository.split("/");
    const { viewer, repository } = await query(this.api, single, {
      owner,
      repo,
      number: k.number,
    });
    const p = repository?.pullRequest;
    if (!p) throw Error("Pull request unavailable.");
    const live = keyOf(p, viewer);
    if (
      live.account !== k.account ||
      live.repositoryId !== k.repositoryId ||
      live.repository.toLowerCase() !== k.repository.toLowerCase() ||
      live.number !== k.number ||
      p.headRefOid !== data.head ||
      p.baseRefOid !== data.base
    )
      throw Error(
        "The PR or GitHub account changed. Refresh before continuing.",
      );
    return inspect(p, viewer, true);
  }
  async reply(k: PullKey, root: string, body: string) {
    const r = (await this.api(
      "repos/" +
        k.repository +
        "/pulls/" +
        k.number +
        "/comments/" +
        root +
        "/replies",
      "POST",
      { body },
    )) as {
      id: number;
      user: { id: number };
      in_reply_to_id: number;
      body: string;
    };
    if (
      !Number.isSafeInteger(r.id) ||
      String(r.user?.id) !== k.account ||
      String(r.in_reply_to_id) !== root ||
      r.body.replaceAll("\r\n", "\n") !== body
    )
      throw Error("Unexpected reply");
    return String(r.id);
  }
  async log(data: PullData, job: string) {
    const details = await this.details(data);
    if (!details.checks.some((c) => c.failed && c.job === job))
      throw Error("Refresh to see current failed jobs.");
    return this.logs(data.key.repository, job);
  }
}
