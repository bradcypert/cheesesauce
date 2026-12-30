import { Modal } from "../design/Controls";
import { useState, type ReactNode } from "react";
import { ArrowLeft, PanelLeft, Plus, ClipboardList } from "lucide-react";
import type { Task } from "../tasks/types";
import { Rich } from "../issues/components";
import { nextStep } from "../delivery/types";

export type TaskNavigation = {
  related: ReactNode;
  back: () => void;
  toggle: () => void;
  capture: (text?: string) => void;
  backLabel?: string;
  fromHome?: boolean;
  fromActivity?: boolean;
};
export function TaskHeader({
  task: t,
  related,
  back,
  toggle,
  capture,
  backLabel,
  fromHome,
  fromActivity,
  children,
}: TaskNavigation & { task: Task; children?: ReactNode }) {
  const [context, inspect] = useState(false);
  const label = fromActivity
    ? "previous view"
    : (backLabel ?? (fromHome ? "Home" : t.local ? "session" : "issues"));
  const stage = t.archived
    ? "Archived"
    : t.phase === "review" && t.revision
      ? t.review?.accepted === t.revision.tree
        ? {
            commit: "Commit",
            push: "Push",
            draft: "Draft PR",
            feedback: "Delivery",
          }[nextStep(t.revision.tree, t.delivery)]
        : "Review"
      : ["planning", "draft"].includes(t.phase)
        ? "Plan"
        : "Run";
  return (
    <div className="i-top task-header">
      <button onClick={toggle} aria-label="Toggle sidebar">
        <PanelLeft />
      </button>
      <button
        onClick={back}
        aria-label={"Back to " + label}
        title={"Back to " + label}
      >
        <ArrowLeft />
      </button>
      <button
        className="task-context"
        aria-label="Task context"
        title="Original request and plan"
        onClick={() => inspect(true)}
      >
        <ClipboardList />
        <span>{t.scope.project.title ?? t.scope.project.name}</span>
        <b>{t.issue.display}</b>
      </button>
      <span className="task-stage">{stage}</span>
      <div className="spacer" />
      {related}
      {children}
      <button
        className="task-capture"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => capture()}
        aria-label="New issue"
        title="New issue"
      >
        <Plus />
        <span>New issue</span>
      </button>
      {context && (
        <Modal title="Task context" close={() => inspect(false)}>
          <div className="i-pad i-scroll task-source">
            <small>
              {t.local ? "Local task" : "Original issue"} ·{" "}
              {t.scope.project.name} {t.issue.display}
            </small>
            <h2>{t.issue.title}</h2>
            <Rich text={t.issue.body || "No description."} />
            {t.links?.map((l) => (
              <p key={l.scope.provider + l.scope.user.id + l.id}>
                {l.scope.project.name} · {l.display} {l.title}
              </p>
            ))}
            {!!t.version && (
              <>
                <h3>
                  {t.approved === t.version ? "Approved plan" : "Plan"} · v
                  {t.version}
                </h3>
                <Rich text={t.plan.body} />
                {[...t.plan.files, ...t.plan.checks].map((text, i) => (
                  <code key={i}>{text}</code>
                ))}
              </>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
