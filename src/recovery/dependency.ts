import { parents, taskFor, type Feature, type Step } from "../features/model";
import type { Task } from "../tasks/types";

// Bind the approval to the scope being released and every accepted ancestor.
// An edited plan can have the same Git tree as the plan it replaced.
export function dependencyApproval(f: Feature, step: Step, tasks: Task[]) {
  return {
    type: "approveDependency" as const,
    feature: f.id,
    version: f.version,
    key: step.key,
    scope: f.batch?.scopes.find((s) => s.key === step.key)?.plan,
    inputs: parents(f, step).map((p) => {
      const t = taskFor(f, p, tasks);
      return {
        id: t?.id,
        tree: t?.revision?.tree,
        branch: t?.branch,
        version: t?.version,
        serial: t?.review?.serial,
      };
    }),
  };
}
export type DependencyApproval = ReturnType<typeof dependencyApproval> & {
  references?: import("../features/repositories").Reference[];
};
