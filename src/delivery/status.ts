import { diagnosis } from "../recovery/model";
import type { Task } from "../tasks/types";
import { currentChecks, phaseName } from "../tasks/types";
import { nextStep, type Lifecycle } from "./types";
export function milestone(s: Lifecycle) {
  if (s.release)
    return (s.release.prerelease ? "Prerelease " : "Released ") + s.release.tag;
  return {
    open: "Ready for review",
    draft: "Draft PR",
    closed: "Closed",
    merged: "Merged",
  }[s.stage];
}
export function matchesPull(t: Task) {
  const d = t.delivery;
  return (
    !!d?.lifecycle &&
    !!t.revision &&
    !t.changed &&
    d.commits.some(
      (c) => c.sha === d.lifecycle!.head && c.tree === t.revision!.tree,
    )
  );
}
export function taskStatus(t: Task) {
  if (t.archived) return "Archived";
  if (t.phase === "draft" && t.awaitingInput) return "Needs input";
  if (t.queue?.schedule) return t.queue.hold ? "Missed start" : "Scheduled";
  if (t.queue) return t.queue.hold ? "Queue on hold" : "Queued";
  if (t.sourceSession && t.phase === "draft" && !t.version) return "Unplanned";
  if (t.phase !== "review") return phaseName[t.phase];
  const stop = diagnosis(t);
  if (stop) return stop.title;
  const d = t.delivery;
  if (d?.lifecycle)
    return milestone(d.lifecycle) + (matchesPull(t) ? "" : " · Local changes");
  return t.review?.accepted
    ? {
        commit: "Accepted locally",
        push: "Committed",
        draft: "Pushed",
        feedback: "PR #" + d?.pull?.number,
      }[nextStep(t.review.accepted, d)]
    : "Review · R" + ((t.review?.history.length ?? 0) + 1);
}
export function regressionContext(t: Task) {
  const d = t.delivery,
    l = d?.lifecycle;
  const failures = currentChecks(t).filter((c) => c.status === "failed").length;
  return [
    "Observed behavior\n\nExpected behavior\n\nSteps to reproduce\n",
    "Original task · " + t.issue.title,
    d?.pull?.url,
    l?.mergeSha && "Merge · " + l.mergeSha,
    l?.release && "Release · " + l.release.tag,
    failures ? failures + " failed local check(s)" : undefined,
  ]
    .filter(Boolean)
    .join("\n");
}
