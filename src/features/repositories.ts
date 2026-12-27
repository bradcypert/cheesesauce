import type { Branch, Task } from "../tasks/types";
import type { Snapshot } from "../projects/model";
import {
  progress,
  nextRow,
  combinedFor,
  type Breakdown,
  type Feature,
} from "./model";
import { matchesPull, taskStatus } from "../delivery/status";

export type FeatureProject = {
  id: string;
  version: number;
  name: string;
  base: Branch;
  reason: string;
};
export type Binding = { root: string; identity: string; setup: Snapshot };
export type Stage = {
  project: string;
  dir: string;
  command: string;
  output?: string;
  from?: string;
};
export type Integration = { expected: string; stages: Stage[] };
export type Receipt = {
  plan: Integration;
  at: number;
  inputs: string;
  revisions: { name: string; tree: string; branch: string; sha: string }[];
  passed: boolean;
  output: string;
  failed?: string;
  files: { project: string; name: string; hash: string }[];
};
export type Reference = {
  id: string;
  tree: string;
  path: string;
  text: string;
};

export function planningContext(plan: Breakdown) {
  return {
    outcome: plan.outcome,
    repositories: plan.projects?.map(({ name }, i) => ({
      number: i + 1,
      name,
    })),
    tasks: plan.steps.map(({ key, title, goal, criteria, needs }) => ({
      key,
      title,
      goal,
      criteria,
      needs,
    })),
  };
}
export function candidates(f: Feature, tasks: Task[]) {
  return (f.projects ?? []).map((project) => {
    const task = combinedFor(f, tasks, project.id);
    const merged =
      !!task &&
      matchesPull(task) &&
      task.delivery?.lifecycle?.stage === "merged";
    return { project, task, merged };
  });
}
export function requirements(f: Feature, project: string) {
  const setup = f.bindings?.find((b) => b.setup.id === project);
  return setup?.root === f.root ? f.checks : [];
}
export function integrationInputs(f: Feature, tasks: Task[]) {
  const rows = candidates(f, tasks);
  if (
    !rows.length ||
    rows.some(
      ({ project, task: t }) =>
        !t ||
        t.phase !== "review" ||
        !t.revision ||
        t.changed ||
        t.review?.reviewing ||
        t.project?.id !== project.id ||
        t.checks.some((c) => c.status !== "passed") ||
        [...t.plan.checks, ...requirements(f, project.id)].some(
          (cmd) =>
            !t.checks.some((c) => c.status === "passed" && c.command === cmd),
        ),
    )
  )
    return;
  return JSON.stringify(
    rows.map(({ project, task: t }) => [
      project.id,
      project.base,
      t!.id,
      t!.revision!.tree,
      t!.combined!.sources,
      t!.project,
      t!.checks.map((c) => c.command),
    ]),
  );
}
export function verified(f: Feature, tasks: Task[]) {
  const last = f.history?.[0];
  return !!last?.passed && last.inputs === integrationInputs(f, tasks);
}
export function overview(f: Feature, tasks: Task[]) {
  const rows = candidates(f, tasks);
  const pending = rows.filter((r) => !r.merged);
  const work = progress(f, tasks);
  if (work.some((r) => !r.ok)) {
    const next = nextRow(work);
    return next.s.title + " · " + next.status;
  }
  if (!pending.length)
    return (
      "All PRs merged · " +
      rows.filter((r) => r.task?.delivery?.lifecycle?.release).length +
      " of " +
      rows.length +
      " released"
    );
  const missing = pending.find((r) => !r.task);
  if (missing) return "Prepare " + missing.project.name + " for review";
  const outdated = rows.find(
    (r) => r.task?.delivery?.lifecycle && !matchesPull(r.task),
  );
  if (outdated) return "Review changed PR · " + outdated.project.name;
  const published = rows.filter((r) => r.task?.delivery?.pull).length;
  const inputs = integrationInputs(f, tasks);
  if (!inputs) return "Review outstanding repository checks";
  if (!verified(f, tasks))
    return f.history?.[0]?.inputs === inputs
      ? "Integration check failed"
      : "Run shared check";
  const attention = pending.find(
    (r) =>
      r.task?.delivery?.ci?.state === "failed" ||
      r.task?.delivery?.ci?.unanswered ||
      r.task?.delivery?.ci?.state === "moved",
  );
  if (attention)
    return (
      attention.project.name +
      " · " +
      (attention.task?.delivery?.ci?.unanswered
        ? "Review feedback"
        : "CI " + attention.task?.delivery?.ci?.state)
    );
  const next = pending.find((r) => !r.task?.delivery?.pull) ?? pending[0];
  return (
    (published === rows.length
      ? rows.length - pending.length + " of " + rows.length + " merged"
      : published + " of " + rows.length + " PRs open") +
    " · " +
    next.project.name +
    " · " +
    taskStatus(next.task!)
  );
}

export function setupName(target: { manager: string; dir: string }) {
  const label = target.manager === "manual" ? "Manual checks" : target.manager;
  return target.dir === "." ? label : label + " in " + target.dir;
}
