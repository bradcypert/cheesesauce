import type { Task } from "../tasks/types";
import type { Owner, Work } from "./types";

// A repeated save can return an existing task. Never overwrite its planning work.
export function freshTask(
  tasks: Task[],
  owner: Owner,
  item: Work,
  sha: string,
) {
  const task = tasks.find((t) => t.id === item.id);
  if (
    !task ||
    !owner.session ||
    task.sourceSession?.session !== owner.session ||
    task.account !== owner.account ||
    task.provider !== owner.provider ||
    !task.local ||
    task.base.sha !== sha ||
    task.archived ||
    task.phase !== "draft" ||
    task.version ||
    task.executor ||
    task.messages.length ||
    task.issue.title !== item.title.trim() ||
    task.issue.body !==
      item.goal.trim() + "\n\n## Acceptance criteria\n\n" + item.criteria.trim()
  )
    throw Error(
      "The saved task changed. Open it to review the latest version.",
    );
  return task;
}
