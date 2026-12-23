import { useState } from "react";
import { createPortal } from "react-dom";
import { Link2 } from "lucide-react";
import { Modal, Note, message } from "../issues/components";
import { sameScope, type Scope, type Issue } from "../issues/types";
import { phaseName, type Task, type TaskBridge } from "./types";

export function TaskLinks({
  scope,
  issue,
  tasks,
  act,
  open,
}: {
  scope: Scope;
  issue: Issue;
  tasks: Task[];
  act: TaskBridge["act"];
  open: (id: string) => void;
}) {
  const [show, toggle] = useState(false);
  const [busy, wait] = useState(false);
  const [error, warn] = useState("");
  const local = tasks.filter((t) => t.local);
  if (!local.length) return null;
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
      <button onClick={() => toggle(true)}>
        <Link2 />
        {count ? "Linked tasks (" + count + ")" : "Link task"}
      </button>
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
              {error && <Note>{error}</Note>}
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
                  <button
                    disabled={busy}
                    className={linked(t) ? "" : "i-primary"}
                    aria-label={
                      (linked(t) ? "Unlink " : "Link ") + t.issue.title
                    }
                    onClick={() => change(t)}
                  >
                    {linked(t) ? "Unlink" : "Link"}
                  </button>
                </div>
              ))}
            </div>
          </Modal>,
          document.body,
        )}
    </>
  );
}
