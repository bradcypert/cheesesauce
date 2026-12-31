import { diagnosis, recoverable } from "../recovery/model";
import { RecoveryPanel } from "../recovery/view";
import { ArchiveButton } from "../archive/Review";
import { SchedulesButton } from "../schedules/view";
import { when } from "../schedules/time";
import {
  MemoryPicker,
  MemoryCitation,
  useGuidance,
  useLibrary,
  BoundMemory,
  MemoryNotice,
} from "../memory/view";
import { forTask } from "../memory/model";
import { AgentTimeline } from "../design/Agent";
import { Button, Modal, Note, Status } from "../design/Controls";
import { TaskHeader, type TaskNavigation } from "../workspace/TaskHeader";
import {
  AgentPicker,
  useAgentChoice,
  ConnectionWarning,
} from "../tasks/AgentPicker";
import {
  assigned,
  agentLabel,
  canRetryImplementation,
  type Assignment,
} from "../tasks/types";
import { ProjectSummary } from "../projects/view";
import { Sources } from "../combine/view";
import { nextStep } from "../delivery/types";
import { CIStatus } from "../delivery/CIStatus";
import { Guide } from "../reading/Guide";
import {
  reviewKey,
  currentDestination,
  type ReviewDestination,
} from "../workspace/model";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  CircleCheck,
  FileCode2,
  FolderOpen,
  GitBranch,
  GitMerge,
  MessageSquare,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  Terminal,
  X,
} from "lucide-react";
import { History, CheckActions } from "../tasks/controls";
import { DeliveryButton, DeliveryPanel } from "../delivery/view";
import { Rich, message } from "../issues/components";
import type { Task, Result, TaskAction } from "../tasks/types";
import { anchor, label, locate, parsePatch, type Point } from "./diff";
import { emptyReview, type Thread, type Action } from "./types";

import { Editor, ThreadCard } from "./thread";
type Act = (a: TaskAction) => Promise<Result>;
type Draft = { point: Point; text: string };
type Props = TaskNavigation & {
  book: import("../workspace/memory").Memory;
  destination?: ReviewDestination;
  combine: () => void;
  source: (id: string) => void;
  onOpened: (value: undefined) => void;
  task: Task;
  act: Act;
  featureDelivery?: () => void;
  reviewTarget?: () => void;
  openPR: () => void;
  followUp: (body: string) => void;
  update: () => Promise<void>;
};

function ReviewDisclosure({ input }: { input: string }) {
  const data = useMemo(
    () => JSON.parse(input) as { files: { path: string }[]; checks: unknown[] },
    [input],
  );
  return (
    <div className="agent-preview">
      <details>
        <summary>
          {data.files.length} {data.files.length === 1 ? "file" : "files"} in
          the diff · {data.checks.length} check{" "}
          {data.checks.length === 1 ? "result" : "results"}
        </summary>
        {data.files.map((file, i) => (
          <code className="t-path" key={i}>
            {file.path}
          </code>
        ))}
      </details>
      <details>
        <summary>Inspect exact project data to be sent</summary>
        <pre>{JSON.stringify(data, null, 2)}</pre>
      </details>
    </div>
  );
}

export function Review({
  reviewTarget,
  featureDelivery,
  book,
  destination,
  onOpened,
  combine,
  source,
  related,
  task: t,
  act,
  backLabel,
  fromHome,
  fromActivity,
  back,
  toggle,
  capture,
  update,
  openPR,
  followUp,
}: Props) {
  const r = t.review ?? emptyReview(),
    number = r.history.length + 1;
  const key = reviewKey(t);
  const pendingKey = "unfinished:" + t.id;
  const [previous, forget] = useState(() => {
    const entry = book.get<
      { key: string; text: string; location: string } | undefined
    >(pendingKey, undefined);
    return entry?.key === key ? undefined : entry;
  });

  const [past, view] = useState<number | undefined>(() =>
      destination ? undefined : book.get(key + "past", undefined),
    ),
    [delta, compare] = useState(() => book.getItem(key + "delta") === "true");
  const round = past ? r.history[past - 1] : undefined;
  const revision = round?.revision ?? t.revision!;
  const current = past ?? number;
  const isDelta = delta && revision.delta !== undefined;
  const files = useMemo(
    () => parsePatch(isDelta ? revision.delta! : revision.patch),
    [revision.patch, revision.delta, isDelta],
  );
  const [selected, pick] = useState<string[]>(() =>
      JSON.parse(book.getItem(key + "selected") ?? "[]"),
    ),
    [draft, edit] = useState<Draft | undefined>(
      () => JSON.parse(book.getItem(key + "draft") ?? "null") ?? undefined,
    );
  const [busy, wait] = useState(false),
    [error, warn] = useState(""),
    [recovering, recover] = useState(false),
    [retryNow, retry] = useState(false),
    [modal, show] = useState<
      "send" | "accept" | "report" | "analyze" | "delivery" | undefined
    >();
  const reviewer = useAgentChoice(assigned(t));
  const library = useLibrary();
  const changedPaths = useMemo(
    () => parsePatch(t.revision!.patch).flatMap((f) => [f.path, f.oldPath]),
    [t.revision!.patch],
  );
  const memory = useGuidance(
    library.owner,
    forTask(library.projects, t),
    t.issue.title,
    changedPaths,
    JSON.stringify([t.id, number, r.serial, modal]),
  );
  const selection = JSON.stringify([reviewer.selected, memory.selection]);
  const [preview, setPreview] = useState<{
    selection: string;
    input: string;
    stamp: string;
    tree: string;
    serial: number;
  }>();
  const [previewError, setPreviewError] = useState("");
  const tree = t.revision!.tree;
  const ready =
    preview &&
    reviewer.ready &&
    preview.selection === selection &&
    preview.tree === tree &&
    preview.serial === r.serial;
  useEffect(() => {
    setPreview(undefined);
    setPreviewError("");
    if (modal !== "analyze" || !reviewer.ready) return;
    let current = true;
    const [chosen]: [Assignment] = JSON.parse(selection);
    void window.desktop.tasks
      .act({
        type: "previewReview",
        memory: memory.selection,
        id: t.id,
        tree,
        serial: r.serial,
        reviewer: chosen,
      })
      .then((result) => {
        if (!current) return;
        if (result.reviewPreview)
          setPreview({
            ...result.reviewPreview,
            selection,
            tree,
            serial: r.serial,
          });
        else setPreviewError(result.error || "Review preview unavailable.");
      })
      .catch(() => {
        if (current) setPreviewError("Could not prepare this review.");
      });
    return () => {
      current = false;
    };
  }, [modal, t.id, tree, r.serial, selection, reviewer.ready]);
  const reports = r.analyses?.filter(
    (a) => a.revision === current && a.tree === revision.tree,
  );
  const focusMode = useState(false);
  const [panel, open] = useState<"threads" | "files">();
  const body = useRef<HTMLDivElement>(null);
  // Consume the row click once. Revisiting a task or refreshing its data must
  // never reopen an old preview, including after a worktree change.
  useLayoutEffect(() => {
    if (!destination) return;
    onOpened(undefined);
    const target = currentDestination(t, book, destination);
    if (!target || busy) return;
    view(undefined);
    if (target === "comment" && draft) {
      const editor =
        body.current?.querySelector<HTMLTextAreaElement>(".r-editor textarea");
      const file = editor?.closest("details");
      if (file) file.open = true;
      editor?.focus({ preventScroll: true });
      editor?.scrollIntoView({ block: "center" });
      return;
    }
    if (draft) return;
    if (target === "retry") retry(true);
    if (target === "recovery") recover(true);
    if (target === "report") show("report");
    if (
      !featureDelivery &&
      (target === "commit" || target === "push" || target === "draft")
    )
      show("delivery");
  }, [destination, onOpened, t, book, draft, busy, featureDelivery]);
  useEffect(() => {
    book.setItem(key + "selected", JSON.stringify(selected));
  }, [key, selected]);
  const pending = r.threads.filter((th) => !th.resolved);
  const chosen = pending.filter((th) => selected.includes(th.id));
  const checks = round?.checks ?? t.checks,
    passed = checks.filter((c) => c.status === "passed").length;
  const locked = busy || !!r.reviewing;
  const visible = r.threads.filter((th) => th.anchor.revision <= current);
  const spots = useMemo(
    () =>
      r.threads.map((th) => ({
        th,
        point: locate(files, th.anchor, current, isDelta),
      })),
    [r.threads, files, current, isDelta],
  );
  const outdated = spots.filter(
    ({ point, th }) => !point && th.anchor.revision <= current,
  );
  const grouped = new Map<string, Thread[]>();
  for (const { th, point } of spots)
    if (point && th.anchor.revision <= current) {
      const id = point.file + ":" + point.end;
      grouped.set(id, [...(grouped.get(id) ?? []), th]);
    }
  useEffect(() => {
    book.put(key + "draft", draft);
    if (draft?.text) {
      book.put(pendingKey, {
        key,
        text: draft.text,
        location:
          "Revision " +
          number +
          " · " +
          label(anchor(files, draft.point, number)),
      });
    } else if (!previous) book.removeItem(pendingKey);
  }, [draft, key, book, previous, files, number, pendingKey]);
  useEffect(() => book.put(key + "past", past), [book, key, past]);
  async function perform(action: TaskAction) {
    wait(true);
    warn("");
    try {
      await act(action);
      return true;
    } catch (e) {
      warn(message(e));
      return false;
    } finally {
      wait(false);
    }
  }
  async function send(a: Action) {
    const previous = new Set(r.threads.map((th) => th.id));
    wait(true);
    warn("");
    try {
      const result = await act({
        ...a,
        id: t.id,
        tree: t.revision!.tree,
        serial: r.serial,
      });
      const task = result.tasks.find((x) => x.id === t.id);
      if (a.type === "reply") pick((ids) => [...new Set([...ids, a.thread])]);
      if (a.type === "comment") {
        edit(undefined);
        pick((ids) => [
          ...ids,
          ...(task?.review?.threads
            .filter((th) => !previous.has(th.id))
            .map((th) => th.id) ?? []),
        ]);
      }
      return true;
    } catch (e) {
      warn(message(e));
      return false;
    } finally {
      wait(false);
      show(undefined);
    }
  }
  function comment(file: number, row: number, extend: boolean) {
    if (past || locked) return;
    if (draft?.text && !extend) {
      warn("Save or cancel your open comment first.");
      return;
    }
    const start = extend && draft?.point.file === file ? draft.point.row : row;
    const point = {
      file,
      row: Math.min(start, row),
      end: Math.max(start, row),
      delta: isDelta,
    };
    try {
      anchor(files, point, current);
      warn("");
      edit({ point, text: extend ? (draft?.text ?? "") : "" });
    } catch (e) {
      warn(message(e));
    }
  }
  function jump(id: string) {
    open(undefined);
    const el = document.getElementById(id);
    const parent = el?.closest("details");
    if (parent) parent.open = true;
    el?.scrollIntoView({ block: "center" });
  }
  function card(th: Thread, old = false) {
    if (past)
      return (
        <div className="r-thread" id={"feedback-" + th.id} key={th.id}>
          <strong>{label(th.anchor)}</strong>
          {th.reviewer && <small>{agentLabel(th.reviewer)}</small>}
          <p>{th.text}</p>
          <MemoryCitation choice={memory} citation={th.citation} />
          {th.replies
            .filter((x) => x.revision <= current)
            .map((x, i) => (
              <p key={i}>
                {x.author} · {x.text}
              </p>
            ))}
        </div>
      );
    return (
      <ThreadCard
        key={th.id}
        th={th}
        citation={<MemoryCitation choice={memory} citation={th.citation} />}
        send={send}
        busy={locked}
        selected={selected.includes(th.id)}
        outdated={old}
        toggle={() =>
          pick((ids) =>
            ids.includes(th.id)
              ? ids.filter((id) => id !== th.id)
              : [...ids, th.id],
          )
        }
        fileIssue={() => capture(label(th.anchor) + "\n" + th.text)}
      />
    );
  }
  const stop = !past && diagnosis(t);
  const recovery = !past && recoverable(t);
  const interrupted = !past && canRetryImplementation(t);
  const approval = !interrupted && r.accepted === t.revision!.tree;
  const emptyRoutine = !!t.routine && !past && !t.revision!.patch;
  const status = (round ? round.changed : t.changed)
    ? "Checks outdated"
    : t.combined && !checks.length
      ? "Not tested"
      : checks.length
        ? passed + "/" + checks.length + " passed"
        : "No checks";
  useEffect(() => {
    book.setItem(key + "delta", String(delta));
  }, [key, delta]);
  const runId = t.id;
  useEffect(() => {
    const check = () => {
      if (!draft && !modal && !locked && !past && !recovering)
        void act({ type: "refresh", id: runId }).catch(() => {});
    };
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [act, draft, modal, locked, runId, past, recovering]);
  return (
    <section className="ds-surface t-work r-work">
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
        <button onClick={() => perform({ type: "open", id: t.id })}>
          <FolderOpen />
          Open folder
        </button>
        {recovery && !stop && (
          <button disabled={locked || !!draft} onClick={() => recover(true)}>
            <Sparkles />
            Task recovery
          </button>
        )}
        <ArchiveButton task={t} act={act} />
      </TaskHeader>
      <MemoryNotice choice={memory} source={t.id} />
      {t.requiresChecks && !t.attemptName && (
        <Note tone="info">
          Restored worktree. Previous checks are historical.{" "}
          <button onClick={() => show("report")}>
            Review and rerun checks
          </button>
        </Note>
      )}
      <div className={"r-title" + (focusMode[0] ? " reading-title" : "")}>
        <h2 title={t.fix?.title ?? t.issue.title}>
          {t.fix?.title ?? t.issue.title}
        </h2>
        {focusMode[0] && (
          <small>
            R{current}
            {isDelta ? " since R" + (current - 1) : " · All changes"}
          </small>
        )}
        <div className="i-line">
          <Status tone={approval ? "success" : "attention"}>
            {interrupted
              ? "Implementation stopped"
              : emptyRoutine
                ? "No changes"
                : approval
                  ? "Accepted locally"
                  : "Awaiting review"}
          </Status>
          <span className="t-model" title={agentLabel(assigned(t))}>
            {agentLabel(assigned(t))}
          </span>
          <span className="r-branch" title={t.folder}>
            <GitBranch />
            {t.branch}
          </span>
          <div className="spacer" />
          {!past && (
            <button disabled={locked} onClick={combine}>
              <GitMerge />
              {t.combined ? "Compare and rebuild" : "Test together"}
            </button>
          )}
          {!past && t.delivery?.pull && (
            <>
              <button
                disabled={locked}
                onClick={() =>
                  perform({
                    type: "openPull",
                    id: t.id,
                    tree: t.revision!.tree,
                    serial: r.serial,
                  })
                }
              >
                PR #{t.delivery.pull.number} ↗
              </button>
              {!t.local && (
                <button
                  disabled={locked}
                  onClick={async () => {
                    wait(true);
                    warn("");
                    try {
                      await update();
                    } catch (e) {
                      warn(message(e));
                    } finally {
                      wait(false);
                    }
                  }}
                >
                  Draft issue update
                </button>
              )}
            </>
          )}
          <button
            data-checks
            className={
              t.combined && (!checks.length || t.combined.stale)
                ? ""
                : passed === checks.length && !t.changed
                  ? "r-pass"
                  : "r-fail"
            }
            onClick={() => show("report")}
          >
            <Terminal />
            <span>{status}</span>
            {!past && t.run && t.run.attempts.length > 1 && (
              <span>· {t.run.attempts.length} attempts</span>
            )}
            <ChevronDown />
          </button>
        </div>
      </div>
      {recovery && stop && (
        <div className="rc-banner">
          <span>
            <strong>{stop.title}</strong>
            {stop.summary}
          </span>
          <Button
            kind="secondary"
            disabled={locked || !!draft}
            onClick={() => recover(true)}
          >
            <Sparkles />
            {interrupted && !t.recovery?.proposal
              ? "Task recovery"
              : stop.action}
          </Button>
        </div>
      )}
      {recovering && recovery && (
        <RecoveryPanel
          task={t}
          act={act}
          close={() => recover(false)}
          followUp={followUp}
        />
      )}
      {t.combined?.stale && (
        <Note>
          Source no longer current · {t.combined.stale} Compare and rebuild
          before delivery.
        </Note>
      )}
      {(error || t.error) && (
        <Note clear={error ? () => warn("") : undefined}>
          {error || t.error}
          {!error &&
            !past &&
            !locked &&
            !draft &&
            !t.recovery?.proposal &&
            canRetryImplementation(t) && (
              <button onClick={() => show("report")}>
                Review retry options
              </button>
            )}
        </Note>
      )}
      {!past &&
        t.fix &&
        t.delivery?.ci &&
        t.delivery.ci.head === t.delivery.pushed && (
          <CIStatus task={t} act={act} disabled={locked || !!modal} />
        )}
      {!past && t.delivery?.replies?.some((r) => r.revision === current) && (
        <button className="r-analysis" onClick={() => show("report")}>
          <MessageSquare />
          View agent replies to PR feedback · R{current}
        </button>
      )}
      <Guide
        focusMode={focusMode}
        tools={
          <div className="r-tools i-line">
            <select
              aria-label="Revision"
              disabled={!!draft}
              value={current}
              onChange={(e) => {
                view(+e.target.value === number ? undefined : +e.target.value);
                compare(false);
              }}
            >
              {Array.from({ length: number }, (_, i) => (
                <option key={i} value={number - i}>
                  Revision {number - i}
                  {i ? "" : " · Latest"}
                </option>
              ))}
            </select>
            {revision.delta !== undefined && (
              <select
                aria-label="Comparison"
                disabled={!!draft}
                value={isDelta ? "delta" : "all"}
                onChange={(e) => compare(e.target.value === "delta")}
              >
                <option value="all">All changes</option>
                <option value="delta">Since R{current - 1}</option>
              </select>
            )}
            <button
              onClick={() => open(panel === "files" ? undefined : "files")}
            >
              <FileCode2 />
              {files.length} {files.length === 1 ? "file" : "files"}
            </button>
            <div className="spacer" />
            <button
              onClick={() => open(panel === "threads" ? undefined : "threads")}
            >
              <MessageSquare />
              {pending.length} open
            </button>
            {!past && (
              <button
                disabled={busy || !!draft}
                aria-label="Refresh diff"
                title="Refresh diff"
                onClick={() => perform({ type: "refresh", id: t.id })}
              >
                <RefreshCw />
              </button>
            )}
          </div>
        }
        closePanel={() => open(undefined)}
        panel={
          panel && (
            <section className="g-inspect">
              <div className="g-head i-line">
                <strong>
                  {panel === "files" ? "Files" : "Review threads"}
                </strong>
                <button
                  className="r-hide"
                  aria-label="Close list"
                  onClick={() => open(undefined)}
                >
                  <X />
                </button>
              </div>
              <div className="g-pane thread-index">
                {panel === "files" ? (
                  files.map((f, i) => (
                    <button key={i} onClick={() => jump("file-" + i)}>
                      <FileCode2 />
                      {f.path}
                    </button>
                  ))
                ) : visible.length ? (
                  visible.map((th) => (
                    <button
                      key={th.id}
                      onClick={() => jump("feedback-" + th.id)}
                    >
                      {th.resolved ? <CircleCheck /> : <MessageSquare />}
                      <span>
                        {label(th.anchor)} · {th.text}
                      </span>
                    </button>
                  ))
                ) : (
                  <p>Select a line number to add feedback.</p>
                )}
              </div>
            </section>
          )
        }
        key={revision.tree + ":" + isDelta}
        owner={{ provider: t.provider, account: t.account }}
        source={{
          kind: "local",
          task: t.id,
          head: revision.tree,
          base: isDelta
            ? (r.history[current - 2]?.revision.tree ??
              t.feature?.start ??
              t.base.sha)
            : (round?.base ?? t.feature?.start ?? t.base.sha),
        }}
        book={book}
        body={body}
        progress={"read:" + t.id + ":" + isDelta}
        version={revision.tree}
        files={files}
        point={draft?.point.delta === isDelta ? draft.point : undefined}
        locked={!!past || locked}
        comment={comment}
        after={(i, j, range) => (
          <>
            {grouped.get(i + ":" + j)?.map((th) => card(th))}
            {range && draft?.point.end === j && (
              <Editor
                button="Add comment"
                busy={locked}
                value={draft.text}
                set={(text) => edit({ ...draft, text })}
                cancel={() => edit(undefined)}
                submit={() =>
                  send({
                    type: "comment",
                    point: draft.point,
                    text: draft.text,
                  })
                }
              />
            )}
          </>
        )}
      >
        {t.combined && (
          <Sources
            task={t}
            open={source}
            paths={files.map((f) => f.path)}
            jump={(i) => jump("file-" + i)}
          />
        )}
        {previous && (
          <Note>
            <strong>
              Unsent comment from an earlier revision · {previous.location}
            </strong>
            <p>{previous.text}</p>
            <button onClick={() => forget(undefined)}>Dismiss</button>
          </Note>
        )}
        {!past && <ConnectionWarning agent={assigned(t)} />}
        {past && (
          <Note tone="info">
            Viewing a previous revision. Return to Latest to add feedback.
          </Note>
        )}
        {reports?.map((a, i) => (
          <div key={i} className="r-analysis">
            <Sparkles />
            <span>
              <strong>
                {agentLabel(a.reviewer)} · R{current}
              </strong>
              <br />
              {a.summary}
            </span>
          </div>
        ))}
        {!reports?.length && !past && r.analysis && (
          <div className="r-analysis">
            <Sparkles />
            {r.analysis}
          </div>
        )}
        {round?.priorPlan && (
          <details className="r-summary">
            <summary>Earlier plan and discussion</summary>
            <Rich text={round.priorPlan.plan.body} />
            {round.priorPlan.messages.map((m, i) => (
              <p key={i}>
                {m.role} · {m.text}
              </p>
            ))}
          </details>
        )}
        <div className="r-tip">
          {(round ? round.summary : t.summary) && (
            <details className="r-summary" open={emptyRoutine || undefined}>
              <summary>Agent summary</summary>
              <Rich text={(round ? round.summary : t.summary)!} />
            </details>
          )}
          {!past && !emptyRoutine && !interrupted && (
            <small>
              Click a line number to comment · Shift-click to extend
            </small>
          )}
        </div>
        {outdated.length > 0 && (
          <div className="r-outdated">
            <strong>
              {outdated.length} {outdated.length === 1 ? "thread" : "threads"}{" "}
              {isDelta ? "outside this comparison" : "on earlier code"}
            </strong>
            {outdated.map(({ th }) => card(th, true))}
          </div>
        )}
        {files.length === 0 && (
          <p className="r-empty">
            {interrupted
              ? "No edits were made. Retry the approved plan or add guidance for the agent."
              : "No file changes in this comparison."}
          </p>
        )}
      </Guide>
      <div className="r-foot i-line">
        {draft && (
          <span className="r-save-hint">Finish the inline comment first</span>
        )}
        {r.reviewing ? (
          <button
            onClick={() =>
              perform({ type: "stop", id: t.id, operation: t.operation! })
            }
          >
            <Square />
            Stop review
          </button>
        ) : emptyRoutine || interrupted ? (
          <Button kind="secondary" onClick={() => show("report")}>
            View run report
          </Button>
        ) : (
          <button
            className="r-ai"
            disabled={busy || !!past || !!draft}
            onClick={() => {
              reviewer.choose(assigned(t));
              show("analyze");
            }}
          >
            <Sparkles />
            AI review
          </button>
        )}
        <div className="spacer" />
        {interrupted && t.recovery?.proposal ? null : interrupted ? (
          <Button disabled={locked || !!draft} onClick={() => retry(true)}>
            <Sparkles />
            Retry implementation
          </Button>
        ) : emptyRoutine ? null : past ? (
          <Button
            onClick={() => {
              view(undefined);
              compare(false);
            }}
          >
            Latest revision
          </Button>
        ) : (
          <>
            {approval &&
              !["merged", "closed"].includes(
                t.delivery?.lifecycle?.stage ?? "",
              ) &&
              (featureDelivery ? (
                <Button onClick={featureDelivery}>Feature delivery</Button>
              ) : t.fix &&
                nextStep(t.revision!.tree, t.delivery) === "feedback" ? (
                <Button disabled={locked} onClick={openPR}>
                  Review checks & replies
                </Button>
              ) : (
                <DeliveryButton
                  task={t}
                  disabled={locked || !!draft}
                  open={() => show("delivery")}
                />
              ))}
            {!approval && (
              <Button
                kind={chosen.length ? "quiet" : "primary"}
                disabled={
                  locked ||
                  !!draft ||
                  approval ||
                  t.requiresChecks ||
                  !!t.recovery?.proposal ||
                  (!!t.attemptName && !t.revision?.patch)
                }
                onClick={() => show("accept")}
              >
                <Check />
                Accept locally
              </Button>
            )}
            {(!approval || !!chosen.length) && (
              <Button
                kind={chosen.length ? "primary" : "quiet"}
                title={
                  !chosen.length
                    ? "Select Send in one or more threads first"
                    : undefined
                }
                disabled={
                  locked || !!draft || !chosen.length || !!t.recovery?.proposal
                }

                onClick={() => show("send")}
              >
                <Send />
                Send feedback{chosen.length ? " (" + chosen.length + ")" : ""}
              </Button>
            )}
          </>
        )}
      </div>
      {interrupted && retryNow && (
        <Modal title="Retry implementation" narrow close={() => retry(false)}>
          <div className="i-scroll t-confirm">
            <p>
              No edits were made. Add guidance or run the same plan again in
              this worktree.
            </p>
            <CheckActions task={t} act={act} retryNow={() => retry(false)} />
          </div>
        </Modal>
      )}
      {modal === "delivery" ? (
        <DeliveryPanel
          reviewTarget={reviewTarget}
          task={t}
          act={act}
          close={() => show(undefined)}
        />
      ) : (
        modal && (
          <Modal
            narrow={modal !== "report"}
            title={
              modal === "report"
                ? "Review details"
                : modal === "accept"
                  ? "Accept revision " + number + " locally"
                  : modal === "analyze"
                    ? "Request AI review"
                    : "Send feedback to agent"
            }
            close={() => show(undefined)}
          >
            <div className="i-scroll t-confirm">
              {modal === "report" ? (
                <>
                  <h3>
                    Revision {current} · {status}
                  </h3>
                  {t.scheduled && (
                    <p>
                      {t.routine
                        ? "Routine v" + t.routine.revision
                        : "Scheduled start"}{" "}
                      · {when(t.scheduled)}
                    </p>
                  )}
                  {emptyRoutine && t.summary && <Rich text={t.summary} />}
                  <div className="t-checks">
                    {checks.map((c) => (
                      <details key={c.command} open>
                        <summary className={c.status}>
                          <code>{c.command}</code>
                          <span>
                            {c.status} {c.code}
                          </span>
                        </summary>
                        <pre>{c.output || "No output recorded"}</pre>
                      </details>
                    ))}
                  </div>
                  {!past && (
                    <>
                      {!locked && !draft && !t.recovery?.proposal && (
                        <CheckActions task={t} act={act} />
                      )}
                      <History task={t} />
                    </>
                  )}
                  {t.delivery?.replies?.map((reply) => (
                    <div
                      className="r-preview"
                      key={reply.item.id + ":" + reply.revision}
                    >
                      <strong>
                        R{reply.revision} · {reply.item.title}
                      </strong>
                      <p>{reply.item.text}</p>
                      <p>Agent · {reply.text}</p>
                    </div>
                  ))}
                  <BoundMemory
                    choice={memory}
                    bound={t.memory}
                    approve={(s) =>
                      void act({
                        type: "reapproveMemory",
                        id: t.id,
                        previous: t.memory!,
                        memory: s,
                      }).catch((e) => warn(String(e)))
                    }
                  />
                  <h3>Plan</h3>
                  <Rich text={t.plan.body} />
                  {memory.project && !past && (
                    <SchedulesButton project={memory.project.id} task={t} />
                  )}
                  <h3>Folder</h3>
                  <p>{t.folder}</p>
                  <h3>Activity</h3>
                  <AgentTimeline events={t.events} />
                </>
              ) : modal === "accept" ? (
                <>
                  <p>
                    Mark this exact revision as reviewed. New edits stay
                    uncommitted in the local worktree. No issues or pull
                    requests will change.
                  </p>
                  <h3>
                    {status} · {pending.length} unresolved
                  </h3>
                  <code>{t.branch}</code>
                </>
              ) : modal === "analyze" ? (
                <>
                  <p>
                    Revision {number} · Implementing agent{" "}
                    {agentLabel(assigned(t))}
                  </p>
                  <AgentPicker value={reviewer} disabled={busy} review />
                  <MemoryPicker
                    choice={memory}
                    agent={
                      reviewer.selected &&
                      agentLabel(reviewer.selected) +
                        " · " +
                        reviewer.selected.account
                    }
                  />
                  <p>
                    Read-only review of the full eligible diff, plan and check
                    status. No logs, private comments or other reviews are
                    included. Findings start unselected.
                  </p>
                  {previewError && <Note>{previewError}</Note>}
                  {ready && <ReviewDisclosure input={preview.input} />}
                </>
              ) : (
                <>
                  <p>
                    One more local pass with {agentLabel(assigned(t))} on
                    revision {number}. Only the selected threads go to the
                    agent, along with the plan and relevant source files.
                  </p>
                  <MemoryPicker
                    choice={memory}
                    agent={
                      agentLabel(assigned(t)) + " · " + assigned(t).account
                    }
                  />
                  {chosen.map((th) => (
                    <div className="r-preview" key={th.id}>
                      <code>{label(th.anchor)}</code>
                      <p>{th.text}</p>
                      {th.replies.map((x, i) => (
                        <p key={i}>
                          {x.author} · {x.text}
                        </p>
                      ))}
                    </div>
                  ))}
                  <h3>Editable files</h3>
                  {t.plan.files.map((f) => (
                    <code key={f} className="t-path">
                      {f}
                    </code>
                  ))}
                  {t.project && (
                    <ProjectSummary
                      project={t.project}
                      checks={t.plan.checks}
                    />
                  )}
                  <h3>Rerun checks</h3>
                  {t.plan.checks.length ? (
                    t.plan.checks.map((c) => (
                      <code className="t-path" key={c}>
                        $ {c}
                      </code>
                    ))
                  ) : (
                    <p>No checks configured.</p>
                  )}
                  <p>
                    Commands can run project code throughout the isolated
                    worktree. Changes stay local for your next review.
                  </p>
                </>
              )}
            </div>
            {modal !== "report" && (
              <div className="i-line i-bottom">
                <button onClick={() => show(undefined)}>Cancel</button>
                <div className="spacer" />
                <Button
                  disabled={
                    locked ||
                    ((modal === "analyze" || modal === "send") &&
                      memory.blocked) ||
                    (modal === "analyze" && !ready)
                  }

                  onClick={() =>
                    send(
                      modal === "send"
                        ? {
                            type: "revise",
                            memory: memory.selection,
                            threads: chosen.map((x) => x.id),
                          }
                        : modal === "analyze"
                          ? {
                              type: "analyze",
                              memory: memory.selection,
                              reviewer: reviewer.selected,
                              preview: preview?.stamp,
                            }
                          : { type: "accept" },
                    )
                  }
                >
                  {modal === "send"
                    ? "Revise & rerun checks"
                    : modal === "analyze"
                      ? "Start review"
                      : "Accept revision"}
                </Button>
              </div>
            )}
          </Modal>
        )
      )}
    </section>
  );
}
