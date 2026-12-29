import { useStart } from "../schedules/Once";
import { Note } from "../design/Controls";
import { useState } from "react";
import {
  ArrowUpToLine,
  ArrowDownToLine,
  CirclePause,
  Play,
  X,
} from "lucide-react";
import { message } from "../issues/components";
import type { Task, TaskAction, TaskBridge } from "./types";
type Command = Extract<TaskAction, { type: "queue" }>["operation"];
export function QueueActions({
  task: t,
  act,
}: {
  task: Task;
  act: TaskBridge["act"];
}) {
  const [busy, wait] = useState(false),
    [error, warn] = useState("");
  const q = t.queue;
  const timing = useStart(q?.schedule?.at),
    [editing, edit] = useState(false);
  if (!q) return null;
  async function send(operation: Command) {
    wait(true);
    warn("");
    try {
      await act({
        type: "queue",
        operation,
        id: t.id,
        entry: q!.id,
        schedule: operation === "reschedule" ? timing.start : undefined,
        conflict: q!.conflict,
      });
      edit(false);
    } catch (e) {
      warn(message(e));
    } finally {
      wait(false);
    }
  }
  return (
    <div className="activity-actions">
      {q.hold === "conflict" && q.conflict && (
        <button disabled={busy} onClick={() => send("separate")}>
          Allow overlap in separate worktrees
        </button>
      )}
      {q.schedule ? (
        <>
          {editing ? (
            <>
              {timing.control}
              <button
                disabled={busy || !timing.start}
                onClick={() => send("reschedule")}
              >
                Save time
              </button>
            </>
          ) : (
            <button disabled={busy} onClick={() => send("now")}>
              <Play />
              Run once now
            </button>
          )}
          <button disabled={busy} onClick={() => edit(!editing)}>
            {editing ? "Back" : "Reschedule"}
          </button>
        </>
      ) : q.hold ? (
        q.hold !== "stale" && (
          <button disabled={busy} onClick={() => send("resume")}>
            <Play />
            {q.hold === "conflict" ? "Check again" : "Resume queue entry"}
          </button>
        )
      ) : (
        <>
          <button disabled={busy} onClick={() => send("hold")}>
            <CirclePause />
            Hold
          </button>
          <button
            disabled={busy}
            title="Move to front"
            onClick={() => send("first")}
          >
            <ArrowUpToLine />
            First
          </button>
          <button
            disabled={busy}
            title="Move to end"
            onClick={() => send("last")}
          >
            <ArrowDownToLine />
            Last
          </button>
        </>
      )}
      <button disabled={busy} onClick={() => send("remove")}>
        <X />
        {q.schedule
          ? q.hold
            ? "Skip"
            : "Cancel start"
          : q.hold === "stale"
            ? t.combined
              ? "Return to review"
              : "Return to plan"
            : "Dequeue"}
      </button>
      {error && <Note tone="danger">{error}</Note>}
    </div>
  );
}
