import { ArchiveButton } from "../archive/Review";
import { SchedulesButton } from "../schedules/view";
import { useStart } from "../schedules/Once";
import { when } from "../schedules/time";
import {
  MemoryPicker,
  MemoryNotice,
  BoundMemory,
  useGuidance,
  useLibrary,
} from "../memory/view";
import { forTask } from "../memory/model";
import { PlanContext } from "../design/ContextPreview";
import { Resize } from "../design/Resize";
import {
  AgentTimeline,
  AgentText,
  AgentComposer,
  AgentIdentity,
} from "../design/Agent";
import { Button, Modal, Note, Status } from "../design/Controls";
import { TaskHeader, type TaskNavigation } from "../workspace/TaskHeader";
import { AgentPicker, useAgentChoice, ConnectionWarning } from "./AgentPicker";
import { PlanSettings, ProjectSelect, ProjectSummary } from "../projects/view";
import { useEffect, useState, useRef, useMemo } from "react";
import {
  ChevronDown,
  CircleCheck,
  CircleDashed,
  FileCode2,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  ListChecks,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
  TriangleAlert,
} from "lucide-react";
import { Rich, message } from "../issues/components";
import type { Scope, Issue } from "../issues/types";
import {
  assigned,
  agentLabel,
  runningTask,
  phaseName,
  type Plan,
  type Task,
  type Repository,
  type TaskAction,
  type Result,
} from "./types";
import { QueueActions } from "./QueueActions";
import { Policy, RunControls, History } from "./controls";
import type { RunOptions } from "./types";
import { SharePlan } from "../phone/share";
import { regressionContext } from "../delivery/status";
type Start =
  | { followUp: { title: string; body: string } }
  | { parent: Task }
  | { scope: Scope; issue: Issue }
  | "local";
type Act = (a: TaskAction) => Promise<Result>;
type LocalDraft = { version: number; edit?: Plan; text: string };
export function useTasks(account?: string, provider?: string) {
  const [limit, setLimit] = useState(2);
  const [list, set] = useState<Task[]>([]);
  const [routines, setRoutines] = useState<
    import("../schedules/model").Routine[]
  >([]);
  const [loaded, loadedFor] = useState<string>();
  const [id, select] = useState("");
  const [setup, prepare] = useState<Start>();
  useEffect(() => {
    let current = true;
    void window.desktop.tasks.act({ type: "list" }).then((r) => {
      if (current) {
        set(r.tasks);
        setRoutines(r.routines ?? []);
        setLimit(r.limit ?? 2);
        loadedFor(account);
      }
    });
    const off = window.desktop.tasks.subscribe((tasks, n, r) => {
      if (r) setRoutines(r);
      if (n) setLimit(n);
      current = false;
      set(tasks);
      loadedFor(account);
    });
    return () => {
      current = false;
      off();
    };
  }, [account, provider]);
  async function act(action: TaskAction) {
    const result = await window.desktop.tasks.act(action);
    set(result.tasks);
    if (result.routines) setRoutines(result.routines);
    if (result.limit) setLimit(result.limit);
    if (result.error) throw Error(result.error);
    if (result.id) {
      select(result.id);
      prepare(undefined);
    }
    return result;
  }
  const visible = useMemo(
    () => list.filter((t) => t.account === account && t.provider === provider),
    [list, account, provider],
  );
  return {
    id,
    limit,
    routines: routines.filter(
      (r) => r.provider === provider && r.account === account,
    ),
    capacity:
      list.filter((t) =>
        ["implementing", "testing", "preparing"].includes(t.phase),
      ).length < limit &&
      !list.some((t) => t.queue && !t.queue.schedule && !t.queue.hold),
    ready: loaded === account,
    list: visible,
    task: visible.find((t) => t.id === id),
    select,
    setup,
    prepare,
    act,
  };
}
export function Setup({
  source: initial,
  close,
  act,
  agent,
  configure,
}: {
  source: Start;
  close: () => void;
  act: Act;
  agent?: { provider: string; account: string; model: string; name: string };
  configure: () => void;
}) {
  const choice = useAgentChoice(agent);
  const parent =
    typeof initial === "object" && "parent" in initial
      ? initial.parent
      : undefined;
  const followUp =
    typeof initial === "object" && "followUp" in initial
      ? initial.followUp
      : undefined;
  const source =
    typeof initial === "object" && !("scope" in initial) ? "local" : initial;
  const [repo, set] = useState<Repository>(),
    [index, pick] = useState(0),
    [title, setTitle] = useState(
      parent
        ? ("Regression · " + parent.issue.title).slice(0, 256)
        : (followUp?.title ?? ""),
    ),
    [text, write] = useState(
      parent ? regressionContext(parent) : (followUp?.body ?? ""),
    ),
    [busy, wait] = useState(false),
    [error, warn] = useState("");
  useEffect(() => {
    if (parent) void run(false);
  }, [parent]);
  const base = repo?.branches[index];
  const library = useLibrary();
  const matches = library.projects.filter((p) => p.root === repo?.root);
  const memory = useGuidance(
    library.owner,
    matches.length === 1 ? matches[0] : undefined,
    (source === "local" ? title : source.issue.title) + " " + text,
    [],
    repo?.ticket ?? "",
  );
  const mismatch =
    source !== "local" &&
    source.scope.provider === "github" &&
    repo &&
    repo.remote?.toLowerCase() !== source.scope.project.name.toLowerCase();
  async function run(start: boolean) {
    wait(true);
    warn("");
    try {
      if (start && repo && base && agent)
        await act({
          ...(source === "local"
            ? {
                type: "local" as const,
                parentId: parent?.id,
                title,
                body: text,
              }
            : {
                type: "start" as const,
                scope: source.scope,
                key: source.issue.key,
              }),
          ticket: repo.ticket,
          memory: memory.selection,
          base,
          provider: agent.provider,
          model: agent.model,
          executor: choice.selected,
          instruction: source === "local" ? "" : text,
        });
      else {
        const r = await act(
          parent ? { type: "followUpBase", id: parent.id } : { type: "choose" },
        );
        if (r.repository) {
          set(r.repository);
          pick(
            Math.max(
              0,
              r.repository.branches.findIndex(
                (b) => b.name === parent?.base.name,
              ),
            ),
          );
        }
      }
    } catch (e) {
      warn(message(e));
    } finally {
      wait(false);
    }
  }
  return (
    <Modal
      title={
        parent
          ? "Report regression"
          : source === "local"
            ? "New local task"
            : "Plan this issue"
      }
      close={busy ? undefined : close}
      narrow
    >
      <div className="t-setup i-scroll">
        {parent && (
          <p>
            Linked to <b>{parent.issue.title}</b>. Describe what broke. This
            creates a local task and leaves the original work untouched.
          </p>
        )}
        {source === "local" ? (
          <>
            <input
              className="i-subject"
              autoFocus
              aria-label="Task title"
              placeholder="What should change?"
              maxLength={256}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <textarea
              rows={parent ? 9 : 4}
              aria-label="Task description"
              placeholder="Add context, constraints or acceptance criteria (optional)"
              maxLength={65536}
              value={text}
              onChange={(e) => write(e.target.value)}
            />
          </>
        ) : (
          <>
            <div className="t-kicker">
              {source.scope.project.name} {source.issue.display}
            </div>
            <h2>{source.issue.title}</h2>
          </>
        )}
        {!parent && (
          <ProjectSelect
            preferCurrent
            disabled={busy}
            selected={repo?.root}
            scope={source === "local" ? undefined : source.scope}
            use={(r) => {
              set(r);
              pick(0);
            }}
          />
        )}
        <button className="t-repo" disabled={busy} onClick={() => run(false)}>
          <FolderOpen />
          <span>{repo?.root ?? "Choose a local Git repository"}</span>
          <ChevronDown />
        </button>
        {repo && base && (
          <>
            <div className="i-line t-base">
              <GitBranch />
              <select
                aria-label="Base branch"
                value={index}
                onChange={(e) => pick(Number(e.target.value))}
              >
                {repo.branches.map((b, i) => (
                  <option key={b.name} value={i}>
                    {b.name}
                  </option>
                ))}
              </select>
              <code title={base.sha}>{base.sha.slice(0, 12)}</code>
            </div>
            {repo.includesMerge && !repo.includesMerge.includes(base.name) && (
              <Note>
                Could not verify the merge on this local branch. Update it
                separately and refresh the repository before planning against
                the fix.
              </Note>
            )}
            {mismatch && (
              <Note>
                {repo.remote
                  ? "Origin points to " + repo.remote + "."
                  : "Could not match this folder to the GitHub repository."}{" "}
                Check the destination.
              </Note>
            )}
            {repo.dirty && (
              <p className="t-warning">
                Uncommitted changes stay in your original folder and are
                excluded from this task.
              </p>
            )}
          </>
        )}
        {source !== "local" && (
          <AgentText
            aria-label="Planning guidance"
            placeholder="Anything the agent should keep in mind?"
            value={text}
            rows={3}
            onChange={(e) => write(e.target.value)}
          />
        )}
        {agent && <AgentPicker value={choice} disabled={busy} />}
        <MemoryPicker
          choice={memory}
          agent={
            choice.selected &&
            agentLabel(choice.selected) + " · " + choice.selected.account
          }
        />
        <p>
          Choose a trusted repository. The selected agent will receive{" "}
          {source === "local" ? "your task" : "the issue"}, tracked file names
          and relevant committed text. Edits and test commands require your
          approval.
        </p>
        {error && <Note tone="danger">{error}</Note>}
      </div>
      <div className="i-line i-bottom">
        <button onClick={close} disabled={busy}>
          Cancel
        </button>
        <div className="spacer" />
        {agent ? (
          <Button
            kind="agent"
            disabled={
              memory.blocked ||
              !choice.ready ||
              !base ||
              busy ||
              (source === "local" && !title.trim())
            }
            onClick={() => run(true)}
          >
            <Sparkles />
            Draft plan
          </Button>
        ) : (
          <Button onClick={configure}>Connect agent</Button>
        )}
      </div>
    </Modal>
  );
}
const lines = (s: string) =>
  s
    .split("\n")
    .map((v) => v.trim())
    .filter(Boolean);
function Checks({ task: t }: { task: Task }) {
  return (
    <div className="t-checks">
      {!t.checks.length && <p>No checks planned</p>}
      {t.checks.map((c) => (
        <details
          key={c.command}
          open={c.status === "failed" || c.status === "running"}
        >
          <summary className={c.status}>
            {c.status === "passed" ? (
              <CircleCheck />
            ) : c.status === "failed" ? (
              <TriangleAlert />
            ) : (
              <CircleDashed />
            )}
            <code>{c.command}</code>
            <span>
              {c.status === "skipped" && t.phase !== "review"
                ? "pending"
                : c.status}
              {c.code !== undefined ? " · " + c.code : ""}
            </span>
          </summary>
          <pre>{c.output || "No output recorded"}</pre>
        </details>
      ))}
    </div>
  );
}
type Props = TaskNavigation & {
  capacity: boolean;
  task: Task;
  book: import("../workspace/memory").Memory;
  act: Act;
};
export function TaskView({
  capacity,
  task: t,
  related,
  book,
  act,
  backLabel,
  fromHome,
  fromActivity,
  back,
  toggle,
  capture,
}: Props) {
  const choice = useAgentChoice(assigned(t));
  const choosing =
    !!t.sourceSession &&
    !t.fix &&
    !t.version &&
    !t.messages.length &&
    !t.executor;
  const [inputs, inspectInputs] = useState<string>();
  const [tip, confirmTip] = useState<string>();
  const [policy, configure] = useState<RunOptions>({ repairs: 0 });
  const key =
    "plan:" + t.id + ":" + (t.fix ? t.base.sha + ":" : "") + t.version;
  const saved = book.get<LocalDraft | undefined>(key, undefined);
  const [edit, set] = useState<Plan | undefined>(
      saved?.version === t.version ? saved.edit : undefined,
    ),
    [text, write] = useState(saved?.text ?? ""),
    [error, warn] = useState(""),
    [busy, wait] = useState(false),
    [confirm, review] = useState(false);
  useEffect(() => {
    if (!t.approved && (edit || text))
      book.put(key, { version: t.version, edit, text });
    else book.removeItem(key);
  }, [book, key, t.id, t.version, t.approved, edit, text]);
  const [page, tab] = useState<"plan" | "activity">(() =>
    book.get("tab:" + t.id, "activity"),
  );
  useEffect(() => book.put("tab:" + t.id, page), [book, t.id, page]);
  const log = useRef<HTMLDivElement>(null);
  const timing = useStart(),
    [later, setLater] = useState(false);
  const queued = t.phase === "queued",
    running = runningTask(t.phase),
    approved = !!t.approved,
    done = t.phase === "review";
  const value = edit ?? t.plan;
  const plan = {
    ...value,
    files: lines(value.files.join("\n")),
    checks: lines(value.checks.join("\n")),
  };
  const planningMessage =
    text ||
    (t.sourceSession && !t.version
      ? "Inspect the pinned commit and draft an implementation plan for this task."
      : "");
  const library = useLibrary(),
    project = forTask(library.projects, t);
  const recipient = choosing && choice.selected ? choice.selected : assigned(t);
  const memory = useGuidance(
    library.owner,
    project,
    t.issue.title + " " + plan.body + " " + planningMessage,
    plan.files,
    t.id + ":" + t.messages.length,
  );
  const runMemory = useGuidance(
    library.owner,
    project,
    t.issue.title + " " + plan.body,
    plan.files,
    t.id + ":" + t.version,
  );
  const approveMemory = (s?: import("../memory/model").Selection) =>
    void act({
      type: "reapproveMemory",
      id: t.id,
      previous: t.memory!,
      memory: s,
    }).catch((e) => warn(message(e)));
  const dirty = JSON.stringify(plan) !== JSON.stringify(t.plan);
  const success = t.checks.filter((c) => c.status === "passed").length;
  const failed = t.checks.some((c) => c.status === "failed");
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [t.events.length, t.messages.length, t.phase]);
  async function run(
    type: "discuss" | "save" | "approve" | "open" | "stop" | "refresh",
    confirmedBase?: string,
  ) {
    wait(true);
    warn("");
    try {
      if (type === "approve" || type === "save" || type === "discuss") {
        if (
          type === "discuss" &&
          !t.fix &&
          t.sourceSession &&
          !t.version &&
          !confirmedBase
        ) {
          const { tip } = await act({ type: "checkBase", id: t.id });
          if (tip && (tip !== t.base.sha || t.sourceSession.edits)) {
            confirmTip(tip);
            return;
          }
        }
        confirmTip(undefined);
        await act({
          type,
          confirmedBase,
          memory:
            type === "approve"
              ? runMemory.selection
              : type === "discuss"
                ? memory.selection
                : undefined,
          executor:
            choosing && type !== "approve" ? choice.selected : undefined,
          id: t.id,
          version: t.version,
          plan,
          instruction: type === "discuss" ? planningMessage : text,
          queueIfBusy: !capacity,
          schedule: type === "approve" && later ? timing.start : undefined,
          options: type === "approve" ? policy : undefined,
        });
        set(undefined);
        review(false);
        if (type === "discuss") write("");
      } else if (type === "stop")
        await act({ type, id: t.id, operation: t.operation! });
      else await act({ type, id: t.id });
    } catch (e) {
      warn(message(e));
      review(false);
    } finally {
      wait(false);
    }
  }
  const details = (
    <>
      {t.project && (
        <ProjectSummary project={t.project} checks={t.plan.checks} />
      )}
      <h3>Local checks</h3>
      {t.plan.checks.map((c) => (
        <code className="t-path" key={c}>
          $ {c}
        </code>
      ))}
      {t.plan.checks.length ? (
        <p>
          Commands can run project code and write throughout the new worktree.
          Network access is disabled.
        </p>
      ) : (
        <Note>No tests will run.</Note>
      )}
      <h3>Implementation plan</h3>
      <Rich text={t.plan.body} />
      <h3>Files in scope</h3>
      {t.plan.files.map((f) => (
        <code className="t-path" key={f}>
          {f}
        </code>
      ))}
    </>
  );
  return (
    <section className="ds-surface t-work">
      <TaskHeader
        task={t}
        {...{
          related,
          backLabel,
          fromHome,
          fromActivity,
          back,
          toggle,
          capture,
        }}
      >
        <span className="t-model" title={agentLabel(assigned(t))}>
          {agentLabel(
            choosing && choice.selected ? choice.selected : assigned(t),
          )}
        </span>
        {t.phase === "review" && <ArchiveButton task={t} act={act} />}
      </TaskHeader>
      <div className="t-head">
        {!choosing && <ConnectionWarning agent={assigned(t)} />}
        <h2>{t.fix?.title ?? t.issue.title}</h2>
        <div className="i-line">
          <Status
            tone={running ? "agent" : queued ? "muted" : "attention"}
            busy={running}
          >
            {t.sourceSession && !t.version && !running
              ? "Unplanned"
              : t.phase === "draft" && t.awaitingInput
                ? "Needs input"
                : t.queue?.schedule
                  ? t.queue.hold
                    ? "Missed start"
                    : "Scheduled"
                  : phaseName[t.phase]}
          </Status>
          <span title={t.root} className="t-branch">
            <GitBranch />
            {t.base.name}
          </span>
          <code title={t.base.sha}>{t.base.sha.slice(0, 10)}</code>
          {project && t.version > 0 && !running && (
            <SchedulesButton project={project.id} task={t} />
          )}
          {t.feature?.start && (
            <button
              onClick={() =>
                void act({ type: "featureDiff", id: t.id, inherited: true })
                  .then((r) => inspectInputs(r.diff))
                  .catch((e) => warn(message(e)))
              }
            >
              View inherited code
            </button>
          )}
          <div className="spacer" />
          {running && (
            <button disabled={busy} onClick={() => run("stop")}>
              <Square />
              Stop
            </button>
          )}
          {approved && (
            <button onClick={() => run("open")} title={t.folder}>
              <FolderOpen />
              Open folder
            </button>
          )}
        </div>
      </div>
      {(error || t.error) && (
        <Note
          tone={error ? "danger" : "attention"}
          clear={error ? () => warn("") : undefined}
        >
          {error || t.error}
        </Note>
      )}
      <div className={"t-body" + (approved ? " executed" : "")}>
        <div className="t-talk">
          <div className="t-scroll" ref={log}>
            <details
              className="t-source"
              open={!!t.sourceSession && !t.version && !running}
            >
              <summary>
                {t.fix ? (
                  "Selected PR findings · " + t.fix.items.length
                ) : t.local ? (
                  "Task description"
                ) : (
                  <>
                    Original issue <span>{t.issue.display}</span>
                  </>
                )}
              </summary>
              {t.fix ? (
                t.fix.items.map((i) => (
                  <article key={i.id}>
                    <strong>{i.title}</strong>
                    <p>{i.text}</p>
                  </article>
                ))
              ) : (
                <Rich text={t.issue.body || "No description."} />
              )}
            </details>
            {!!t.feature?.references?.length && (
              <details className="t-source">
                <summary>
                  {t.feature.references.length} external reference files shared
                  with {agentLabel(assigned(t))}
                </summary>
                {t.feature.references.map((ref, i) => (
                  <div key={i}>
                    <strong>
                      {ref.path} · {ref.tree.slice(0, 9)}
                    </strong>
                    <pre className="ft-diff">{ref.text}</pre>
                  </div>
                ))}
              </details>
            )}
            {!approved &&
              t.messages.map((m, i) => (
                <div className="t-message" key={i}>
                  <strong>
                    {m.role === "user" ? (
                      "You"
                    ) : (
                      <AgentIdentity>Agent</AgentIdentity>
                    )}
                  </strong>
                  <Rich text={m.text} />
                </div>
              ))}
            {approved && (
              <>
                <div className="t-message">
                  <strong>
                    <ShieldCheck />
                    {t.combined
                      ? "Combined revision"
                      : "Plan v" + t.approved + " approved"}
                  </strong>
                  <p title={t.folder}>{t.branch}</p>
                </div>
                {t.summary && (
                  <div className="t-message">
                    <strong>
                      <AgentIdentity>Agent</AgentIdentity>
                    </strong>
                    <Rich text={t.summary} />
                  </div>
                )}
                <h3>
                  <Terminal />
                  Checks{" "}
                  {t.checks.length > 0 && (
                    <span
                      className={
                        failed
                          ? "failed"
                          : success === t.checks.length
                            ? "passed"
                            : ""
                      }
                    >
                      {success}/{t.checks.length} passed
                    </span>
                  )}
                </h3>
                {t.changed && (
                  <Note>
                    Files changed after testing or the snapshot is unavailable.
                    Results may be outdated.
                  </Note>
                )}
                <Checks task={t} />
              </>
            )}
            {running && (
              <div className="t-live">
                <div role="status">
                  <Status busy tone="agent">
                    {t.events.at(-1) || "Reading the task…"}
                  </Status>
                </div>
                {!approved && t.events.length > 1 && (
                  <details className="ds-history">
                    <summary>Earlier activity ({t.events.length - 1})</summary>
                    <AgentTimeline events={t.events.slice(0, -1)} />
                  </details>
                )}
              </div>
            )}
          </div>
          {t.scheduled && !t.queue?.schedule && (
            <small>
              {t.routine ? "Routine v" + t.routine.revision : "Scheduled"} ·{" "}
              {when(t.scheduled)}
            </small>
          )}
          <MemoryNotice choice={memory} source={t.id} />
          {(approved || queued) && (
            <BoundMemory
              choice={runMemory}
              bound={t.queue?.memory ?? t.memory}
              approve={t.phase === "paused" || done ? approveMemory : undefined}
            />
          )}
          {t.queue && (
            <div className="t-queued">
              <strong>
                {t.queue.reason ??
                  (t.queue.schedule
                    ? "Scheduled · " + when(t.queue.schedule)
                    : "Waiting for a coding slot")}
              </strong>
              <p>
                Plan v{t.version} · {t.queue.options.repairs} repairs ·{" "}
                {t.project?.targets.some((x) => x.restore) ||
                t.queue.options.setup
                  ? "Offline setup"
                  : "No setup"}
              </p>
              <QueueActions task={t} act={act} />
            </div>
          )}
          {!approved && !queued && (
            <MemoryPicker
              choice={memory}
              agent={agentLabel(recipient) + " · " + recipient.account}
            />
          )}
          {!approved && !queued && (
            <AgentComposer
              context={
                <PlanContext
                  memory={memory.items}
                  task={t}
                  plan={plan}
                  message={planningMessage}
                  agent={
                    choosing && choice.selected
                      ? agentLabel(choice.selected)
                      : undefined
                  }
                />
              }
              className="t-form"
              label="Discuss plan"
              placeholder="Ask a question or refine the plan…"
              sendLabel="Send feedback"
              value={text}
              change={write}
              disabled={busy || running || memory.blocked}
              send={() => void run("discuss")}
            />
          )}
          {approved && t.run && !done && <RunControls task={t} act={act} />}
          {approved && (
            <div className="t-location">
              <FolderOpen />
              <span>{t.folder}</span>
            </div>
          )}
        </div>
        <Resize
          pane="plan"
          label="Task conversation width"
          min={250}
          max={570}
          initial={345}
        />
        <div className="t-document">
          {!approved ? (
            <>
              <div className="t-toolbar">
                <ListChecks />
                <strong>Implementation plan</strong>
                <span>
                  {dirty
                    ? "Unsaved"
                    : t.version
                      ? "v" + t.version
                      : "Read-only"}
                </span>
              </div>
              <div className="t-scroll t-edit">
                {choosing && (
                  <>
                    <AgentPicker value={choice} disabled={busy || running} />
                    <p>
                      Planning shares this task, tracked paths and relevant
                      source at the selected revision.
                    </p>
                  </>
                )}
                <textarea
                  aria-label="Plan"
                  placeholder={
                    running
                      ? "Inspecting the starting commit…"
                      : "Describe the change and how you’ll know it works."
                  }
                  value={value.body}
                  onChange={(e) => set({ ...value, body: e.target.value })}
                  disabled={running || busy || queued}
                />
                <label>
                  <FileCode2 />
                  Files in scope
                  <textarea
                    aria-label="Files in scope"
                    disabled={running || busy || queued}
                    rows={Math.min(6, Math.max(2, value.files.length))}
                    placeholder="One relative file path per line"
                    value={value.files.join("\n")}
                    onChange={(e) =>
                      set({ ...value, files: e.target.value.split("\n") })
                    }
                  />
                </label>
                <PlanSettings
                  key={key}
                  task={t}
                  act={act}
                  value={value}
                  update={set}
                  dirty={dirty}
                  disabled={running || busy}
                />
                <label>
                  <Terminal />
                  Local checks
                  <textarea
                    aria-label="Local checks"
                    disabled={running || busy || queued}
                    rows={Math.min(5, Math.max(2, value.checks.length))}
                    placeholder="One shell command per line"
                    value={value.checks.join("\n")}
                    onChange={(e) =>
                      set({ ...value, checks: e.target.value.split("\n") })
                    }
                  />
                </label>
              </div>
              <div className="t-toolbar t-foot">
                {queued ? (
                  <span>Dequeue to edit the approved plan.</span>
                ) : dirty ? (
                  <>
                    <button onClick={() => set(undefined)}>
                      Discard edits
                    </button>
                    <div className="spacer" />
                    <Button
                      disabled={busy || running}
                      onClick={() => run("save")}
                    >
                      Save plan
                    </Button>
                  </>
                ) : (
                  <>
                    {t.sourceSession && !t.version ? (
                      <span>
                        Planning uses {t.base.sha.slice(0, 8)}{" "}
                        {t.feature?.start ? "plus accepted inputs" : "only"}
                        {t.sourceSession.edits ? " · local edits excluded" : ""}
                      </span>
                    ) : (
                      <span>Local changes only</span>
                    )}
                    <div className="spacer" />
                    {t.sourceSession && !t.version ? (
                      <Button
                        disabled={busy || running}
                        onClick={() => run("discuss")}
                      >
                        Draft plan
                      </Button>
                    ) : (
                      <Button
                        disabled={
                          running ||
                          busy ||
                          !t.version ||
                          !plan.body.trim() ||
                          !plan.files.length
                        }
                        onClick={() => {
                          configure({ repairs: 0 });
                          review(true);
                        }}
                      >
                        <Play />
                        Review & run
                      </Button>
                    )}
                  </>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="t-toolbar t-tabs">
                {(["plan", "activity"] as const).map((name) => (
                  <button
                    key={name}
                    className={page === name ? "current" : ""}
                    onClick={() => tab(name)}
                  >
                    {name === "plan" ? "Plan" : "Activity"}
                  </button>
                ))}
                <div className="spacer" />
                {done && (
                  <button
                    title="Refresh diff"
                    aria-label="Refresh diff"
                    onClick={() => run("refresh")}
                    disabled={busy}
                  >
                    <RefreshCw />
                  </button>
                )}
              </div>
              <div className="t-scroll t-result">
                {page === "plan" ? (
                  details
                ) : (
                  <>
                    <History task={t} />
                    <AgentTimeline events={t.events} running={running} />
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>
      {inputs !== undefined && (
        <Modal title="Inherited code" close={() => inspectInputs(undefined)}>
          <div className="i-scroll i-pad">
            <pre className="ft-diff">{inputs}</pre>
          </div>
        </Modal>
      )}
      {tip && (
        <Modal
          narrow
          title="Plan from the saved commit?"
          close={() => confirmTip(undefined)}
        >
          <div className="i-pad">
            {tip !== t.base.sha && (
              <p>
                The checkout is now at <code>{tip.slice(0, 10)}</code>. This
                task still uses <code>{t.base.sha.slice(0, 10)}</code> from the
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
              <button onClick={() => confirmTip(undefined)}>Cancel</button>
              <div className="spacer" />
              <Button onClick={() => run("discuss", tip)}>
                Plan from {t.base.sha.slice(0, 8)}
              </Button>
            </div>
          </div>
        </Modal>
      )}
      {confirm && !approved && (
        <Modal
          title={"Approve plan v" + t.version}
          narrow
          close={busy ? undefined : () => review(false)}
        >
          <div className="i-scroll t-confirm">
            <h2>{t.fix?.title ?? t.issue.display + " " + t.issue.title}</h2>
            <p>
              Implement with <strong>{agentLabel(assigned(t))}</strong>
            </p>
            <MemoryPicker
              choice={runMemory}
              agent={agentLabel(assigned(t)) + " · " + assigned(t).account}
            />
            {runMemory.items.map((x) => (
              <p key={x.reference}>
                {x.kind} · {x.path} — {x.text}
              </p>
            ))}
            <p>{t.root}</p>
            <code className="t-path">
              <GitCommitHorizontal />
              {t.base.name} · {t.base.sha}
              {t.feature?.start && (
                <p>
                  Includes {t.feature.inputs.length} accepted inputs · tree{" "}
                  {t.feature.start.slice(0, 10)}
                </p>
              )}
            </code>
            <div className="s-timing">
              <div role="group" aria-label="Start plan">
                <button aria-pressed={!later} onClick={() => setLater(false)}>
                  {capacity ? "Start now" : "Queue now"}
                </button>
                <button aria-pressed={later} onClick={() => setLater(true)}>
                  Schedule once
                </button>
              </div>
              {later && (
                <>
                  {timing.control}
                  <small>
                    Keep Cheesesauce open. If you miss this start, choose
                    whether to run it when you return.
                  </small>
                </>
              )}
            </div>
            {!later && !capacity && (
              <Note>
                The queue will start this plan when a coding slot is free. You
                can hold or dequeue it before it starts.
              </Note>
            )}
            <Policy task={t} value={policy} change={configure} />
            {details}
            {!later &&
              !policy.repairs &&
              !policy.setup &&
              !t.project?.targets.some((x) => x.restore) && (
                <SharePlan task={t} />
              )}
            <p>
              Approval covers one local pass
              {policy.repairs > 0
                ? " and up to " +
                  policy.repairs +
                  (policy.repairs === 1 ? " repair" : " repairs")
                : ""}
              . Changes stay uncommitted for your review.
            </p>
          </div>
          <div className="i-line i-bottom">
            <button onClick={() => review(false)} disabled={busy}>
              Back
            </button>
            <div className="spacer" />
            <Button
              disabled={busy || runMemory.blocked || (later && !timing.start)}
              onClick={() => run("approve")}
            >
              <ShieldCheck />
              {later
                ? "Approve & schedule"
                : capacity
                  ? "Approve & implement"
                  : "Approve & queue"}
            </Button>
          </div>
        </Modal>
      )}
    </section>
  );
}
