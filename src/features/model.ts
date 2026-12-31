import { diagnosis } from "../recovery/model";
import {
  type Binding,
  type FeatureProject,
  type Integration,
  type Receipt,
  type Reference,
} from "./repositories";
import type { Task, Branch } from "../tasks/types";
import { taskStatus, matchesPull } from "../delivery/status";
import type { Picked, Resolution } from "../combine/types";

export type Step = {
  project?: string;
  key: string;
  title: string;
  goal: string;
  criteria: string;
  needs: { key: string; reason: string }[];
  existing?: string;
};
export type Breakdown = {
  projects?: FeatureProject[];
  title: string;
  outcome: string;
  checks: string[];
  steps: Step[];
  mode: "one" | "separate";
};
export type Feature = Breakdown & {
  batch?: import("../ideas/batch").Batch;
  bindings?: Binding[];
  history?: Receipt[];
  merge?: import("./merges").MergeBatch;
  id: string;
  version: number;
  updated: number;
  root: string;
  base: Branch;
  source: NonNullable<Task["sourceSession"]>;
  provider: string;
  account: string;
  model: string;
};
export type Membership = {
  inputApproval?: number;
  batch?: number;
  project?: string;
  external?: string[];
  references?: Reference[];
  retained?: string[];
  generation: number;
  id: string;
  key: string;
  inputs: Picked[];
  start?: string;
  spec: string;
  resolutions?: Resolution[];
  deliveryOf?: Picked;
};
export type FeatureAction =
  | { type: "features" }
  | {
      type: "distribute";
      owner: import("../explore/types").Owner;
      plan: Breakdown;
    }
  | {
      type: "featureReference";
      feature: string;
      version: number;
      key: string;
      input: Picked;
      path: string;
    }
  | {
      type: "integration";
      feature: string;
      version: number;
      plan: Integration;
      inputs: string;
    }
  | { type: "stopIntegration"; feature: string }
  | { type: "editFeature"; feature: string; version: number; plan: Breakdown }
  | {
      type: "prepareStep";
      feature: string;
      version: number;
      key: string;
      resolutions: Resolution[];
      inputs: Picked[];
      references?: Reference[];
    }
  | {
      type: "prepareBranch";
      feature: string;
      version: number;
      key: string;
      source: Picked;
      target?: string;
      resolutions?: Resolution[];
    }
  | { type: "featureDiff"; id: string; inherited: boolean };

function field(x: unknown, limit = 4000) {
  if (
    typeof x !== "string" ||
    !x.trim() ||
    x.length > limit ||
    x.includes("\0")
  )
    throw Error("Complete all fields and keep descriptions concise.");
  return x.trim();
}
function key(x: unknown) {
  const v = field(x, 64);
  if (!/^[a-zA-Z0-9_-]+$/.test(v)) throw Error("Use a short unique task key.");
  return v;
}
export function validateProjects(plan: Breakdown) {
  if (plan.projects === undefined) {
    if (plan.steps.some((s) => s.project !== undefined))
      throw Error("Restore the selected projects.");
    return;
  }
  if (
    !Array.isArray(plan.projects) ||
    plan.projects.length < 2 ||
    plan.projects.length > 12 ||
    plan.mode !== "one"
  )
    throw Error("Choose 2 to 12 projects with one draft PR per repository.");
  const ids = new Set<string>();
  const projects = plan.projects.map((p) => {
    if (
      !p ||
      typeof p.id !== "string" ||
      !/^[-\w]{1,64}$/.test(p.id) ||
      ids.has(p.id) ||
      !Number.isSafeInteger(p.version) ||
      typeof p.name !== "string" ||
      !p.name.trim() ||
      p.name.length > 256 ||
      typeof p.base?.name !== "string" ||
      !p.base.name ||
      ["HEAD", "Commit"].includes(p.base.name) ||
      typeof p.base.sha !== "string" ||
      !/^([a-f0-9]{40}|[a-f0-9]{64})$/.test(p.base.sha) ||
      typeof p.reason !== "string" ||
      p.reason.length > 500
    )
      throw Error(
        "Choose distinct saved repositories with named target branches.",
      );
    ids.add(p.id);
    if (!plan.steps.some((s) => s.project === p.id))
      throw Error("Assign at least one task to " + p.name + ".");
    return {
      id: p.id,
      name: p.name,
      version: p.version,
      base: { name: p.base.name, sha: p.base.sha },
      reason: p.reason.trim(),
    };
  });
  if (plan.steps.some((s) => !s.project || !ids.has(s.project) || s.existing))
    throw Error(
      "Assign every task to one selected repository. Remove standalone task links first.",
    );
  return projects;
}
export function validateBreakdown(
  p: Breakdown,
  allowSingle = false,
): Breakdown {
  if (
    !Array.isArray(p?.steps) ||
    p.steps.length < (allowSingle ? 1 : 2) ||
    p.steps.length > 12
  )
    throw Error(
      allowSingle
        ? "Choose 1 to 12 tasks for this idea."
        : "Choose 2 to 12 tasks for this feature.",
    );
  if (
    !Array.isArray(p.checks) ||
    p.checks.length > 12 ||
    !["one", "separate"].includes(p.mode)
  )
    throw Error("Check the delivery choice and enter up to 12 checks.");
  const steps = p.steps.map((s) => {
    if (!Array.isArray(s?.needs) || s.needs.length > 11)
      throw Error("Check the task dependencies.");
    const needs = s.needs.map((n) => ({
      key: key(n.key),
      reason: field(n.reason, 500),
    }));
    if (new Set(needs.map((n) => n.key)).size !== needs.length)
      throw Error("Remove duplicate dependencies.");
    return {
      key: key(s.key),
      project: s.project === undefined ? undefined : key(s.project),
      title: field(s.title, 256),
      goal: field(s.goal),
      criteria: field(s.criteria),
      needs,
      existing: s.existing === undefined ? undefined : key(s.existing),
    };
  });
  if (new Set(steps.map((s) => s.key)).size !== steps.length)
    throw Error("Each task needs a unique key.");
  const links = steps.flatMap((s) => (s.existing ? [s.existing] : []));
  if (new Set(links).size !== links.length)
    throw Error("Link each existing task only once.");
  const plan = {
    projects: validateProjects({ ...p, steps }),
    title: field(p.title, 256),
    outcome: field(p.outcome),
    mode: steps.length === 1 ? ("separate" as const) : p.mode,
    steps,
    checks: p.checks.map((c) => field(c, 2048)),
  };
  if (
    plan.checks.some((c) => /[\x00-\x1f\x7f\u202A-\u202E\u2066-\u2069]/.test(c))
  )
    throw Error("Enter one command per line.");
  order(plan);
  return plan;
}
export function order(plan: Breakdown, roots = plan.steps) {
  const sorted: Step[] = [];
  function visit(s: Step, path: Step[]) {
    if (sorted.includes(s)) return;
    if (path.includes(s))
      throw Error(
        "Dependency cycle · " +
          [...path.slice(path.indexOf(s)), s].map((x) => x.title).join(" → "),
      );
    for (const n of s.needs) {
      const parent = plan.steps.find((x) => x.key === n.key);
      if (!parent)
        throw Error(
          s.title +
            " needs a missing task (" +
            n.key +
            "). Restore it or remove the dependency.",
        );
      visit(parent, [...path, s]);
    }
    sorted.push(s);
  }
  roots.forEach((s) => visit(s, []));
  return sorted;
}
export const parents = (f: Breakdown, s: Step) => order(f, [s]).slice(0, -1);
export function spec(s: Step, f: Feature) {
  return JSON.stringify([
    f.outcome,
    s.title,
    s.goal,
    s.criteria,
    s.needs.map((n) => [n.key, n.reason]),
    s.existing,
    ...(s.project
      ? [
          f.projects?.find((p) => p.id === s.project)?.base,
          s.project,
          f.projects?.find((p) => p.id === s.project)?.version,
        ]
      : []),
  ]);
}
export const accepted = (t?: Task) =>
  !!t?.revision?.patch &&
  t.phase === "review" &&
  !t.review?.reviewing &&
  t.review?.accepted === t.revision.tree;
export function taskFor(f: Feature, s: Step, tasks: Task[]) {
  return s.existing
    ? tasks.find((t) => t.id === s.existing)
    : tasks
        .filter(
          (t) =>
            t.feature?.id === f.id &&
            t.feature.key === s.key &&
            !t.feature.deliveryOf,
        )
        .sort(
          (a, b) => (b.feature!.generation ?? 0) - (a.feature!.generation ?? 0),
        )[0];
}
export function progress(f: Feature, tasks: Task[]) {
  const done = new Map<string, boolean>();
  return order(f).map((s) => {
    const task = taskFor(f, s, tasks),
      inputs = parents(f, s).map((p) => taskFor(f, p, tasks));
    const blocked = s.needs
      .filter((n) => !done.get(n.key))
      .map((n) => f.steps.find((x) => x.key === n.key)!);
    const stale =
      !!task?.feature &&
      (task.feature.spec !== spec(s, f) ||
        !!blocked.length ||
        task.feature.inputs.length !== inputs.length ||
        inputs.some(
          (t, i) =>
            t?.id !== task.feature!.inputs[i].id ||
            t?.revision?.tree !== task.feature!.inputs[i].tree,
        ));
    const ok = accepted(task) && !stale;
    done.set(s.key, ok);
    const branch = inputs.length
      ? tasks.find(
          (t) =>
            t.feature?.id === f.id &&
            !!t.feature.deliveryOf &&
            t.feature.deliveryOf.id === task?.id &&
            !!task &&
            t.feature.deliveryOf.tree === task.revision?.tree,
        )
      : task;
    const merged =
      !!branch &&
      matchesPull(branch) &&
      branch.delivery?.lifecycle?.stage === "merged";
    const status = blocked.length
      ? "Waiting for " + blocked.map((x) => x.title).join(", ")
      : stale
        ? "Rebuild needed"
        : !task
          ? f.batch?.holds.some(
              (h) => h.key === s.key && h.recheck === f.version,
            )
            ? "Review changed prerequisites"
            : "Ready to plan"
          : (diagnosis(task)?.title ??
            (task.checks.some((c) => c.status === "failed") && !task.changed
              ? "Check failed"
              : taskStatus(task)));
    return { s, task, blocked, stale, ok, status, branch, merged };
  });
}
export function combinedFor(f: Feature, tasks: Task[], project?: string) {
  const rows = progress(f, tasks).filter((r) => r.s.project === project);
  return tasks
    .filter(
      (t) =>
        t.combined?.feature === f.id &&
        !t.combined.stale &&
        t.combined.sources.length === rows.length &&
        rows.every(
          ({ task, ok }, i) =>
            ok &&
            task?.id === t.combined!.sources[i].id &&
            task.revision?.tree === t.combined!.sources[i].tree,
        ),
    )
    .sort(
      (a, b) =>
        Number(!!b.delivery?.commits.length) -
        Number(!!a.delivery?.commits.length),
    )[0];
}
export function nextRow(rows: ReturnType<typeof progress>) {
  return (
    rows.find(
      (r) =>
        !r.blocked.length &&
        !r.ok &&
        (r.stale ||
          r.task?.phase === "review" ||
          r.task?.phase === "paused" ||
          r.task?.queue?.hold),
    ) ??
    rows.find(
      (r) =>
        !r.blocked.length && !r.ok && (!r.task || r.task.phase === "draft"),
    ) ??
    rows.find((r) => !r.ok) ??
    rows.find((r) => !r.merged) ??
    rows[0]
  );
}
