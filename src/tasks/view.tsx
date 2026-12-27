import { AgentPicker, useAgentChoice, ConnectionWarning } from "./AgentPicker";
import { PlanSettings, ProjectSelect, ProjectSummary } from "../projects/view";
import { useEffect, useState, useRef, useMemo } from "react";
import {
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronDown,
  CircleCheck,
  CircleDashed,
  FileCode2,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  ListChecks,
  LoaderCircle,
  PanelLeft,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
  TriangleAlert,
} from "lucide-react";
import { Modal, Note, Rich, message } from "../issues/components";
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
import { QueueActions } from "../workspace/Activity";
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
  const [loaded, loadedFor] = useState<string>();
  const [id, select] = useState("");
  const [setup, prepare] = useState<Start>();
  useEffect(() => {
    let current = true;
    void window.desktop.tasks.act({ type: "list" }).then((r) => {
      if (current) {
        set(r.tasks);
        setLimit(r.limit ?? 2);
        loadedFor(account);
      }
    });
    const off = window.desktop.tasks.subscribe((tasks, n) => {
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
    capacity:
      list.filter((t) =>
        ["implementing", "testing", "preparing"].includes(t.phase),
      ).length < limit && !list.some((t) => t.queue && !t.queue.hold),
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
          <textarea
            aria-label="Planning guidance"
            placeholder="Anything the agent should keep in mind?"
            value={text}
            rows={3}
            onChange={(e) => write(e.target.value)}
          />
        )}
        {agent && <AgentPicker value={choice} disabled={busy} />}
        <p>
          Choose a trusted repository. The selected agent will receive{" "}
          {source === "local" ? "your task" : "the issue"}, tracked file names
          and relevant committed text. Edits and test commands require your
          approval.
        </p>
        {error && <Note>{error}</Note>}
      </div>
      <div className="i-line i-bottom">
        <button onClick={close} disabled={busy}>
          Cancel
        </button>
        <div className="spacer" />
        {agent ? (
          <button
            className="i-primary"
            disabled={
              !choice.ready ||
              !base ||
              busy ||
              (source === "local" && !title.trim())
            }
            onClick={() => run(true)}
          >
            <Sparkles />
            Draft plan
          </button>
        ) : (
          <button className="i-primary" onClick={configure}>
            Connect agent
          </button>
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
type Props = {
  capacity: boolean;
  related: React.ReactNode;
  task: Task;
  book: import("../workspace/memory").Memory;
  act: Act;
  fromHome?: boolean;
  fromActivity?: boolean;
  back: () => void;
  toggle: () => void;
  capture: () => void;
};
export function TaskView({
  capacity,
  task: t,
  related,
  book,
  act,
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
          executor:
            choosing && type !== "approve" ? choice.selected : undefined,
          id: t.id,
          version: t.version,
          plan,
          instruction:
            text ||
            (type === "discuss" && t.sourceSession && !t.version
              ? "Inspect the pinned commit and draft an implementation plan for this task."
              : ""),
          queueIfBusy: !capacity,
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
    <section className="issues t-work">
      <div className="i-top">
        <button onClick={toggle} aria-label="Toggle sidebar">
          <PanelLeft />
        </button>
        <button
          onClick={back}
          aria-label={
            fromActivity
              ? "Back to previous view"
              : fromHome
                ? "Back to Home"
                : t.local
                  ? "Back to session"
                  : "Back to issues"
          }
        >
          <ArrowLeft />
        </button>
        <strong>
          {t.scope.project.title ?? t.scope.project.name}{" "}
          <span>{t.issue.display}</span>
          {t.links?.map((l) => (
            <span
              key={l.scope.provider + l.scope.user.id + l.id}
              title={l.scope.project.name + " · " + l.title}
            >
              {" "}
              · {l.display}
            </span>
          ))}
        </strong>
        <div className="spacer" />
        {related}
        <span className="t-model" title={agentLabel(assigned(t))}>
          {agentLabel(
            choosing && choice.selected ? choice.selected : assigned(t),
          )}
        </span>
        <button onMouseDown={(e) => e.preventDefault()} onClick={capture}>
          <Plus />
          New issue
        </button>
      </div>
      <div className="t-head">
        {!choosing && <ConnectionWarning agent={assigned(t)} />}
        <h2>{t.fix?.title ?? t.issue.title}</h2>
        <div className="i-line">
          <span className="t-status">
            {running ? (
              <LoaderCircle className="spin" />
            ) : done ? (
              <CircleCheck />
            ) : (
              <ListChecks />
            )}
            {t.sourceSession && !t.version && !running
              ? "Unplanned"
              : t.phase === "draft" && t.awaitingInput
                ? "Needs input"
                : phaseName[t.phase]}
          </span>
          <span title={t.root} className="t-branch">
            <GitBranch />
            {t.base.name}
          </span>
          <code title={t.base.sha}>{t.base.sha.slice(0, 10)}</code>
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
        <Note clear={error ? () => warn("") : undefined}>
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
                  <strong>{m.role === "user" ? "You" : "Agent"}</strong>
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
                    <strong>Agent</strong>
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
                <LoaderCircle className="spin" />
                {t.events.at(-1) || "Reading the task…"}
              </div>
            )}
          </div>
          {t.queue && (
            <div className="t-queued">
              <strong>{t.queue.reason ?? "Waiting for a coding slot"}</strong>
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
            <form
              className="t-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (!running && text.trim()) void run("discuss");
              }}
            >
              <textarea
                aria-label="Discuss plan"
                placeholder="Ask a question or refine the plan…"
                value={text}
                onChange={(e) => write(e.target.value)}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !e.shiftKey &&
                    !e.nativeEvent.isComposing
                  ) {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                }}
              />
              <button
                aria-label="Send feedback"
                disabled={busy || running || !text.trim()}
              >
                <ArrowUp />
              </button>
            </form>
          )}
          {approved && t.run && !done && <RunControls task={t} act={act} />}
          {approved && (
            <div className="t-location">
              <FolderOpen />
              <span>{t.folder}</span>
            </div>
          )}
        </div>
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
                    <button
                      className="i-primary"
                      disabled={busy || running}
                      onClick={() => run("save")}
                    >
                      Save plan
                    </button>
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
                      <button
                        className="i-primary"
                        disabled={busy || running}
                        onClick={() => run("discuss")}
                      >
                        Draft plan
                      </button>
                    ) : (
                      <button
                        className="i-primary"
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
                      </button>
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
                    {t.events.map((line, i) => (
                      <div className="t-step" key={i}>
                        <Check />
                        {line}
                      </div>
                    ))}
                    {running && <LoaderCircle className="spin" />}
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
              <button className="i-primary" onClick={() => run("discuss", tip)}>
                Plan from {t.base.sha.slice(0, 8)}
              </button>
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
            {!capacity && (
              <Note>
                The queue will start this plan when a coding slot is free. You
                can hold or dequeue it before it starts.
              </Note>
            )}
            <Policy task={t} value={policy} change={configure} />
            {details}
            {!policy.repairs &&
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
            <button
              className="i-primary"
              disabled={busy}
              onClick={() => run("approve")}
            >
              <ShieldCheck />
              {capacity ? "Approve & implement" : "Approve & queue"}
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
