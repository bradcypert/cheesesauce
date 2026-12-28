import type { Api } from "../issues/github";
import { digest } from "../combine/merge";
import type {
  MergeHost,
  MergeTarget,
  MergeObservation,
  MergeWrite,
  QueueEntry,
} from "../features/merges";

const query = `query FeatureReadiness($owner:String!, $name:String!, $number:Int!) {
  viewer { login databaseId }
  repository(owner:$owner,name:$name) {
    databaseId nameWithOwner visibility isArchived viewerPermission
    mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed
    pullRequest(number:$number) {
      id number title state viewerDidAuthor isDraft baseRefName baseRefOid headRefName headRefOid
      baseRef {target {oid}} headRepository {databaseId}
      mergedAt mergedBy {login} mergeCommit {oid tree {oid}}
      autoMergeRequest {enabledAt} mergeable mergeStateStatus reviewDecision
      latestReviews(first:100){totalCount nodes{id state}}
      reviewThreads(first:100){totalCount nodes{id isResolved isOutdated comments(last:1){nodes{id updatedAt}}}}
      mergeQueue { id configuration { mergeMethod } }
      mergeQueueEntry {id state position headCommit {oid statusCheckRollup {state}}}
      commits(last:1){nodes{commit{oid statusCheckRollup{contexts(first:100){totalCount nodes{
        ... on CheckRun {id name status conclusion isRequired(pullRequestNumber:$number)}
        ... on StatusContext {id context state isRequired(pullRequestNumber:$number)}
      }}}}}}
    }
  }
}`;
type Page<T> = { totalCount: number; nodes: T[] };
type Context = {
  id: string;
  name?: string;
  status?: string;
  conclusion?: string;
  context?: string;
  state?: string;
  isRequired: boolean;
};
type Data = {
  viewer: { login: string; databaseId: number };
  repository: {
    databaseId: number;
    nameWithOwner: string;
    visibility: string;
    isArchived: boolean;
    viewerPermission: string;
    mergeCommitAllowed: boolean;
    squashMergeAllowed: boolean;
    rebaseMergeAllowed: boolean;
    pullRequest: {
      id: string;
      number: number;
      title: string;
      state: string;
      viewerDidAuthor: boolean;
      isDraft: boolean;
      baseRefName: string;
      baseRefOid: string;
      headRefName: string;
      headRefOid: string;
      baseRef?: { target: { oid: string } };
      headRepository?: { databaseId: number };
      mergedAt?: string;
      mergedBy?: { login: string };
      mergeCommit?: { oid: string; tree: { oid: string } };
      mergeable: string;
      mergeStateStatus: string;
      reviewDecision: string | null;
      autoMergeRequest: unknown;
      latestReviews: Page<{ id: string; state: string }>;
      reviewThreads: Page<{
        id: string;
        isResolved: boolean;
        isOutdated: boolean;
        comments: { nodes: { id: string; updatedAt: string }[] };
      }>;
      mergeQueue: {
        id: string;
        configuration?: { mergeMethod?: string };
      } | null;
      mergeQueueEntry:
        | (QueueEntry & {
            headCommit?: { oid: string; statusCheckRollup?: { state: string } };
          })
        | null;
      commits: {
        nodes: {
          commit: {
            oid: string;
            statusCheckRollup: { contexts: Page<Context> } | null;
          };
        }[];
      };
    };
  };
};
const oid = (s?: string) => !!s && /^[a-f0-9]{40}$/.test(s);
const complete = <T>(page?: Page<T>) =>
  Array.isArray(page?.nodes) && page.nodes.length === page.totalCount;
const denied =
  "Cannot verify GitHub account, repository or PR. Check access and refresh.";
export class GitHubMerges implements MergeHost {
  constructor(private api: Api) {}
  async readiness({
    destination: d,
    pull,
    branch,
  }: MergeTarget): Promise<MergeObservation> {
    const [owner, name] = d.repository.split("/");
    const response = (await this.api("graphql", "POST", {
      query,
      variables: { owner, name, number: pull.number },
    })) as { data?: Data; errors?: unknown[] };
    const v = response.data?.viewer,
      r = response.data?.repository,
      p = r?.pullRequest;
    if (
      response.errors?.length ||
      !v?.databaseId ||
      !r?.databaseId ||
      !p?.id ||
      d.host !== "GitHub" ||
      v.login + " (" + v.databaseId + ")" !== d.account ||
      String(r.databaseId) !== d.repositoryId ||
      r.nameWithOwner !== d.repository ||
      r.visibility?.toLowerCase() !== d.visibility ||
      r.isArchived !== false ||
      p.number !== pull.number ||
      !p.viewerDidAuthor ||
      p.baseRefName !== d.base ||
      p.headRefName !== branch ||
      p.headRepository?.databaseId !== r.databaseId ||
      !oid(p.headRefOid) ||
      !oid(p.baseRefOid) ||
      !["OPEN", "CLOSED", "MERGED"].includes(p.state)
    )
      throw Error(denied);
    const stage =
      p.state === "MERGED"
        ? "merged"
        : p.state === "CLOSED"
          ? "closed"
          : p.isDraft
            ? "draft"
            : "open";
    const obs: MergeObservation = {
      node: p.id,
      title: p.title,
      stage,
      head: p.headRefOid,
      base: p.baseRefOid,
      blockers: [],
      warnings: [],
      checks: [],
      methods: [],
      review: p.reviewDecision
        ? p.reviewDecision[0] +
          p.reviewDecision.slice(1).toLowerCase().replaceAll("_", " ")
        : "No review required",
      canReady: false,
      evidence: "",
    };
    if (stage === "merged") {
      if (
        !p.mergedAt ||
        !p.mergeCommit ||
        !oid(p.mergeCommit.oid) ||
        !oid(p.mergeCommit.tree?.oid)
      )
        throw Error("Waiting for GitHub to confirm the merge commit.");
      obs.result = {
        sha: p.mergeCommit.oid,
        tree: p.mergeCommit.tree.oid,
        at: p.mergedAt,
        by: p.mergedBy?.login,
      };
      return obs;
    }
    const { blockers, warnings, methods, checks } = obs;
    if (stage === "closed") {
      blockers.push("Closed without merge");
      return obs;
    }
    if (p.baseRef?.target.oid !== obs.base)
      throw Error("Target branch changed or missing. Refresh the PR.");
    if (!["WRITE", "MAINTAIN", "ADMIN"].includes(r.viewerPermission))
      blockers.push("GitHub write access required");
    if (p.autoMergeRequest)
      blockers.push("Auto-merge is already enabled on GitHub");
    if (p.isDraft) {
      obs.canReady = !blockers.length;
      blockers.push("Draft PR");
    }
    if (p.reviewDecision === "REVIEW_REQUIRED")
      blockers.push("Required approval missing");
    else if (p.reviewDecision === "CHANGES_REQUESTED")
      blockers.push("Changes requested");
    else if (p.reviewDecision !== null && p.reviewDecision !== "APPROVED")
      blockers.push("Review requirements unknown");
    if (!complete(p.latestReviews) || !complete(p.reviewThreads))
      blockers.push("Review details incomplete");
    const threads = p.reviewThreads?.nodes.filter(
      (t) => !t.isResolved && !t.isOutdated,
    ).length;
    if (threads)
      warnings.push(
        threads + " unresolved review thread" + (threads === 1 ? "" : "s"),
      );
    const commit = p.commits?.nodes[0]?.commit,
      contexts = commit?.statusCheckRollup?.contexts;
    if (
      commit?.oid !== obs.head ||
      (commit.statusCheckRollup !== null && !complete(contexts))
    )
      blockers.push("Check results incomplete");
    let optionalPending = false;
    for (const c of contexts?.nodes ?? []) {
      const label = c.name || c.context,
        status =
          c.state ?? (c.status === "COMPLETED" ? c.conclusion : c.status);
      if (!c.id || !label || !status || typeof c.isRequired !== "boolean") {
        blockers.push("Check requirements unknown");
        continue;
      }
      const text = label + " · " + status.toLowerCase().replaceAll("_", " ");
      checks.push((c.isRequired ? "Required · " : "Optional · ") + text);
      if (!["SUCCESS", "NEUTRAL", "SKIPPED"].includes(status)) {
        if (!c.isRequired) optionalPending = true;
        (c.isRequired ? blockers : warnings).push(text);
      }
    }
    if (p.mergeable === "CONFLICTING" || p.mergeStateStatus === "DIRTY")
      blockers.push("Resolve merge conflicts");
    else if (p.mergeStateStatus === "BEHIND")
      blockers.push("Update the target branch");
    else if (
      p.mergeable !== "MERGEABLE" ||
      !["CLEAN", "HAS_HOOKS", "UNSTABLE"].includes(p.mergeStateStatus)
    ) {
      if (!p.mergeQueueEntry && !blockers.length)
        blockers.push(
          p.mergeStateStatus === "BLOCKED"
            ? "Blocked by GitHub branch rules"
            : "Merge requirements unknown",
        );
    } else if (
      p.mergeStateStatus === "UNSTABLE" &&
      !optionalPending &&
      !blockers.length
    )
      blockers.push("Check details missing");
    if (
      p.mergeQueue === undefined ||
      p.mergeQueueEntry === undefined ||
      typeof p.isDraft !== "boolean" ||
      p.autoMergeRequest === undefined
    )
      blockers.push("Merge settings incomplete");
    if (p.mergeQueue) {
      methods.push("QUEUE");
      obs.queueMethod = p.mergeQueue.configuration?.mergeMethod;
      if (!p.mergeQueue.id || !obs.queueMethod)
        blockers.push("Queue settings unavailable");
    } else {
      if (r.mergeCommitAllowed) methods.push("MERGE");
      if (r.squashMergeAllowed) methods.push("SQUASH");
      if (r.rebaseMergeAllowed) methods.push("REBASE");
      if (!methods.length) blockers.push("No allowed merge method");
    }
    if (p.mergeQueueEntry) {
      const { headCommit, ...entry } = p.mergeQueueEntry;
      obs.entry = entry;
      if (headCommit && headCommit.oid !== obs.head) {
        obs.queueChecks = headCommit.statusCheckRollup?.state;
        if (obs.queueChecks === "FAILURE" || obs.queueChecks === "ERROR")
          blockers.push("Queue checks failed");
      }
      if (
        !p.mergeQueue ||
        !obs.entry.id ||
        !["QUEUED", "AWAITING_CHECKS", "MERGEABLE", "LOCKED"].includes(
          obs.entry.state,
        )
      )
        blockers.push("Queue checks failed or entry unavailable");
    }
    // Queue position, temporary merge-group commits and refresh times are not approval inputs.
    obs.evidence = digest([
      p.id,
      p.title,
      ...(!p.mergeQueue ? [p.mergeStateStatus] : []),
      obs.head,
      obs.base,
      r.viewerPermission,
      methods,
      p.mergeQueue,
      p.reviewDecision,
      p.latestReviews,
      p.reviewThreads,
      contexts,
      stage,
      blockers,
      warnings,
    ]);
    return obs;
  }
  async submit(w: MergeWrite) {
    const input = { pullRequestId: w.node, expectedHeadOid: w.head };
    if (w.method === "READY") {
      const data = await this.write(
        "MarkPullRequestReadyForReview",
        "pullRequest{id isDraft}",
        { pullRequestId: w.node },
      );
      if (
        data?.pullRequest?.id !== w.node ||
        data.pullRequest.isDraft !== false
      )
        throw Error("Refresh the draft status on GitHub.");
      return {};
    }
    if (w.method === "QUEUE") {
      const data = await this.write(
        "EnqueuePullRequest",
        "mergeQueueEntry{id}",
        input,
      );
      if (!data?.mergeQueueEntry?.id)
        throw Error("Check the queue entry on GitHub.");
      return { entry: data.mergeQueueEntry.id };
    }
    const data = await this.write(
      "MergePullRequest",
      "pullRequest{id merged mergeCommit{oid}}",
      {
        ...input,
        mergeMethod: w.method,
        commitHeadline: w.headline,
        commitBody: w.body,
      },
    );
    if (data?.pullRequest?.id !== w.node || !data.pullRequest.merged)
      throw Error("Check the merge result on GitHub.");
    return { sha: data.pullRequest.mergeCommit?.oid };
  }
  private async write(type: string, fields: string, input: object) {
    const name = type[0].toLowerCase() + type.slice(1);
    const response = (await this.api("graphql", "POST", {
      query: `mutation Feature${type}($input:${type}Input!){action:${name}(input:$input){${fields}}}`,
      variables: { input },
    })) as {
      errors?: unknown[];
      data?: {
        action?: {
          mergeQueueEntry?: { id: string };
          pullRequest?: {
            id: string;
            isDraft?: boolean;
            merged?: boolean;
            mergeCommit?: { oid: string };
          };
        };
      };
    };
    if (response.errors?.length)
      throw Error(
        "GitHub did not confirm the action. Refresh and check repository rules.",
      );
    return response.data?.action;
  }
}
