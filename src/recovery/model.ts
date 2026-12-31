import { canRetryImplementation, type Task, type Plan } from "../tasks/types";

export type Stop = { title: string; action: string; summary: string };
function checkSummary(results: Task["checks"], stale?: boolean) {
  const failed = results.filter((c) => c.status === "failed").length;
  const passed = results.filter((c) => c.status === "passed").length;
  const pending = results.length - failed - passed;
  const summary = stale
    ? "Checks outdated"
    : !results.length
      ? "No checks configured"
      : pending === results.length
        ? "Checks incomplete"
        : [
            passed + " passed",
            failed && failed + " failed",
            pending && pending + " incomplete",
          ]
            .filter(Boolean)
            .join(" · ");
  return { summary, failed, pending };
}
export function diagnosis(t: Task): Stop | undefined {
  if (
    t.archived ||
    t.phase !== "review" ||
    (!t.run && !t.attemptName) ||
    t.combined ||
    t.review?.reviewing
  )
    return;
  const retry = canRetryImplementation(t);
  if (t.review?.accepted && !retry && !t.recovery?.proposal) return;
  const count = Number(
    t.revision?.stats.match(/^\d+/)?.[0] ?? (t.revision?.patch ? 1 : 0),
  );
  const files = count
    ? count + " file" + (count === 1 ? "" : "s") + " changed"
    : "No edits";
  const {
    summary: checks,
    failed,
    pending,
  } = checkSummary(t.checks, t.changed);
  const result = (title: string, action: string): Stop => ({
    title,
    action,
    summary: files + " · " + checks,
  });
  if (!t.revision || t.snapshotError)
    return {
      title: "Worktree unavailable",
      action: "Inspect task",
      summary: "Current files could not be verified",
    };
  if (t.changed) return result("Files changed", "Compare changes");
  if (t.recovery?.proposal)
    return result("Plan changes proposed", "Review proposed changes");
  if (retry) return result("Implementation stopped", "Retry implementation");
  if (failed) return result("Check failed", "Investigate failure");
  if (!t.run) return result("Checkpoint ready", "Review progress");
  if (t.error?.startsWith("Read-only review") || t.error === "Review stopped.")
    return result("Review stopped", "Review progress");
  if (t.error || pending || t.run.reason === "Stopped at a checkpoint.")
    return result(
      t.run.step === "check"
        ? "Checks interrupted"
        : t.run.step === "repair"
          ? "Repair stopped"
          : "Implementation stopped",
      "Review progress",
    );
}

export function recoverable(t: Task) {
  return !!(
    t.phase === "review" &&
    !t.archived &&
    t.revision &&
    t.review &&
    !t.review.reviewing &&
    t.approved &&
    t.approved === t.version &&
    !t.combined &&
    !t.fix &&
    !t.routine &&
    !t.feature?.deliveryOf &&
    !t.delivery?.pendingCommit &&
    !t.delivery?.pendingDraft &&
    !t.delivery?.pendingPush &&
    !t.delivery?.pendingReady &&
    !t.delivery?.mergeParent &&
    !t.delivery?.commits.length &&
    !t.delivery?.pull &&
    t.plan.files.length
  );
}
export type Proposal = {
  plan: Plan;
  reason: string;
  tree: string;
  version: number;
  id: string;
};
export type Discussion = { role: "user" | "agent"; text: string; tree: string };
export type Recovery = {
  messages: Discussion[];
  proposal?: Proposal;
  amendments: {
    before: Plan;
    after: Plan;
    reason: string;
    tree: string;
    version: number;
  }[];
};
// Only the selected worktree is a task. Inactive attempts have no queue entry,
// delivery authority or independent membership in the feature.
export const localFields = [
  "folder",
  "restoredWorkspace",
  "branch",
  "plan",
  "approved",
  "version",
  "checks",
  "run",
  "pastRuns",
  "review",
  "revision",
  "reviewedSnapshot",
  "changed",
  "summary",
  "error",
  "installed",
  "events",
  "recovery",
  "requiresChecks",
  "snapshotError",
  "attemptName",
] as const;
export type Alternative = Pick<Task, (typeof localFields)[number]>;
export type Point = {
  tree: string;
  label: string;
  time?: number;
  summary?: string;
  checks?: string;
};
export function checkpoints(t: Task) {
  const items: Point[] = [];
  const add = (p: Point) => {
    if (p.tree && !items.some((x) => x.tree === p.tree)) items.push(p);
  };
  for (const r of [...(t.review?.history ?? [])].reverse())
    add({
      tree: r.revision.tree,
      label: "Saved review",
      time: r.revision.captured,
      summary: r.revision.stats,
      checks: checkSummary(r.checks, r.changed).summary,
    });
  for (const run of [t.run, ...(t.pastRuns ?? []).slice().reverse()]) {
    if (!run) continue;
    for (const a of [...run.attempts].reverse())
      add({
        tree: a.tree,
        label:
          a.kind === "repair"
            ? "Repair"
            : a.kind === "checks"
              ? "Before checks"
              : "Saved edits",
        time: a.started,
        summary: a.summary,
        checks: checkSummary(a.checks).summary,
      });
  }
  add({
    tree: t.feature?.start ?? t.base.sha,
    label: t.feature?.start ? "Accepted prerequisites" : "Starting commit",
  });
  return items.sort((a, b) => (b.time ?? 0) - (a.time ?? 0));
}
export function stamp(t: Task) {
  return {
    type: "recovery" as const,
    id: t.id,
    tree: t.revision!.tree,
    serial: t.review!.serial,
    planVersion: t.version,
    branch: t.branch,
  };
}
type Operation =
  | { op: "continue"; instruction: string; restore?: boolean }
  | { op: "preview"; paths: string[] }
  | { op: "ask"; question: string; paths: string[]; receipt: string }
  | { op: "decline"; proposal: string }
  | {
      op: "amend";
      proposal: string;
      plan: Plan;
      instruction: string;
      restore?: boolean;
    }
  | { op: "compare" | "fork"; point: string }
  | { op: "select"; point: string };
export type Action = ReturnType<typeof stamp> & Operation;
export type Preview = { input: string; receipt: string };
export function changes(a: Plan, b: Plan) {
  return (["files", "checks"] as const).flatMap((key) => [
    ...a[key]
      .filter((x) => !b[key].includes(x))
      .map((value) => ({ key, value, add: false })),
    ...b[key]
      .filter((x) => !a[key].includes(x))
      .map((value) => ({ key, value, add: true })),
  ]);
}
