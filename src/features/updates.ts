import type { Preview, Resolution } from "../combine/types";
import type { Branch } from "../tasks/types";
import type { Delivery, Destination } from "../delivery/types";

export type UpdateRecord = {
  old: Branch;
  featureVersion: number;
  tree: string;
  folder: string;
  branch: string;
  delivery?: Delivery;
  workspace: string;
  offline?: boolean;
  target: string;
  candidate: string;
  resolutions: Resolution[];
  at: number;
};

export type Impact = {
  feature: string;
  project?: string;
  task?: string;
  name: string;
  base: Branch;
  local?: string;
  checked: number;
  remoteChecked?: number;
  remote?: string;
  destination?: Destination;
  published?: string;
  target?: string;
  problem?: string;
  incoming?: string[];
  overlaps?: string[];
  supplied?: string[];
  conflicts?: number;
  checks: string[];
  references: ReferenceChange[];
};
export type ReferenceChange = {
  task: string;
  title: string;
  path: string;
  previous: string;
  next?: string;
  stamp: string;
  retained?: boolean;
};
export const attention = (r: Impact) =>
  !!r.problem ||
  (!!r.target && r.target !== r.base.sha) ||
  r.references.some((x) => !x.retained);

export type Comparison = {
  impact: Impact;
  stamp: string;
  incoming: string;
  unpublished?: string;
  patch?: string;
  delta?: string;
  tree?: string;
  files: Preview["files"];
  setup: string[];
};
type Review = {
  check?: string;
  feature: string;
  id: string;
  resolutions: Resolution[];
};
export type UpdateAction =
  | {
      type: "incomingTarget";
      feature: string;
      project?: string;
      target: string;
    }
  | { type: "observeTargets"; feature: string; force?: boolean }
  | ({ type: "compareTarget" } & Review)
  | ({
      type: "resolveTarget";
      key: string;
      stamp: string;
      instruction: string;
    } & Review)
  | ({ type: "applyTarget"; stamp: string } & Review)
  | { type: "retainReference"; feature: string; id: string; stamp: string };
