import type { Step } from "../features/model";
import type { Audience } from "../workspace/model";
import type { Branch } from "../tasks/types";
import type { Snapshot } from "../projects/model";

export const briefFields = {
  goal: "Goal",
  audience: "Who it’s for",
  examples: "Examples",
  constraints: "Constraints",
  exclusions: "Out of scope",
  decisions: "Decisions",
  questions: "Open questions",
};
export const planFields = {
  approach: "Approach",
  alternatives: "Alternatives and tradeoffs",
  risks: "Risks",
  success: "Success criteria",
};
export const fields = { title: "Title", ...briefFields, ...planFields };
export type Section = "brief" | "plan" | "tasks";
export type Field = keyof typeof fields;
export type Item = Omit<Step, "project" | "existing"> & {
  covers: string[];
  target?: number;
};
export type Paper = Record<Field, string> & { steps: Item[] };
export type Change = Partial<Paper>;
export type Entry = { role: "user" | "assistant"; text: string };
export type Idea = Audience & {
  id: string;
  version: number;
  updated: number;
  model: string;
  project?: string;
  scope?: { id: string; name: string }[];
  finished?: boolean;
  suggestion?: "task" | "plan" | "finish";
  session?: string;
  paper: Paper;
  messages: Entry[];
  planned?: string;
  split?: string;
  previous?: {
    paper: Paper;
    planned?: string;
    split?: string;
    fields: string[];
  };
  pending?: { patch: Change; section: Section; conflict: boolean };
};
export type Row = Pick<
  Idea,
  "id" | "updated" | "project" | "scope" | "finished"
> & {
  title: string;
  stage: string;
};
export type Scope = import("../features/approval").Scope;
export type Preview = {
  id: string;
  version: number;
  ticket: string;
  project: Snapshot;
  base: Branch;
  differences: string;
  scopes: Scope[];
  read: string[];
};
export type Target = { id: string; version: number };
export type Action =
  | { type: "list" }
  | {
      type: "create";
      model: string;
      text: string;
      project?: string;
      projects?: string[];
      session?: string;
      messages?: number[];
    }
  | { type: "open"; id: string }
  | ((
      | { type: "scope"; projects: string[] }
      | { type: "finish" | "reopen" }
      | { type: "createFeature"; projects: { id: string; version: number }[] }
      | { type: "edit"; patch: Change }
      | { type: "undo" | "keep" | "use" | "confirmPlan" | "confirmTasks" }
      | { type: "ask"; section: Section; text: string }
      | { type: "inspect"; project: string; projectVersion: number }
      | { type: "saveFeature"; project: string; projectVersion: number }
      | { type: "approve"; ticket: string; scopes: Scope[] }
    ) &
      Target);
export type Result = {
  rows?: Row[];
  idea?: Idea;
  preview?: Preview;
  feature?: string;
};
export type Bridge = (owner: Audience, action: Action) => Promise<Result>;
export const blank = (): Paper =>
  ({
    ...Object.fromEntries(Object.keys(fields).map((k) => [k, ""])),
    steps: [] as Item[],
  }) as Paper;
export function basis(p: Paper, section: "plan" | "tasks") {
  return JSON.stringify(
    (section === "plan" ? Object.keys(briefFields) : Object.keys(fields)).map(
      (k) => p[k as Field],
    ),
  );
}
export const lines = (text: string) =>
  text
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean);
export const uncovered = (p: Paper) =>
  lines(p.success).filter((x) => !p.steps.some((s) => s.covers.includes(x)));
export function readiness(i: Idea) {
  const p = i.paper;
  if (!p.title.trim() || !p.goal.trim())
    return "Give the idea a title and a goal.";
  if (!p.approach.trim() || !p.success.trim())
    return "Describe the approach and success criteria.";
  if (i.planned !== basis(p, "plan"))
    return "Review the plan against the updated brief.";
  if (!p.steps.length) return "Break the plan into tasks.";
  if (i.split !== basis(p, "tasks"))
    return "Review the tasks against the updated plan.";
  if (uncovered(p).length)
    return "Cover each success criterion with at least one task.";
  if (i.pending) return "Resolve the pending suggestion first.";
}
