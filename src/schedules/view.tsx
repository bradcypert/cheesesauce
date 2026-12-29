import { createContext, useContext, useState, type ReactNode } from "react";
import { CalendarClock, ChevronRight, Plus } from "lucide-react";
import { Button, Modal, Note, Status } from "../design/Controls";
import { useLibrary } from "../memory/view";
import { message } from "../issues/components";
import {
  agentLabel,
  phaseName,
  type Task,
  type TaskBridge,
} from "../tasks/types";
import { QueueActions } from "../tasks/QueueActions";
import { blocker, type Routine } from "./model";
import { when } from "./time";
import { Editor } from "./Editor";

type Panel = { project: string; editor?: { task?: Task; prior?: Routine } };
const Context = createContext<{
  show: (p: Panel) => void;
  routines: Routine[];
}>({ show: () => {}, routines: [] });
export function SchedulesButton({
  project,
  task,
}: {
  project: string;
  task?: Task;
}) {
  const { show } = useContext(Context);
  return (
    <button
      className="mem-button"
      onClick={() => show({ project, editor: task ? { task } : undefined })}
    >
      <CalendarClock />
      {task ? "New routine" : "Schedules"}
    </button>
  );
}
export function useMissed() {
  return useContext(Context).routines.filter((r) => r.missed);
}
export function Missed({ project }: { project?: string }) {
  const { show, routines } = useContext(Context);
  const pending = routines.filter(
    (r) => r.missed && (!project || r.recipe.project === project),
  );
  if (!pending.length) return null;
  return (
    <div className="s-missed">
      {pending.map((r) => (
        <button key={r.id} onClick={() => show({ project: r.recipe.project })}>
          <CalendarClock />
          <span>
            <strong>
              {r.name} · {r.recipe.title}
            </strong>
            <small>
              {r.missed!.count} missed ·{" "}
              {when({ at: r.missed!.at, zone: r.recipe.zone })}
            </small>
          </span>
          Review
          <ChevronRight />
        </button>
      ))}
    </div>
  );
}
type Props = {
  tasks: Task[];
  routines: Routine[];
  act: TaskBridge["act"];
  open: (id: string) => void;
  model: string;
  children: ReactNode;
};
export function ScheduleProvider({
  tasks,
  routines,
  act,
  open,
  model,
  children,
}: Props) {
  const { projects } = useLibrary();
  const [panel, show] = useState<Panel>();
  const p = projects.find((x) => x.id === panel?.project);
  const list = routines
    .filter((r) => r.recipe.project === panel?.project)
    .sort(
      (a, b) =>
        Number(!!b.missed) - Number(!!a.missed) || a.next.at - b.next.at,
    );
  const once = tasks
    .filter((t) => t.queue?.schedule && p && t.root === p.root)
    .sort((a, b) => a.queue!.schedule!.at - b.queue!.schedule!.at);
  function visit(id: string) {
    show(undefined);
    open(id);
  }
  return (
    <Context.Provider value={{ show, routines }}>
      {children}
      {panel && (
        <Modal
          title={
            panel.editor
              ? panel.editor.prior
                ? "Edit routine"
                : "New routine"
              : "Schedules"
          }
          close={() => show(undefined)}
        >
          {panel.editor && p ? (
            <Editor
              project={p}
              seed={panel.editor.task}
              prior={panel.editor.prior}
              act={act}
              model={model}
              back={() => show({ project: p.id })}
            />
          ) : (
            <div className="i-scroll s-body">
              <div className="s-heading">
                <h2>{p?.name ?? list[0]?.name}</h2>
                {p && (
                  <Button onClick={() => show({ ...panel, editor: {} })}>
                    <Plus />
                    New routine
                  </Button>
                )}
              </div>
              <small>
                Runs while Cheesesauce is open, including when minimized. Missed
                starts wait for you.
              </small>
              {!p && (
                <Note>
                  Project unavailable. Reconnect the saved checkout before
                  running again.
                </Note>
              )}
              {!once.length && !list.length && (
                <div className="s-empty">
                  <CalendarClock />
                  <h3>No scheduled work</h3>
                  <p>
                    Schedule an approved plan from Review &amp; run, or create a
                    routine that checks this project on a regular basis.
                  </p>
                </div>
              )}
              {once.map((t) => (
                <section className="s-entry" key={t.id}>
                  <button onClick={() => visit(t.id)}>
                    {t.issue.title}
                    <ChevronRight />
                  </button>
                  <p>{t.queue!.reason ?? when(t.queue!.schedule!)}</p>
                  <QueueActions task={t} act={act} />
                </section>
              ))}
              {list.map((r) => (
                <Entry
                  key={r.id}
                  r={r}
                  act={act}
                  tasks={tasks}
                  visit={visit}
                  edit={
                    p
                      ? () => show({ ...panel, editor: { prior: r } })
                      : undefined
                  }
                />
              ))}
            </div>
          )}
        </Modal>
      )}
    </Context.Provider>
  );
}
function Entry({
  r,
  act,
  tasks,
  visit,
  edit,
}: {
  r: Routine;
  act: TaskBridge["act"];
  tasks: Task[];
  visit: (id: string) => void;
  edit?: () => void;
}) {
  const { owner } = useLibrary();
  const [error, warn] = useState(""),
    [busy, wait] = useState(false),
    [confirm, remove] = useState(false);
  const blocked = blocker(r, tasks),
    history = tasks
      .filter((t) => t.routine?.id === r.id)
      .sort((a, b) => b.routine!.at - a.routine!.at);
  const date = (at: number) => when({ at, zone: r.recipe.zone });
  async function send(op: "run" | "pause" | "resume" | "skip" | "remove") {
    wait(true);
    warn("");
    try {
      await act({
        type: "routine",
        owner,
        request: { op, id: r.id, token: r.token },
      });
    } catch (e) {
      warn(message(e));
    } finally {
      wait(false);
    }
  }
  return (
    <section className="s-entry">
      <div className="s-heading">
        <h3>{r.recipe.title}</h3>
        <Status tone={r.paused ? "muted" : r.missed ? "attention" : "success"}>
          {r.paused ? "Paused" : r.missed ? "Missed" : "Enabled"}
        </Status>
      </div>
      <small>
        {agentLabel(r.recipe.executor)} · {r.branch} · v{r.revision}
      </small>
      {!r.paused && (
        <p>
          Next · {date(r.next.at)}
          {r.next.skipped && " (skipped by clock change)"}
        </p>
      )}
      {r.missed && (
        <Note>
          {r.missed.count} missed · {date(r.missed.at)}
          <br />
          {r.missed.reason}
        </Note>
      )}
      {blocked && (
        <button onClick={() => visit(blocked.id)}>
          View previous run · {phaseName[blocked.phase]}
          <ChevronRight />
        </button>
      )}
      <div className="s-tools">
        {confirm ? (
          <>
            <span>Remove schedule and keep past tasks?</span>
            <Button
              kind="danger"
              disabled={busy}
              onClick={() => send("remove")}
            >
              Confirm removal
            </Button>
            <button onClick={() => remove(false)}>Cancel</button>
          </>
        ) : (
          <>
            <Button
              kind="secondary"
              busy={busy}
              disabled={!!blocked || !edit}
              onClick={() => send("run")}
            >
              {r.missed ? "Run once now" : "Run now"}
            </Button>
            {(!r.paused || r.missed) && (
              <button disabled={busy} onClick={() => send("skip")}>
                {r.missed ? "Skip" : "Skip next"}
              </button>
            )}
            <button
              disabled={busy}
              onClick={() => send(r.paused ? "resume" : "pause")}
            >
              {r.paused ? "Resume" : "Pause"}
            </button>
            {edit && (
              <button disabled={busy} onClick={edit}>
                Edit
              </button>
            )}
            <button disabled={busy} onClick={() => remove(true)}>
              Remove
            </button>
          </>
        )}
      </div>
      {error && <Note tone="danger">{error}</Note>}
      {history.slice(0, 5).map((t) => (
        <button className="s-result" key={t.id} onClick={() => visit(t.id)}>
          <span>
            {date(t.routine!.at)}
            <small>
              {t.queue?.reason ??
                t.error ??
                (t.phase === "review"
                  ? t.checks.some((c) => c.status === "failed")
                    ? "Checks failed"
                    : t.revision?.patch
                      ? "Review changes"
                      : "No changes"
                  : phaseName[t.phase])}
            </small>
          </span>
          <ChevronRight />
        </button>
      ))}
    </section>
  );
}
