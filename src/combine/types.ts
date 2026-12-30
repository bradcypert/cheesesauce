import type { Task, Recipe } from "../tasks/types";

export type Picked = { id: string; tree: string };
export type Resolution = { key: string; result: string | null };
export type Selection = {
  projectSource?: string;
  feature?: string;
  picks: Picked[];
  resolutions: Resolution[];
};
export type Conflict = {
  draftIndex?: string;
  key: string;
  left: string | null;
  right: string | null;
  base: string | null;
  incoming: number;
  prior: number[];
  preferred?: [string, string];
};
export type FileInfo = {
  path: string;
  contributors: number[];
  kind: "Independent" | "Identical" | "Clean overlap" | "Conflict" | "Resolved";
};
export type Combined = {
  updates?: import("../features/updates").UpdateRecord[];
  coordinated?: boolean;
  feature?: string;
  sources: (Picked & { title: string; round: number })[];
  files: FileInfo[];
  original: string;
  resolutions: { key: string; path: string; result: string | null }[];
  stale?: string;
};
export type Preview = {
  stamp: string;
  changes: number;
  files: (FileInfo & { conflict?: Conflict; result?: string | null })[];
  project?: import("../projects/model").Snapshot;
  recipe?: Recipe;
  setupIssue?: string;
};
export type Suggestion = { result: string | null; explanation: string };
export type CombineAction =
  | ({ type: "previewGroup" } & Selection)
  | ({
      type: "resolveGroup";
      key: string;
      instruction: string;
      stamp: string;
    } & Selection)
  | ({
      type: "createGroup";
      stamp: string;
      title: string;
      checks: string[];
      offline: boolean;
    } & Selection)
  | { type: "cancelResolution"; stamp: string }
  | { type: "resolutionDraft"; id: string; key: string; value?: string | null };
export function input(t: Task): Picked {
  return { id: t.id, tree: t.revision!.tree };
}
export function unavailable(t: Task, first?: Task) {
  if (t.archived) return "Restore this task first";
  if (t.combined) return "Already a combination";
  if (t.phase !== "review" || t.review?.reviewing)
    return "Finish the current run";
  if (!t.revision?.patch) return "No changes to combine";

  if (first) {
    if (t.provider !== first.provider || t.account !== first.account)
      return "Different agent account";
    if (t.root !== first.root) return "Different checkout";
    if (t.base.sha !== first.base.sha) return "Different base commit";
  }
}
