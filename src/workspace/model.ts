import type { Memory } from "./memory";
import { diagnosis, recoverable } from "../recovery/model";
import { when } from "../schedules/time";
import {
  assigned,
  canRetryImplementation,
  agentLabel,
  phaseName,
  runningTask,
  type Task,
} from "../tasks/types";
import type { Session } from "../shared";
import { accountId, nextStep } from "../delivery/types";
import { taskStatus } from "../delivery/status";
import type { Scope } from "../issues/types";

export type View = {
  feature?: string;
  project?: string;
  kind: "session" | "task" | "issues" | "home" | "workspace";
  section?: import("./projects").Section;
  link?: import("../projects/model").Link;
  id?: string;
  pull?: import("../reading/types").PullKey;
};
export type Audience = { provider: string; account: string };
export type Incoming = {
  id: string;
  authored?: import("../reading/types").AuthorSummary;
  provider: string;
  account: string;
  project: string;
  title: string;
  kind:
    "origin" | "assignment" | "review" | "notification" | "feedback" | "draft";
  display: string;
  version: string;
  updated: number;
  url?: string;
  draftId?: string;
  issue?: { id: string; key: string };
  scope?: Scope;
  task?: string;
  details?: string;
  reason?: string;
  urgent?: boolean;
  resumed?: boolean;
  team?: boolean;
};
export type SourceResult = {
  name: string;
  rows: Incoming[];
  checked?: number;
  warning?: string;
  owner?: string;
  partial?: boolean;
  limited?: boolean;
  supportsTeamReviews?: boolean;
};
export type WorkspaceBridge = {
  read: (owner: Audience) => Record<string, string>;
  save: (owner: Audience, key: string, value: string | null) => void;
  discover: (
    owner: Audience,
    force: boolean,
    includeTeams: boolean,
  ) => Promise<SourceResult[]>;
  open: (owner: Audience, id: string) => Promise<void>;
};
export type Group =
  "My PRs" | "Needs you" | "Incoming" | "Running" | "Queued" | "Recent";
// A decision belongs to the row that was clicked. Never persist it in View.
export type ReviewDestination = {
  key: string;
  serial?: number;
  target:
    | "diff"
    | "comment"
    | "report"
    | "recovery"
    | "retry"
    | "commit"
    | "push"
    | "draft";
};
export type Item = {
  destination?: ReviewDestination;
  pull?: import("../reading/types").PullKey;
  agent?: string;
  feature?: string;
  id: string;
  project: string;
  projectId: string;
  relatedProjects?: { id: string; name: string }[];
  title: string;
  reason: string;
  action: string;
  group: Group;
  priority: number;
  updated: number;
  keywords: string;
  started?: number;
  latest?: string;
  scheduled?: string;
  icon:
    | "error"
    | "plan"
    | "pause"
    | "diff"
    | "session"
    | "issue"
    | "draft"
    | "pull"
    | "run";
  view?: View;
  source?: Incoming;
  linked?: Incoming[];
};
export function scopeId(scope: Scope) {
  return JSON.stringify([scope.provider, scope.user.id, scope.project.id]);
}
// A worktree is recaptured on startup and focus. Timestamps change even
// when both the selected round and its underlying content are identical.
export function reviewKey(t: Task) {
  return [
    "review",
    t.id,
    ...(t.attemptName ? [t.branch] : []),
    (t.review?.history.length ?? 0) + 1,
    t.revision?.tree,
  ].join(":");
}
export function withComment(item: Item, book: Memory): Item {
  const dest = item.destination;
  if (!dest) return item;
  const pending = book.get<{ key: string } | undefined>(
    "unfinished:" + item.view?.id,
    undefined,
  );
  if (!pending) return item;
  if (pending.key !== dest.key)
    return { ...item, reason: item.reason + " · Earlier comment draft" };
  return {
    ...item,
    reason: item.reason + " · Unsent comment",
    action: "Finish comment",
    destination: { ...dest, target: "comment" },
  };
}

export function currentDestination(
  t: Task,
  book: Memory,
  request: ReviewDestination,
) {
  const current = withComment(taskItem(t), book).destination;
  if (
    current?.key === request.key &&
    current.serial === request.serial &&
    current.target === request.target
  )
    return current.target;
}

export function taskItem(t: Task): Item {
  const id = "task:" + t.id,
    view: View = { kind: "task", id: t.id };
  const project = t.scope.project;
  function destination(
    target: ReviewDestination["target"],
  ): ReviewDestination | undefined {
    if (
      t.phase !== "review" ||
      !t.revision ||
      t.archived ||
      t.review?.reviewing
    )
      return;
    return { target, key: reviewKey(t), serial: t.review?.serial };
  }
  const item: Item = {
    id,
    view,
    project: project.title ?? project.name,
    projectId: scopeId(t.scope),
    title: t.fix?.title ?? t.issue.title,
    agent: agentLabel(assigned(t)),
    scheduled:
      t.scheduled && !t.queue?.schedule ? when(t.scheduled) : undefined,
    updated: t.updated,
    icon: "diff",
    action: "Open task",
    group: "Recent",
    priority: 5,
    reason: taskStatus(t),
    keywords: [
      project.name,
      t.issue.display,
      agentLabel(assigned(t)),
      t.delivery?.pull && "PR #" + t.delivery.pull.number,
      ...(t.links ?? []).map((l) => l.display),
    ]
      .filter(Boolean)
      .join(" "),
  };
  if (t.archived)
    return { ...item, action: "Read saved review", updated: t.archived };
  function decision(
    priority: number,
    icon: Item["icon"],
    reason: string,
    action: string,
    target: ReviewDestination["target"] = "diff",
  ): Item {
    return {
      ...item,
      group: "Needs you",
      priority,
      icon,
      reason,
      action,
      destination: destination(target),
    };
  }
  if (t.phase === "queued" && t.queue) {
    const q = t.queue;
    if (q.hold)
      return decision(
        q.hold === "stale" ? 0 : 1,
        "pause",
        q.reason ?? "Queue on hold",
        q.hold === "stale" ? "Review plan" : "Manage queue",
      );
    return {
      ...item,
      group: "Queued",
      priority: q.schedule?.at ?? q.order,
      icon: "pause",
      started: q.schedule ? undefined : q.since,
      reason: q.schedule
        ? "Scheduled · " + when(q.schedule)
        : "Waiting for a coding slot",
      action: "Manage queue",
    };
  }
  if (runningTask(t.phase) || t.review?.reviewing) {
    const index = t.checks.findIndex((c) => c.status === "running");
    const done = t.checks.filter(
      (c) => c.status === "passed" || c.status === "failed",
    ).length;
    return {
      ...item,
      group: "Running",
      started: t.started ?? t.run?.started ?? t.updated,
      latest: t.review?.reviewing
        ? undefined
        : index >= 0
          ? t.checks[index].command
          : t.events?.at(-1)?.slice(0, 150),
      icon: "run",
      action: "View run",
      reason: t.review?.reviewing
        ? "Reviewing changes"
        : t.phase === "testing"
          ? `Testing · ${index >= 0 ? index + 1 : done} of ${t.checks.length}`
          : t.run?.step === "repair" && t.phase === "implementing"
            ? "Repairing failed checks"
            : phaseName[t.phase],
    };
  }
  if (t.phase === "paused")
    return decision(
      1,
      "pause",
      t.run?.cacheMiss
        ? "Waiting for missing dependencies"
        : "Paused · " + (t.run?.step ?? "run"),
      t.run?.cacheMiss ? "Review setup" : "View checkpoint",
    );
  if (t.combined?.stale)
    return decision(
      0,
      "error",
      "Source changed · Compare and rebuild",
      "Review inputs",
    );
  if (t.delivery?.pendingCommit || t.delivery?.pendingDraft)
    return decision(
      0,
      "error",
      "Publication needs verification",
      "Inspect status",
    );
  const stop = diagnosis(t);
  if (stop) {
    const target = t.snapshotError
      ? "report"
      : canRetryImplementation(t) && !t.recovery?.proposal
        ? "retry"
        : recoverable(t)
          ? "recovery"
          : "report";
    return decision(
      0,
      "error",
      stop.title + " · " + stop.summary,
      stop.action,
      target,
    );
  }
  if (t.changed)
    return decision(
      0,
      "error",
      "Files changed · Checks outdated",
      "Inspect changes",
    );
  if (t.error)
    return decision(
      0,
      "error",
      t.error.startsWith("Interrupted")
        ? "Interrupted · Inspect saved work"
        : t.phase === "draft"
          ? "Planning stopped"
          : "Run stopped",
      "Inspect result",
      "report",
    );
  if (
    t.sourceSession &&
    t.phase === "draft" &&
    !t.version &&
    !t.messages.length
  )
    return {
      ...item,
      group: "Recent",
      reason: "Saved from a conversation",
      action: "Draft plan",
    };
  if (t.phase === "draft" && t.awaitingInput)
    return decision(1, "plan", "Agent needs input", "Continue planning");
  if (t.phase === "draft")
    return decision(
      3,
      "plan",
      t.version
        ? "Plan v" + t.version + " ready for approval"
        : "Plan needs attention",
      "Review plan",
    );
  if (
    t.revision &&
    t.review?.accepted === t.revision.tree &&
    !t.feature &&
    !t.combined?.feature &&
    !["merged", "closed"].includes(t.delivery?.lifecycle?.stage ?? "")
  ) {
    const step = nextStep(t.revision.tree, t.delivery);
    if (step === "draft" && !t.fix)
      return decision(
        3,
        "pull",
        "Pushed · Ready for a draft PR",
        "Draft PR",
        "draft",
      );
    const last = t.delivery?.commits.at(-1);
    if (step === "commit" || !last)
      return decision(
        3,
        "diff",
        "Accepted locally · Ready to commit",
        "Review commit",
        "commit",
      );
    if (last.sha !== t.delivery?.pushed)
      return decision(
        3,
        "diff",
        "Committed · Ready to push",
        "Review push",
        "push",
      );
  }
  if (
    t.routine &&
    t.revision &&
    !t.revision.patch &&
    !t.checks.some((c) => c.status !== "passed")
  )
    return {
      ...item,
      group: "Recent",
      reason: "No changes · " + (t.summary ?? "Routine complete"),
      action: "View report",
      destination: destination("report"),
    };
  if (t.revision && t.review?.accepted !== t.revision.tree) {
    const failed = t.checks.filter((c) => c.status === "failed").length;
    if (failed)
      return decision(
        2,
        "error",
        failed +
          " failed check" +
          (failed === 1 ? "" : "s") +
          (t.run?.attempts.length ? " · Attempt " + t.run.attempts.length : ""),
        "Inspect failure",
        "report",
      );
    const threads = t.review?.threads.filter((x) => !x.resolved).length ?? 0;
    return decision(
      3,
      "diff",
      threads
        ? threads + " open thread" + (threads === 1 ? "" : "s")
        : "Revision " +
            ((t.review?.history.length ?? 0) + 1) +
            " ready for review",
      "Review diff",
    );
  }
  return item;
}
export function localItems(
  tasks: Task[],
  sessions: Session[],
  running?: string,
): Item[] {
  return [
    ...tasks.filter((t) => !t.archived).map(taskItem),
    ...sessions.map((s): Item => ({
      id: "session:" + s.id,
      title: s.title,
      project: s.context?.name ?? "Sessions",
      projectId: s.context ? "repository:" + s.context.name : "sessions",
      updated: s.updated,
      reason: s.id === running ? "Agent responding" : "Conversation",
      group: s.id === running ? "Running" : "Recent",
      priority: 5,
      action: "Open session",
      icon: "session",
      keywords: s.model,
      view: { kind: "session", id: s.id },
    })),
  ];
}
export function authorReason(a: NonNullable<Incoming["authored"]>) {
  return (
    [
      a.pendingReply ? "Reply unconfirmed" : "",
      ...a.blockers,
      a.review,
      a.failed.length
        ? a.failed[0] +
          " failed" +
          (a.failed.length > 1 ? " +" + (a.failed.length - 1) : "")
        : "",
      a.running ? a.running + " running" : "",
      a.unanswered
        ? a.unanswered + " unanswered"
        : a.waiting
          ? "Waiting for reviewer"
          : "",
      ...a.warnings,
    ]
      .filter(Boolean)
      .join(" · ") || "No outstanding feedback"
  );
}
export function combine(
  base: Item[],
  tasks: Task[],
  incoming: Incoming[],
  seen: Record<string, string>,
): Item[] {
  tasks = tasks.filter((t) => !t.archived);
  const items = base.map((i) => ({ ...i })),
    byId = new Map(items.map((i) => [i.id, i]));
  const merged = new Map<string, Item>();
  const own = incoming.filter((r) => r.authored);
  for (const r of incoming) {
    if (
      r.kind === "review" &&
      !r.authored &&
      r.url &&
      own.some(
        (a) =>
          a.account === r.account &&
          a.url?.toLowerCase() === r.url?.toLowerCase(),
      )
    )
      continue;
    if (r.authored) {
      const a = r.authored;
      const linked = tasks.find(
        (t) =>
          t.delivery?.pull?.url.toLowerCase() === r.url?.toLowerCase() &&
          t.delivery?.destination &&
          accountId(t.delivery.destination.account) === r.account &&
          t.delivery.destination.repositoryId === r.scope?.project.id,
      );
      const target = linked && byId.get("task:" + linked.id);
      if (target && target.group !== "Recent") {
        target.linked = [...(target.linked ?? []), r];
        target.keywords +=
          " " + r.title + " " + r.display + " " + authorReason(a);
        continue;
      }
      if (target && items.includes(target))
        items.splice(items.indexOf(target), 1);
      items.push({
        id: r.id,
        project: r.project,
        projectId: scopeId(r.scope!),
        title: r.title,
        reason: authorReason(a),
        action: "Open PR",
        group: "My PRs",
        updated: r.updated,
        priority: a.pendingReply
          ? 0
          : a.failed.length || a.blockers.length
            ? 1
            : a.unanswered || a.review === "Changes requested"
              ? 2
              : 4,
        icon: "pull",
        keywords: [
          r.display,
          r.url,
          r.provider,
          target?.title,
          target?.keywords,
          ...a.failed,
        ].join(" "),
        source: { ...r, task: linked?.id },
        linked: target?.linked,
      });
      continue;
    }
    const scope = r.scope;
    const matches = (id: string, s: Scope) =>
      !!scope && id === r.issue?.id && scopeId(s) === scopeId(scope);
    const task = r.task
      ? tasks.find((t) => t.id === r.task)
      : r.issue && r.kind === "assignment"
        ? tasks.find(
            (t) =>
              (!t.local && matches(t.issue.id, t.scope)) ||
              t.links?.some((l) => matches(l.id, l.scope)),
          )
        : undefined;
    const active = seen[r.id] !== r.version;
    const target = task && byId.get("task:" + task.id);
    if (target) {
      target.linked = [...(target.linked ?? []), r];
      target.keywords += " " + r.display;
      if (active && target.group === "Recent") {
        target.group = r.kind === "feedback" ? "Needs you" : "Incoming";
        target.priority = 3;
        target.reason = r.reason ?? r.provider + " · Assigned to you";
        target.action =
          r.kind === "feedback" ? "Inspect feedback" : "Open task";
      }
      continue;
    }
    const match =
      r.kind === "review" && r.url
        ? merged.get(r.url.toLowerCase())
        : undefined;
    if (match) {
      match.linked = [...(match.linked ?? []), r];
      match.reason = "Review requested · GitHub + Linear · " + r.display;
      if (active) match.group = "Incoming";
      continue;
    }
    const draft = r.kind === "draft",
      assignment = r.kind === "assignment";
    const item: Item = {
      id: r.id,
      title: r.title,
      project: r.project,
      projectId: r.scope
        ? scopeId(r.scope)
        : JSON.stringify([r.provider, r.account, r.project]),
      keywords: r.display + " " + r.provider,
      priority: r.urgent ? 2 : 4,
      updated: r.updated,
      icon: draft ? "draft" : assignment ? "issue" : "pull",
      group:
        r.resumed && !r.urgent
          ? "Recent"
          : draft
            ? r.urgent
              ? "Needs you"
              : "Recent"
            : active
              ? "Incoming"
              : "Recent",
      reason:
        r.reason ??
        [
          assignment
            ? "Assigned to you"
            : r.team
              ? "Team review requested"
              : "Review requested",
          r.provider,
          r.display,
        ].join(" · "),
      action: draft
        ? "Open draft"
        : assignment
          ? "View issue"
          : r.kind === "notification"
            ? "View request"
            : "Inspect PR",
      source: r,
    };
    if (r.kind === "review" && r.url) merged.set(r.url.toLowerCase(), item);
    items.push(item);
  }
  return items;
}
