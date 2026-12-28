import type { Destination, Pull, Lifecycle } from "../delivery/types";

export type MergeMethod = "MERGE" | "SQUASH" | "REBASE" | "QUEUE";
export const methodName: Record<MergeMethod, string> = {
  MERGE: "Merge commit",
  SQUASH: "Squash and merge",
  REBASE: "Rebase and merge",
  QUEUE: "Join merge queue",
};
export type MergeTarget = {
  destination: Destination;
  pull: Pull;
  branch: string;
};
export type QueueEntry = { id: string; state: string; position: number };
export type MergeObservation = {
  node: string;
  title: string;
  head: string;
  base: string;
  stage: Lifecycle["stage"];
  result?: { sha: string; tree: string; at: string; by?: string };
  methods: MergeMethod[];
  queueMethod?: string;
  entry?: QueueEntry;
  queueChecks?: string;
  canReady: boolean;
  blockers: string[];
  warnings: string[];
  checks: string[];
  review: string;
  evidence: string;
};
export type MergeWrite = {
  node: string;
  head: string;
  method: MergeMethod | "READY";
  headline?: string;
  body?: string;
};
export interface MergeHost {
  readiness(target: MergeTarget): Promise<MergeObservation>;
  submit(write: MergeWrite): Promise<{ entry?: string; sha?: string }>;
}
export type MergeRow = {
  project: string;
  name: string;
  task?: string;
  target?: MergeTarget;
  observation?: MergeObservation;
  blockers: string[];
  merged: boolean;
};
export type MergeStep = MergeWrite & {
  project: string;
  name: string;
  task: string;
  target: MergeTarget;
  base: string;
  tree: string;
  evidence: string;
  review: string;
  checks: string[];
  warnings: string[];
  queueMethod?: string;
  sent?: number;
  inspected?: boolean;
  entry?: string;
  expected?: string;
  result?: string;
};
export type MergeBatch = {
  id: string;
  local: string;
  steps: MergeStep[];
  paused?: string;
};
export type MergeReport = {
  rows: MergeRow[];
  batch?: MergeBatch;
  checked: number;
};
export type MergePreview = { token: string; steps: MergeStep[] };
export type MergeAction = {
  type: "featureMerges";
  feature: string;
} & MergeRequest;
export type MergeRequest =
  | { op: "status"; force?: boolean }
  | { op: "preview"; choices: { project: string; method: MergeMethod }[] }
  | { op: "ready"; project: string }
  | { op: "approve"; token: string }
  | { op: "stop" | "inspected"; batch: string };
export function pendingStep(batch?: MergeBatch) {
  return batch?.steps.find((s) => !s.result);
}
export function needsInspection(batch?: MergeBatch) {
  const step = pendingStep(batch);
  return !!(batch?.paused && step?.sent && !step.inspected);
}
export function eligible(rows: MergeRow[]) {
  const ready: MergeRow[] = [];
  for (const row of rows) {
    if (row.merged) continue;
    if (
      row.blockers.length ||
      !row.observation?.methods.length ||
      row.observation.entry
    )
      break;
    ready.push(row);
  }
  return ready;
}
export function mergeSummary(report: MergeReport) {
  const { batch, rows } = report,
    step = pendingStep(batch);
  if (step && batch?.paused) return "Paused · " + batch.paused;
  if (step) {
    const entry = rows.find((r) => r.project === step.project)?.observation
      ?.entry;
    return (
      step.name +
      " · " +
      (entry
        ? "Queued #" + entry.position
        : step.sent
          ? "Confirming merge"
          : "Preparing merge")
    );
  }
  const next = rows.find((r) => !r.merged);
  if (!next) return;
  if (next.observation?.entry)
    return next.name + " · Queued #" + next.observation.entry.position;
  const ready = eligible(rows);
  if (ready.length)
    return (
      "Review " + ready.length + (ready.length === 1 ? " merge" : " merges")
    );
  return next.name + " · " + (next.blockers[0] ?? "Check merge requirements");
}
