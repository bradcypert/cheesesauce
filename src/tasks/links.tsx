import { Button, Modal, Note } from "../design/Controls";
import { useState } from "react";
import { createPortal } from "react-dom";
import { issueTasks } from "../workspace/projects";
import { taskItem } from "../workspace/model";
import { GitBranch, Link2 } from "lucide-react";
import { message } from "../issues/components";
import { sameScope, type Scope, type Issue } from "../issues/types";
import { phaseName, type Task, type TaskBridge } from "./types";

export function TaskLinks({
  scope,
  issue,
  tasks,
  act,
  open,
  plan,
}: {
  scope: Scope;
  issue: Issue;
  tasks: Task[];
  act: TaskBridge["act"];
  open: (id: string) => void;
  plan: () => void;
}) {
  const [show, toggle] = useState(false);
  const [busy, wait] = useState(false);
  const [error, warn] = useState("");
  const local = tasks.filter((t) => t.local && !t.archived);
  const existing = issueTasks(tasks, scope, issue.id);
  const linked = (t: Task) =>
    t.links?.some((l) => sameScope(l.scope, scope) && l.id === issue.id);
  const count = local.filter(linked).length;
  async function change(t: Task) {
    wait(true);
    warn("");
    try {
      await act({
        type: linked(t) ? "unlinkIssue" : "linkIssue",
        id: t.id,
        scope,
        key: issue.key,
        issueId: issue.id,
      });
    } catch (e) {
      warn(message(e));
    } finally {
      wait(false);
    }
  }
  return (
    <>
      {existing.map((t) => (
        <Button
          kind={existing.length === 1 ? "primary" : "quiet"}
          key={t.id}
          onClick={() => open(t.id)}
          title={t.issue.title}
        >
          <GitBranch />
          {taskItem(t).action}
          {existing.length > 1 ? " · " + t.issue.title : ""}
        </Button>
      ))}
      <Button kind={!existing.length ? "primary" : "quiet"} onClick={plan}>
        <GitBranch />
        {existing.length ? "Plan another task" : "Plan issue"}
      </Button>
      {!!local.length && (
        <button onClick={() => toggle(true)}>
          <Link2 />
          {count ? "Linked tasks (" + count + ")" : "Link task"}
        </button>
      )}
      {show &&
        createPortal(
          <Modal
            title={"Local tasks · " + issue.display}
            narrow
            close={busy ? undefined : () => toggle(false)}
          >
            <div className="i-pad">
              <b>{issue.title}</b>
              <p>
                Links stay on this device. Your plan, discussion and issue stay
                unchanged.
              </p>
              {error && <Note tone="danger">{error}</Note>}
            </div>
            <div className="i-scroll t-links">
              {local.map((t) => (
                <div key={t.id} className="i-line">
                  <button
                    disabled={busy}
                    onClick={() => open(t.id)}
                    title={t.root}
                  >
                    {t.issue.title}
                    <small>
                      {t.scope.project.name} · {phaseName[t.phase]}
                    </small>
                  </button>
                  <Button
                    disabled={busy}
                    kind={linked(t) ? "quiet" : "primary"}
                    aria-label={
                      (linked(t) ? "Unlink " : "Link ") + t.issue.title
                    }
                    onClick={() => change(t)}
                  >
                    {linked(t) ? "Unlink" : "Link"}
                  </Button>
                </div>
              ))}
            </div>
          </Modal>,
          document.body,
        )}
    </>
  );
}
