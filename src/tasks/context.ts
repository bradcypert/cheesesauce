import { projectChecks } from "../projects/model";
import type { Task } from "./types";

// Shared by the agent request and the local preview. Never pass the task record itself.
export function taskContext(t: Task) {
  return {
    issue: t.fix
      ? { title: t.fix.title, findings: t.fix.items }
      : { title: t.issue.title, body: t.issue.body, labels: t.issue.labels },
    externalReferences: t.feature?.references?.map(({ path, text }) => ({
      path,
      text,
    })),
    discussion: t.messages.slice(-16),
    plan: t.plan,
    projectChecks: t.project ? projectChecks(t.project) : undefined,
  };
}
