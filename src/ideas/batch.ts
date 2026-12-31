import {
  dependencyApproval,
  type DependencyApproval,
} from "../recovery/dependency";
import { input } from "../combine/types";
import { parents, progress, taskFor, type Feature } from "../features/model";
import type { Features } from "../features/service";
import type { Task } from "../tasks/types";
import { describe } from "../session";

export type Batch = {
  version: number;
  ideaVersion: number;
  project: import("../projects/model").Snapshot;
  scopes: import("./model").Scope[];
  holds: { key: string; reason: string; recheck?: number }[];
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
  ) {}
  get busy() {
    return this.active.size > 0;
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
    t.project = structuredClone(batch.project);
    t.feature!.batch = batch.version;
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
      if (
        row.blocked.length ||
        row.task ||
        batch.holds.some((h) => h.key === step.key)
      )
        continue;
      const inputs = parents(f, step).map((p) => taskFor(f, p, tasks)!);
      try {
        const revised = inputs.filter((t) => !approvedInput(f, t));
        if (revised.length) {
          if (
            revised.every(
              (t) =>
                t.recovery?.amendments.length &&
                t.feature?.batch === batch.version &&
                t.feature.generation === 1,
            )
          ) {
            this.features.holdStep(
              f,
              step.key,
              "A prerequisite’s plan changed. Review the accepted inputs before starting this task.",
              f.version,
            );
            continue;
          }
          throw Error(
            "A prerequisite was replanned. Review the next task manually.",
          );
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
            const scope = batch.scopes.find((s) => s.key === step.key);
            if (!scope || inputs.some((x) => !approvedInput(f, x)))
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
function approvedInput(f: Feature, t: Task) {
  const scope = f.batch?.scopes.find((s) => s.key === t.feature?.key);
  return (
    !!scope &&
    t.feature?.batch === f.batch?.version &&
    t.feature?.generation === 1 &&
    !t.executor &&
    t.model === f.model &&
    JSON.stringify(t.plan) === JSON.stringify(scope.plan) &&
    t.project?.version === f.batch?.project.version &&
    t.project?.id === f.batch?.project.id
  );
}
