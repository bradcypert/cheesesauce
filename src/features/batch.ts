import { randomUUID } from "node:crypto";
import {
  assigned,
  type Assignment,
  type Result,
  type Task,
} from "../tasks/types";
import type { AgentProvider } from "../provider";
import { parents, progress, taskFor, type Feature } from "./model";
import {
  prerequisite,
  remaining,
  type Batch,
  type BatchPreview,
  type BatchAction,
  type ApprovedScope,
} from "./approval";
import { inspectCode, scopes } from "./inspection";
import type { Features } from "./service";
import {
  dependencyApproval,
  type DependencyApproval,
} from "../recovery/dependency";
import { input } from "../combine/types";
import { describe } from "../session";

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
function stamp(f: Feature, tasks: Task[]) {
  return JSON.stringify([
    f.version,
    f.batch,
    progress(f, tasks).map(({ s, task, stale }) => [
      s.key,
      stale,
      task && prerequisite(task),
    ]),
  ]);
}
type Ticket = {
  preview: BatchPreview;
  stamp: string;
  repositories: Awaited<ReturnType<Features["batchRepositories"]>>;
};

// Only the desktop can supply the staging callback. A manually prepared or
// dequeued task is never re-approved by a later wake or prerequisite review.
export class Batches {
  private active = new Map<string, Promise<void>>();
  private again = new Set<string>();
  constructor(
    private features: Features,
    private list: () => Task[],
    private stage: (t: Task) => void,
    private dispatch: () => void,
    private agent: (f: Feature, choice: Assignment) => AgentProvider,
  ) {}
  private previews = new Map<string, Ticket>();
  private inspections = new Map<string, AbortController>();
  changeAccount() {
    this.previews.clear();
    for (const controller of this.inspections.values()) controller.abort();
  }
  async handle(a: BatchAction): Promise<Result> {
    const f = this.features.get(a.feature);
    if (a.type === "cancelFeatureInspection") {
      this.inspections.get(f.id)?.abort();
      this.previews.delete(f.id);
      return { tasks: this.list() };
    }
    if (this.inspections.has(f.id))
      throw Error("Wait for the current inspection to finish.");
    if (a.type === "approveFeature") return this.review(f, a);
    const controller = new AbortController();
    this.inspections.set(f.id, controller);
    try {
      return await this.review(f, a, controller.signal);
    } finally {
      this.inspections.delete(f.id);
    }
  }
  private async review(
    f: Feature,
    a: Exclude<BatchAction, { type: "cancelFeatureInspection" }>,
    signal?: AbortSignal,
  ): Promise<Result> {
    if (f.version !== a.version) throw Error("Review the current feature.");
    const initial = stamp(f, this.list());
    const verify = () => {
      signal?.throwIfAborted();
      if (this.features.get(f.id) !== f || stamp(f, this.list()) !== initial)
        throw Error(
          "The feature or existing work changed. Inspect the remaining tasks again.",
        );
    };
    const rows = remaining(f, this.list());
    if (!rows.length) throw Error("No remaining tasks to approve.");
    const repositories = await this.features.batchRepositories(f);
    verify();
    const groups = repositories.flatMap((repo) => {
      const steps = rows
        .filter(({ s }) => !f.projects || s.project === repo.setup.id)
        .map(({ s }) => s);
      if (!steps.length) return [];
      // Only the approved feature description and this project's tasks belong in inspection.
      const document = {
        title: f.title,
        goal: f.outcome,
        steps: steps.map(({ key, title, goal, criteria, needs }) => ({
          key,
          title,
          goal,
          criteria,
          needs,
        })),
      };
      return [{ repo, document }];
    });
    if (a.type === "inspectFeature") {
      const preview: BatchPreview = { ticket: randomUUID(), repositories: [] };
      for (const { repo, document } of groups) {
        verify();
        const agent = this.agent(f, assigned(f));
        const data = await inspectCode(
          agent,
          f,
          document,
          repo.root,
          repo.base,
          repo.setup,
          signal,
        );
        preview.repositories.push({
          project: repo.setup,
          base: repo.base,
          ...data,
        });
      }
      verify();
      this.previews.set(f.id, { preview, stamp: initial, repositories });
      return { tasks: this.list(), batchPreview: preview };
    }
    const record = this.previews.get(f.id);
    if (
      !record ||
      a.ticket !== record.preview.ticket ||
      record.stamp !== initial ||
      !same(record.repositories, repositories)
    )
      throw Error(
        "The preview, checkouts or existing tasks changed. Inspect the remaining tasks again.",
      );
    if (!Array.isArray(a.scopes) || a.scopes.length !== rows.length)
      throw Error("Review every remaining task together.");
    await this.features.verifyBatchInputs(
      f,
      rows.map((r) => r.s),
    );
    verify();
    if (this.previews.get(f.id) !== record)
      throw Error("A newer preview is available. Review the current batch.");
    const version = (f.batch?.version ?? 0) + 1;
    const additions: ApprovedScope[] = [];
    for (const { repo, document } of groups) {
      const selected = a.scopes.filter((x) =>
        document.steps.some((s) => s.key === x?.key),
      );
      for (const { key, plan } of scopes(document, repo.setup, selected)) {
        const choice = selected.find((s) => s.key === key)!;
        if (!same(choice.plan, plan))
          throw Error(
            "Keep the required project checks and review the exact plan.",
          );
        const executor = assigned(choice.executor ?? assigned(f));
        this.agent(f, executor);
        const step = f.steps.find((s) => s.key === key)!;
        const ancestors = parents(f, step);
        const prior = ancestors.flatMap((s) => {
          const t = taskFor(f, s, this.list());
          return t ? [structuredClone(prerequisite(t))] : [];
        });
        additions.push({
          key,
          plan,
          executor,
          setup: repo.setup,
          approval: version,
          prior,
          reviewReferences:
            choice.reviewReferences === true &&
            ancestors.some((s) => s.project !== step.project),
        });
      }
    }
    if (additions.length !== rows.length)
      throw Error("Assign every task to a saved project.");
    verify();
    this.features.installBatch(f, {
      ...f.batch,
      version,
      project: f.batch?.project ?? repositories[0].setup,
      holds: f.batch?.holds ?? [],
      scopes: [...(f.batch?.scopes ?? []), ...additions],
    });
    this.previews.delete(f.id);
    await this.advance(f.id);
    return { tasks: this.list(), features: this.features.all() };
  }
  get busy() {
    return this.active.size > 0 || this.inspections.size > 0;
  }
  advance(id: string): Promise<void> {
    const existing = this.active.get(id);
    if (existing) {
      this.again.add(id);
      return existing;
    }
    const work = this.advanceReady(id).finally(() => {
      this.active.delete(id);
      if (this.again.delete(id)) return this.advance(id);
    });
    this.active.set(id, work);
    return work;
  }
  async release(a: DependencyApproval) {
    const f = this.features.get(a.feature);
    const batch = f.batch;
    const row = progress(f, this.list()).find((r) => r.s.key === a.key);
    const scope = batch?.scopes.find((s) => s.key === a.key);
    if (
      !batch ||
      !row ||
      !scope ||
      row.task ||
      row.blocked.length ||
      !batch.holds.some((h) => h.key === a.key && h.recheck === f.version)
    )
      throw Error("Refresh the held dependency first.");
    const verify = () => {
      const current = dependencyApproval(f, row.s, this.list());
      if (
        this.features.get(f.id) !== f ||
        a.version !== f.version ||
        JSON.stringify(a.inputs) !== JSON.stringify(current.inputs) ||
        JSON.stringify(a.scope) !== JSON.stringify(current.scope)
      )
        throw Error("The prerequisite or task scope changed. Review again.");
    };
    verify();
    const inputs = parents(f, row.s).map((p) =>
      input(taskFor(f, p, this.list())!),
    );
    const result = await this.features.handle(
      {
        type: "prepareStep",
        feature: f.id,
        key: a.key,
        version: f.version,
        inputs,
        resolutions: [],
        references: a.references,
      },
      (t) => {
        verify();
        this.stageScope(t, batch, scope, f.version);
      },
    );
    this.dispatch();
    return result;
  }
  private stageScope(
    t: Task,
    batch: Batch,
    scope: Batch["scopes"][number],
    inputApproval?: number,
  ) {
    t.version = 1;
    t.plan = structuredClone(scope.plan);
    t.project = structuredClone(scope.setup ?? batch.project);
    if (scope.executor) t.executor = assigned(scope.executor);
    t.feature!.batch = scope.approval ?? 1;
    if (inputApproval) t.feature!.inputApproval = inputApproval;
    this.stage(t);
  }
  private async advanceReady(id: string) {
    const f = this.features.get(id),
      batch = f.batch;
    if (!batch) return;
    for (const step of f.steps) {
      if (this.features.get(id) !== f) return;
      const tasks = this.list();
      const row = progress(f, tasks).find((r) => r.s === step)!;
      const scope = batch.scopes.find((s) => s.key === step.key);
      if (
        !scope ||
        step.existing ||
        row.blocked.length ||
        row.task ||
        batch.holds.some((h) => h.key === step.key)
      )
        continue;
      const inputs = parents(f, step).map((p) => taskFor(f, p, tasks)!);
      try {
        if (
          scope.reviewReferences ||
          inputs.some((t) => !approvedInput(f, t, scope))
        ) {
          this.features.holdStep(
            f,
            step.key,
            scope.reviewReferences
              ? "Review the accepted inputs and choose any reference files to share with this task."
              : "A prerequisite’s plan changed. Review the accepted inputs before starting this task.",
            f.version,
          );
          continue;
        }
        await this.features.handle(
          {
            type: "prepareStep",
            feature: id,
            version: f.version,
            key: step.key,
            inputs: inputs.map(input),
            resolutions: [],
          },
          (t) => {
            if (inputs.some((x) => !approvedInput(f, x, scope)))
              throw Error("Review the changed task scope.");
            this.stageScope(t, batch, scope);
          },
        );
        this.dispatch();
      } catch (e) {
        if (this.features.get(id) !== f) return;
        this.features.holdStep(f, step.key, describe(e));
      }
    }
  }
}
function approvedInput(f: Feature, t: Task, consumer: ApprovedScope) {
  const prior = consumer.prior?.find((p) => p.id === t.id);
  if (prior) {
    const current = prerequisite(t);
    // Acceptance of the expected plan is the one change authorized in advance.
    return (
      same(prior, { ...current, tree: prior.tree ?? undefined }) &&
      (!prior.tree || current.tree === prior.tree)
    );
  }
  const scope = f.batch?.scopes.find((s) => s.key === t.feature?.key);
  const project = scope?.setup ?? f.batch?.project;
  return (
    !!scope &&
    t.feature?.batch === (scope.approval ?? 1) &&
    t.feature.generation === 1 &&
    t.version === 1 &&
    same(assigned(t), scope.executor ?? assigned(f)) &&
    same(t.plan, scope.plan) &&
    t.project?.version === project?.version &&
    t.project?.id === project?.id
  );
}
