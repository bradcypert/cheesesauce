import type { Branch } from "../tasks/types";
import type { Scope } from "../issues/types";
import type { Audience } from "../workspace/model";

export type Context = {
  name: string;
  base: Branch;
  edits: string[];
  version: string;
};
export type Reference = {
  path: string;
  start: number;
  end: number;
  first: number;
  lines: string[];
  local: boolean;
};
export type Evidence = {
  context: Context;
  read: string[];
  references: Reference[];
  warnings: string[];
};
export type ChangePreview = {
  path: string;
  before: string | null;
  after: string | null;
};
export type Preview = {
  ticket: string;
  name: string;
  branches: Branch[];
  base: Branch;
  changes: ChangePreview[];
  skipped: number;
  current: boolean;
};
export type Work = {
  id: string;
  title: string;
  goal: string;
  criteria: string;
  kind: "local" | "github" | "linear";
  saved?: boolean;
};
export type Batch = {
  single?: boolean;
  messages: number[];
  items: Work[];
  version: string;
};
export type Owner = Audience & { session?: string; model: string };
export type Request =
  | { type: "planFeature"; messages: number[]; instruction: string }
  | {
      type: "saveFeature";
      version: string;
      id: string;
      message: number;
      plan: import("../features/model").Breakdown;
    }
  | { type: "choose"; project?: { id: string; version: number } }
  | { type: "preview"; ticket: string; ref: string }
  | { type: "bind"; ticket: string; paths: string[] }
  | {
      type: "propose";
      single?: boolean;
      messages: number[];
      instruction: string;
    }
  | { type: "keep"; item: Work; scope?: Scope };
export type Result = {
  root?: string;
  compatible?: string[];
  plan?: import("../features/model").Breakdown;
  feature?: string;
  preview?: Preview;
  session?: string;
};
export type ExploreBridge = (owner: Owner, request: Request) => Promise<Result>;
