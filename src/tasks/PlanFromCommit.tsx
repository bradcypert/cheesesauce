import { Button, Modal } from "../design/Controls";
import type { Task } from "./types";

export const draftInstruction =
  "Inspect the pinned commit and draft an implementation plan for this task.";

export function PlanFromCommit({
  task: t,
  tip,
  close,
  start,
}: {
  task: Task;
  tip: string;
  close: () => void;
  start: () => void;
}) {
  return (
    <Modal narrow title="Plan from the saved commit?" close={close}>
      <div className="i-pad">
        {tip !== t.base.sha && (
          <p>
            The checkout is now at <code>{tip.slice(0, 10)}</code>. This task
            still uses <code>{t.base.sha.slice(0, 10)}</code> from the
            discussion.
          </p>
        )}
        <p>
          {t.feature?.start
            ? "Planning and implementation include the accepted prerequisite code."
            : "Planning and implementation start from committed code only."}{" "}
          Local edits from the discussion stay in your original checkout.
        </p>
        <div className="i-line">
          <button onClick={close}>Cancel</button>
          <div className="spacer" />
          <Button onClick={start}>Plan from {t.base.sha.slice(0, 8)}</Button>
        </div>
      </div>
    </Modal>
  );
}
