import type { Selection } from "../memory/model";
import type { Assignment, Plan, RunOptions, Task } from "../tasks/types";
import type { Audience } from "../workspace/model";
import type { Calendar, Occurrence } from "./time";
export type Recipe = Calendar & {
  project: string;
  version: number;
  title: string;
  plan: Plan;
  executor: Assignment;
  repairs: RunOptions["repairs"];
  memory?: Selection;
};
export type Sample = {
  recipe: Recipe;
  branch: string;
  sha: string;
  setup: string[];
  checks: string[];
  stamp: string;
  name: string;
};
export type Routine = Audience &
  Sample & {
    id: string;
    revision: number;
    token: string;
    next: Occurrence;
    paused?: boolean;
    missed?: { first?: number; at: number; count: number; reason: string };
  };
export type RunSource = {
  id: string;
  revision: number;
  at: number;
  manual: boolean;
};
type Target = { id: string; token: string };
export type Request =
  | { op: "preview"; recipe: Recipe }
  | { op: "enable"; recipe: Recipe; stamp: string; edit?: Target }
  | ({ op: "pause" | "resume" | "remove" | "run" | "skip" } & Target);
export function blocker(r: Routine, tasks: Task[]) {
  return tasks.find(
    (t) =>
      t.routine?.id === r.id &&
      ((t.phase !== "review" && t.phase !== "draft") ||
        t.review?.reviewing ||
        (t.revision?.patch && t.review?.accepted !== t.revision.tree)),
  );
}
