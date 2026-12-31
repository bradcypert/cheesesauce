import type { Audience } from "../workspace/model";
import type { Task } from "../tasks/types";

export type Release = {
  state: "removing" | "released" | "restoring";
  head: string;
  tree: string;
  at: number;
  target?: { folder: string; branch: string };
};
export type Folder = {
  key: string;
  id: string;
  path: string;
  branch: string;
  tree?: string;
  head?: string;
  used: number;
  previous?: boolean;
  attempt?: boolean;
  bytes?: number;
  blocked?: string;
  keep?: string;
  suggested?: boolean;
  open?: boolean;
  released?: boolean;
  dependent?: string;
};
export type Inventory = { token: string; folders: Folder[] };
export type Outcome = { key: string; message: string; done: boolean };
export type ArchiveAction =
  | { type: "archiveTask"; id: string; updated: number }
  | { type: "restoreTask"; id: string; at: number; separate?: boolean }
  | { type: "storage"; owner: Audience; ids?: string[] }
  | {
      type: "cleanup";
      owner: Audience;
      token: string;
      items: { key: string; release: boolean }[];
    }
  | { type: "showFolder"; id: string; key: string };

export function pending(d: Task["delivery"]) {
  return (
    d?.pendingCommit ||
    d?.pendingPush ||
    d?.pendingDraft ||
    d?.pendingReady ||
    d?.mergeParent
  );
}
export function archiveBlock(t: Task) {
  if (
    t.phase !== "review" ||
    t.queue ||
    t.review?.reviewing ||
    t.review?.pending?.length ||
    t.checks.some((c) => c.status === "running")
  )
    return "Finish the active run or review first.";
  if (pending(t.delivery)) return "Reconcile the pending delivery first.";
}
export function size(bytes?: number) {
  if (bytes === undefined) return "Unknown size";
  const n = Math.min(4, Math.floor(Math.log2(Math.max(1, bytes)) / 10));
  return (
    (bytes / 1024 ** n).toLocaleString(undefined, {
      maximumFractionDigits: 1,
    }) +
    " " +
    ["B", "KiB", "MiB", "GiB", "TiB"][n]
  );
}
