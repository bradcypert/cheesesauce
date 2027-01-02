import { progress, type Feature } from "./model";
import {
  assigned,
  type Assignment,
  type Branch,
  type Plan,
  type Task,
} from "../tasks/types";
import type { Snapshot } from "../projects/model";

export type Scope = { key: string; plan: Plan };
export type Choice = Scope & {
  executor?: Assignment;
  reviewReferences?: boolean;
};
export type ApprovedScope = Choice & {
  // Older Ideas batches use the enclosing batch's version and project.
  approval?: number;
  setup?: Snapshot;
  prior?: ReturnType<typeof prerequisite>[];
};
export type Batch = {
  version: number;
  ideaVersion?: number;
  project: Snapshot;
  scopes: ApprovedScope[];
  holds: { key: string; reason: string; recheck?: number }[];
};
export type Inspection = {
  project: Snapshot;
  base: Branch;
  differences: string;
  read: string[];
  scopes: Scope[];
};
export type BatchPreview = { ticket: string; repositories: Inspection[] };
export type BatchAction = { feature: string; version: number } & (
  | { type: "inspectFeature" }
  | { type: "cancelFeatureInspection" }
  | { type: "approveFeature"; ticket: string; scopes: Choice[] }
);
export function remaining(f: Feature, tasks: Task[]) {
  return progress(f, tasks).filter(
    ({ s, task }) =>
      !task &&
      !s.existing &&
      !f.batch?.scopes.some((x) => x.key === s.key) &&
      !f.batch?.holds.some((h) => h.key === s.key),
  );
}
export function waitingFor(
  row: ReturnType<typeof progress>[number],
  choices: Choice[],
) {
  if (row.blocked.length) return row.status;
  if (choices.some((c) => c.key === row.s.key && c.reviewReferences))
    return "Waiting for reference selection";
  return undefined;
}
export function prerequisite(t: Task) {
  return {
    id: t.id,
    version: t.version,
    plan: t.plan,
    agent: assigned(t),
    generation: t.feature?.generation,
    tree: t.review?.accepted,
  };
}
