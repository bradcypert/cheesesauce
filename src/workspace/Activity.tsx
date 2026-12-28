import { Modal, Note } from "../design/Controls";
import { useState } from "react";
import {
  Activity,
  ArrowUpToLine,
  ArrowDownToLine,
  CirclePause,
  ChevronRight,
  CircleAlert,
  ListOrdered,
  Play,
  X,
} from "lucide-react";
import { message } from "../issues/components";
import type { Task, TaskAction, TaskBridge } from "../tasks/types";
import { taskItem, type Item } from "./model";
import { Elapsed } from "./view";

export function activity(list: Task[]) {
  return list
    .map((t) => ({ task: t, item: taskItem(t) }))
    .filter(({ item }) => item.group !== "Recent")
    .sort(
      (a, b) =>
        a.item.priority - b.item.priority || b.item.updated - a.item.updated,
    );
}
type Entries = ReturnType<typeof activity>;
export function ActivityButton({
  entries,
  open,
  compact = false,
}: {
  entries: Entries;
  open: () => void;
  compact?: boolean;
}) {
  const groups = ["Needs you", "Running", "Queued"].map((group) => ({
    group,
    titles: entries
      .filter((e) => e.item.group === group)
      .map((e) => e.item.title),
  }));
  return (
    <button
      aria-label="Task activity"
      aria-haspopup="dialog"
      title={
        "Task activity (" +
        (navigator.platform.includes("Mac") ? "⌘" : "Ctrl") +
        " ⇧ A)"
      }
      className={"activity-toggle" + (compact ? " compact" : "")}
      onMouseDown={(e) => e.preventDefault()}
      onClick={open}
    >
      <Activity />
      {!compact && <span>Activity</span>}
      {groups.map(({ group, titles }, i) =>
        compact || titles.length > 0 ? (
          <span
            key={group}
            data-group={group}
            className={titles.length ? "on" : ""}
            title={group + " · " + titles.join(", ")}
          >
            <b>{titles.length}</b>
            {compact ? group : ["waiting", "live", "queued"][i]}
          </span>
        ) : null,
      )}
    </button>
  );
}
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
        conflict: q!.conflict,
      });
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
      {q.hold ? (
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
        {q.hold === "stale"
          ? t.combined
            ? "Return to review"
            : "Return to plan"
          : "Dequeue"}
      </button>
      {error && <Note tone="danger">{error}</Note>}
    </div>
  );
}
export function ActivityPanel({
  entries,
  limit,
  act,
  open,
  combine,
  close,
}: {
  combine: () => void;
  entries: Entries;
  limit: number;
  act: TaskBridge["act"];
  open: (item: Item) => void;
  close: () => void;
}) {
  const [error, warn] = useState("");
  const [filter, select] = useState("All");
  const [origin] = useState(() => document.activeElement);
  function dismiss() {
    close();
    requestAnimationFrame(() => {
      if (origin instanceof HTMLElement && origin.isConnected)
        origin.focus({ preventScroll: true });
    });
  }
  const groups = ["Needs you", "Running", "Queued"];
  async function setLimit(n: number) {
    try {
      warn("");
      await act({ type: "limit", limit: n });
    } catch (e) {
      warn(message(e));
    }
  }
  return (
    <Modal title="Task activity" close={dismiss}>
      <div className="activity-tools">
        <label>
          Parallel coding runs
          <select
            aria-label="Parallel coding runs"
            value={limit}
            onChange={(e) => setLimit(Number(e.target.value))}
          >
            <option value="1">One at a time</option>
            <option value="2">Up to two</option>
          </select>
        </label>
        <small>
          Lowering the limit lets active runs finish. Planning and review stay
          available.
        </small>
        {error && <Note tone="danger">{error}</Note>}
        <nav className="activity-filters" aria-label="Filter task activity">
          {["All", ...groups].map((g) => (
            <button
              key={g}
              aria-pressed={filter === g}
              onClick={() => select(g)}
            >
              {g}{" "}
              <b>
                {
                  entries.filter((e) => g === "All" || e.item.group === g)
                    .length
                }
              </b>
            </button>
          ))}
          <div className="spacer" />
          <button onClick={combine} className="activity-combine">
            Test together
          </button>
        </nav>
      </div>
      <div className="i-scroll activity-rows" key={filter}>
        {!entries.length && (
          <p>
            No active tasks or pending decisions. Approved plans will appear
            here.
          </p>
        )}
        {groups.map((g) => {
          const rows = entries.filter((e) => e.item.group === g);
          if (filter !== "All" && g !== filter) return null;
          if (!rows.length)
            return filter === g && entries.length ? (
              <p key={g}>
                {g === "Needs you"
                  ? "No tasks need your attention."
                  : g === "Running"
                    ? "No tasks are running."
                    : "No plans are waiting for a slot."}
              </p>
            ) : null;
          const Icon =
            g === "Running"
              ? Activity
              : g === "Queued"
                ? ListOrdered
                : CircleAlert;
          return (
            <section key={g}>
              <h3
                data-tone={
                  g === "Running"
                    ? "agent"
                    : g === "Queued"
                      ? "muted"
                      : "attention"
                }
              >
                <Icon />
                {g} <span>{rows.length}</span>
              </h3>
              {rows.map(({ task: t, item: i }, index) => (
                <div key={t.id} className="activity-row">
                  <button className="activity-link" onClick={() => open(i)}>
                    <span className="activity-meta">
                      {g === "Queued" && <b>{index + 1}.</b>}
                      {i.project} {i.agent && " · " + i.agent}
                      <Elapsed since={i.started} />
                    </span>
                    <strong>{i.title}</strong>
                    <span className="activity-reason">{i.reason}</span>
                    {i.latest && <small>{i.latest}</small>}
                    <span className="activity-destination">
                      {t.queue
                        ? t.combined
                          ? "View checks"
                          : "View plan"
                        : i.action}
                      <ChevronRight />
                    </span>
                  </button>
                  {t.queue && <QueueActions task={t} act={act} />}
                </div>
              ))}
            </section>
          );
        })}
      </div>
    </Modal>
  );
}
