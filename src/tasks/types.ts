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
export type Phase =
  "planning" | "draft" | "implementing" | "testing" | "review";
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
};
export type Task = {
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
  approved?: number;
  messages: { role: "user" | "agent"; text: string }[];
  events: string[];
  checks: Check[];
  folder: string;
  branch: string;
  revision?: Revision;
  reviewedSnapshot?: Revision;
  review?: import("../review/types").ReviewState;
  delivery?: import("../delivery/types").Delivery;
  local?: boolean;
  parentId?: string;
  links?: TaskLink[];
  changed?: boolean;
  summary?: string;
  error?: string;
  updated: number;
};
export type TaskAction =
  | import("../delivery/types").DeliveryAction
  | import("../review/types").ReviewAction
  | {
      type: "import";
      ticket: string;
      provider: string;
      model: string;
      checks: string[];
      base: Branch;
    }
  | { type: "followUpBase"; id: string }
  | { type: "list" | "choose" }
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
    })
  | {
      type: "discuss" | "save" | "approve";
      id: string;
      version: number;
      plan: Plan;
      instruction?: string;
    }
  | { type: "stop" | "refresh" | "open"; id: string };
export type Result = {
  preview?: import("../delivery/types").Preview;
  tasks: Task[];
  repository?: Repository;
  id?: string;
  error?: string;
};
export type TaskBridge = {
  act: (action: TaskAction) => Promise<Result>;
  subscribe: (fn: (tasks: Task[]) => void) => () => void;
};
export const runningTask = (p: Phase) =>
  p === "planning" || p === "implementing" || p === "testing";
export const phaseName: Record<Phase, string> = {
  planning: "Planning",
  draft: "Plan ready",
  implementing: "Implementing",
  testing: "Testing",
  review: "Awaiting review",
};
