import type { Routine, Sample, Request, RunSource } from "../schedules/model";
import type { Selection } from "../memory/model";
import type { Issue, Scope } from "../issues/types";

export type Branch = { name: string; sha: string };
export type Repository = {
  root: string;
  branches: Branch[];
  dirty: boolean;
  remote?: string;
  includesMerge?: string[];
  ticket: string;
};
export type Plan = { body: string; files: string[]; checks: string[] };
export type Recipe = {
  tool: "npm";
  lock: string;
  manifest: string;
  packages: number;
  command: string;
};
export type RunOptions = { repairs: 0 | 1 | 2; setup?: "offline" };
export type Attempt = {
  kind: "implementation" | "repair" | "checks" | "revision";
  tree: string;
  delta: string;
  checks: Check[];
  summary?: string;
  guidance: string[];
  started: number;
};
export type Run = {
  id: string;
  options: RunOptions;
  step: "setup" | "edit" | "check" | "repair";
  tree?: string;
  remaining: number;
  pause?: boolean;
  guidance: string[];
  used: number;
  attempts: Attempt[];
  cacheMiss?: boolean;
  priorChecks?: Check[];
  setupOutput?: string;
  ready?: boolean;
  reason?: string;
  failure?: string;
  started: number;
};
export type Phase =
  | "queued"
  | "paused"
  | "preparing"
  | "planning"
  | "draft"
  | "implementing"
  | "testing"
  | "review";
export type Check = {
  command: string;
  status: "running" | "passed" | "failed" | "skipped" | "cancelled";
  output: string;
  code?: number;
};
export type Revision = {
  delta?: string;
  patch: string;
  tree: string;
  captured: number;
  stats: string;
};
export type TaskLink = Pick<Issue, "id" | "display" | "title"> & {
  scope: Scope;
  key?: string;
};
export type QueueEntry = {
  schedule?: import("../schedules/time").Start;
  memory?: Selection;
  id: string;
  order: number;
  since: number;
  options: RunOptions;
  approval: string;
  identity: string;
  tip?: string;
  hold?: "missed" | "manual" | "restart" | "conflict" | "stale";
  reason?: string;
  allowOverlap?: string;
  conflict?: string;
};
export type Assignment = { provider: string; account: string; model: string };
export function assigned(
  t: Assignment & { executor?: Assignment },
): Assignment {
  const { provider, account, model } = t.executor ?? t;
  return { provider, account, model };
}
export function agentLabel(a: Assignment) {
  const name =
    a.provider === "codex"
      ? "Codex"
      : a.provider === "claude"
        ? "Claude Code"
        : a.provider;
  return name + " · " + a.model;
}
export type Task = {
  recovery?: import("../recovery/model").Recovery;
  alternatives?: import("../recovery/model").Alternative[];
  attemptName?: string;
  snapshotError?: string;
  archived?: number;
  restoredWorkspace?: string;
  requiresChecks?: boolean;
  release?: import("../archive/model").Release;
  memory?: Selection;
  // provider/account remain the workspace owner, even when another agent runs.
  executor?: Assignment;
  feature?: import("../features/model").Membership;
  combined?: import("../combine/types").Combined;
  started?: number;
  operation?: string;
  awaitingInput?: boolean;
  repositoryName?: string;
  checkoutIdentity?: string;
  queue?: QueueEntry;
  routine?: RunSource;
  scheduled?: import("../schedules/time").Start;
  id: string;
  provider: string;
  account: string;
  model: string;
  scope: Scope;
  issue: Issue;
  root: string;
  base: Branch;
  phase: Phase;
  version: number;
  plan: Plan;
  project?: import("../projects/model").Snapshot;
  recipe?: Recipe;
  installed?: {
    lock: string;
    manifest: string;
    runtime: string;
    modules: boolean;
  };
  setupIssue?: string;
  run?: Run;
  pastRuns?: Run[];
  approved?: number;
  messages: { role: "user" | "agent"; text: string }[];
  events: string[];
  checks: Check[];
  folder: string;
  branch: string;
  revision?: Revision;
  reviewedSnapshot?: Revision;
  review?: import("../review/types").ReviewState;
  fix?: import("../delivery/types").PullFix;
  delivery?: import("../delivery/types").Delivery;
  local?: boolean;
  parentId?: string;
  sourceSession?: (
    | { session: string; backlog?: never; idea?: never }
    | { backlog: true; session?: never; idea?: never }
    | { idea: string; session?: never; backlog?: never }
  ) & {
    message: number;
    edits: number;
    identity: string;
  };
  links?: TaskLink[];
  changed?: boolean;
  summary?: string;
  error?: string;
  updated: number;
};
// An interrupted implementation can reach review without producing a diff
// or running checks. A new pass still needs the current review confirmation.
export function canRetryImplementation(t: Task) {
  return !!(
    t.phase === "review" &&
    t.error &&
    !t.archived &&
    !t.changed &&
    !t.combined &&
    !!t.review &&
    !t.delivery?.commits.length &&
    !t.delivery?.pendingCommit &&
    !t.delivery?.pull &&
    t.approved &&
    t.approved === t.version &&
    t.plan.files.length &&
    t.run?.step === "edit" &&
    !t.run.attempts.length &&
    t.revision &&
    !t.revision.patch &&
    t.revision.tree === t.run.tree
  );
}
export function currentChecks(t: Task) {
  return t.changed || t.combined?.stale ? [] : t.checks;
}
export type TaskAction =
  | import("../recovery/dependency").DependencyApproval
  | import("../recovery/model").Action
  | import("../archive/model").ArchiveAction
  | {
      type: "routine";
      owner: import("../workspace/model").Audience;
      request: Request;
    }
  | {
      type: "reapproveMemory";
      id: string;
      previous: Selection;
      memory?: Selection;
    }
  | import("../features/merges").MergeAction
  | import("../features/updates").UpdateAction
  | {
      type: "dependencies" | "cancelDependencies";
      id: string;
      run: string;
      approval?: string;
    }
  | {
      type: "compareProject" | "applyProject";
      id: string;
      revision: number;
      expected?: string;
    }
  | { type: "toggleRestore"; id: string; revision: number; dir: string }
  | import("../features/approval").BatchAction
  | import("../features/model").FeatureAction
  | import("../combine/types").CombineAction
  | import("../delivery/types").DeliveryAction
  | import("../review/types").ReviewAction
  | {
      type: "import";
      executor?: Assignment;
      project?: { id: string; version: number };
      ticket: string;
      provider: string;
      model: string;
      checks: string[];
      base: Branch;
    }
  | { type: "checkBase"; id: string }
  | { type: "followUpBase"; id: string }
  | { type: "list" | "choose" }
  | { type: "limit"; limit: number }
  | {
      type: "queue";
      id: string;
      entry: string;
      schedule?: import("../schedules/time").Start;
      operation:
        | "reschedule"
        | "now"
        | "hold"
        | "resume"
        | "remove"
        | "first"
        | "last"
        | "separate";
      conflict?: string;
    }
  | {
      type: "linkIssue" | "unlinkIssue";
      id: string;
      scope: Scope;
      key: string;
      issueId: string;
    }
  | ((
      | { type: "start"; scope: Scope; key: string }
      | { type: "local"; parentId?: string; title: string; body: string }
    ) & {
      ticket: string;
      base: Branch;
      provider: string;
      model: string;
      instruction: string;
      memory?: Selection;
      executor?: Assignment;
    })
  | {
      type: "discuss" | "save" | "approve";
      memory?: Selection;
      executor?: Assignment;
      confirmedBase?: string;
      queueIfBusy?: boolean;
      schedule?: import("../schedules/time").Start;
      options?: RunOptions;
      id: string;
      version: number;
      plan: Plan;
      instruction?: string;
    }
  | {
      type: "steer" | "pause" | "resume" | "finish";
      id: string;
      run: string;
      instruction?: string;
      download?: boolean;
    }
  | {
      type: "rerun" | "fix";
      id: string;
      tree: string;
      reviewSerial: number;
      instruction?: string;
    }
  | { type: "stop"; id: string; operation: string }
  | { type: "refresh" | "open"; id: string };
export type Result = {
  recoveryPreview?: import("../recovery/model").Preview;
  inventory?: import("../archive/model").Inventory;
  outcomes?: import("../archive/model").Outcome[];
  restoreConflict?: string;
  routines?: Routine[];
  sample?: Sample;
  merges?: import("../features/merges").MergeReport;
  mergePreview?: import("../features/merges").MergePreview;
  impacts?: import("../features/updates").Impact[];
  comparison?: import("../features/updates").Comparison;
  reference?: import("../features/repositories").Reference;
  distribution?: import("../features/model").Breakdown;
  dependencies?: import("../dependencies/model").Readiness;
  reviewPreview?: { input: string; stamp: string };
  project?: import("../projects/model").Snapshot;
  batchPreview?: import("../features/approval").BatchPreview;
  features?: import("../features/model").Feature[];
  diff?: string;
  group?: import("../combine/types").Preview;
  suggestion?: import("../combine/types").Suggestion;
  draft?: string | null;
  limit?: number;
  tip?: string;
  preview?: import("../delivery/types").Preview;
  tasks: Task[];
  repository?: Repository;
  id?: string;
  error?: string;
};
export type TaskBridge = {
  act: (action: TaskAction) => Promise<Result>;
  subscribe: (
    fn: (tasks: Task[], limit?: number, routines?: Routine[]) => void,
  ) => () => void;
};
export const runningTask = (p: Phase) =>
  p === "preparing" ||
  p === "planning" ||
  p === "implementing" ||
  p === "testing";
export const phaseName: Record<Phase, string> = {
  queued: "Queued",
  preparing: "Preparing",
  paused: "Paused",
  planning: "Planning",
  draft: "Plan ready",
  implementing: "Implementing",
  testing: "Testing",
  review: "Awaiting review",
};
