import { parsePatch } from "../review/diff";
import { blocker, type Routine } from "../schedules/model";
import { coding } from "../tasks/queue";
import { redactDiagnostics } from "../tasks/run";
import { agentLabel, assigned, currentChecks, type Task } from "../tasks/types";
import type { Activity, Operation, RemoteTask, Report } from "./types";

// Only project this allowlist onto the wire. In particular, never serialize
// attempts, task errors, log streams, guidance or the plan itself.
function clean(text: string) {
  return redactDiagnostics(text)
    .replace(
      /(?:https?|ssh|file):\/\/\S+|(?:^|[ \t("'=])(?:[a-z]:[\\/]|\\\\|~?\/)[^\r\n]*/gim,
      " [path]",
    )
    .replace(
      /\b(?:[A-Z_][A-Z_0-9]*=|[\w.-]*(?:token|cookie|passw(?:or)?d|secret|credential|api[-_]?key)\b\s*["']?\s*[:=])[^\r\n]*/gi,
      "[redacted]",
    )
    .replace(/[\w+\/-]{32,}={0,2}/g, "[redacted]")
    .replace(/[\x00-\x09\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, " ")
    .trim();
}
function excerpt(text: string) {
  return clean(text)
    .split("\n")
    .filter(Boolean)
    .slice(-4)
    .join("\n")
    .slice(-480);
}
function paths(files: string[]) {
  return files.map((file) =>
    /^(?:[a-z]:|[\\/])|(?:^|[\\/])\.\.(?:[\\/]|$)|[\r\n]/i.test(file)
      ? "[hidden path]"
      : redactDiagnostics(file).replace(
          /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,
          " ",
        ),
  );
}
export function explain(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  if (/memory/i.test(message))
    return "Project memory changed. Review memory on the desktop and approve it again.";
  if (/slots|capacity/i.test(message))
    return "All coding slots are busy. Wait for another run to finish or pause.";
  if (/overlap|worktree or PR/i.test(message))
    return "Resolve overlapping work in the desktop queue.";
  if (/account|model|sign in/i.test(message))
    return "Reconnect the original agent in Connection settings.";
  if (/previous run/i.test(message))
    return "Finish reviewing the previous run on the desktop.";
  if (/access|checkpoint|schedule changed/i.test(message))
    return "Access or work changed. Reopen the report.";
  if (/setup|project|checkout|dependency/i.test(message))
    return "Review project setup and dependencies on the desktop.";
  return "Could not proceed. Open this task or schedule on the desktop to review its current state.";
}
export function describeTask(
  t: Task,
  row: RemoteTask,
  position: number,
  projectVersion: number,
) {
  const r = t.run,
    q = t.queue,
    paused = t.phase === "paused",
    finished = t.phase === "review",
    stale = !!(t.changed || t.combined?.stale);
  const actions: Operation[] = [];
  let group: Activity["group"] = row.active ? "Running" : "Recent",
    problem: string | undefined;
  if (q?.schedule && q.hold === "missed") {
    group = "Needs you";
    actions.push("run", "skip");
  } else if (q?.hold) {
    group = "Needs you";
    problem = {
      conflict: "Resolve overlapping work in the desktop queue.",
      manual: "Resume this queue entry on the desktop.",
      stale: "Return to the plan on the desktop and review the approval.",
      restart: "Recheck this queue entry on the desktop after restart.",
      missed: "Review the scheduled start on the desktop.",
    }[q.hold];
  } else if (q) {
    group = q.schedule ? "Upcoming" : "Running";
    if (!q.schedule) row.status = "Queued · #" + position;
  } else if (paused || (coding(t) && row.active && row.status !== "Stopping")) {
    if (paused) {
      group = "Needs you";
      row.status =
        r?.cacheMiss || r?.reason?.startsWith("Setup blocked")
          ? "Setup blocked"
          : "Paused";
    } else if (r?.pause) row.status = "Pause requested";
    if (r && t.version && t.approved === t.version) {
      if (paused) {
        if (r.cacheMiss)
          problem = "Review dependency downloads on the desktop.";
        else if (stale) problem = "Review the changed worktree on the desktop.";
        else if (t.project && t.project.version !== projectVersion)
          problem = "Project settings changed. Review setup on the desktop.";
        else actions.push("resume");
      } else if (!r.pause) actions.push("pause");
      if (
        r.attempts[0]?.kind !== "checks" &&
        r.guidance.length < 10 &&
        t.plan.files.length
      )
        actions.push("steer");
    }
  } else if (finished && !row.active) {
    if (stale) row.status = "Results outdated";
    else if (t.error) row.status = "Run interrupted";
    else if (row.failed) row.status = "Check failed";
    else if (!t.revision?.patch && t.revision) row.status = "No changes";
    else if (t.revision?.patch && !t.review?.accepted)
      row.status = "Changes to review";
    if (
      stale ||
      t.error ||
      row.failed ||
      (t.revision?.patch && !t.review?.accepted)
    )
      group = "Needs you";
  }
  return { group, actions, problem };
}

export function taskReport(
  t: Task,
  problem?: string,
): Omit<Report, "key" | "ticket" | "actions"> {
  const r = t.run,
    q = t.queue,
    stale = !!(t.changed || t.combined?.stale);
  const summary =
    r?.attempts.at(-1)?.summary ?? (!r && t.approved ? t.summary : undefined);
  return {
    agent: agentLabel(assigned(t)),
    reason: r?.reason && !stale ? excerpt(r.reason) : undefined,
    blocker: problem,
    step:
      r && (coding(t) || t.phase === "paused")
        ? {
            setup: "Set up dependencies",
            edit: "Implement the plan",
            check: "Run checks",
            repair: "Repair failed checks",
          }[r.step]
        : undefined,
    remaining: r?.remaining ?? q?.options.repairs ?? 0,
    files: r?.attempts[0]?.kind === "checks" ? [] : paths(t.plan.files),
    commands: t.plan.checks.map(clean),
    summary: summary && !stale ? clean(summary).slice(0, 800) : undefined,
    changed:
      t.revision && !stale
        ? paths(parsePatch(t.revision.patch).map((f) => f.path))
        : undefined,
    outdated: stale,
    checks: currentChecks(t).map((c) => ({
      name: clean(c.command),
      status:
        c.status === "skipped" && (coding(t) || t.phase === "paused")
          ? "pending"
          : c.status,
      excerpt: c.status === "failed" ? excerpt(c.output) : undefined,
    })),
    missed: q?.hold === "missed" && q.schedule ? { count: 1 } : undefined,
    guidance: r?.guidance.length
      ? {
          used: r.used,
          waiting: r.guidance.length - r.used,
          ended: t.phase === "review",
        }
      : undefined,
  };
}
export function routineReport(
  r: Routine,
  list: Task[],
): Omit<Report, "key" | "ticket"> {
  const m = r.missed,
    blocked = blocker(r, list);
  return {
    agent: agentLabel(r.recipe.executor),
    actions: m ? (blocked ? ["skip"] : ["run", "skip"]) : [],
    missed: m ? { count: m.count, first: m.first } : undefined,
    reason: m ? excerpt(m.reason) : undefined,
    blocker:
      blocked && m
        ? "Finish reviewing the previous run on the desktop before catching up."
        : undefined,
    remaining: r.recipe.repairs,
    files: paths(r.recipe.plan.files),
    commands: r.checks.map(clean),
    checks: [],
  };
}
