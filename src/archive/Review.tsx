import { useMemo, useRef, useState } from "react";
import { Archive, FolderOpen, RotateCcw } from "lucide-react";
import { Button, Note, Status, Modal } from "../design/Controls";
import { Rich, message } from "../issues/components";
import { Guide } from "../reading/Guide";
import { parsePatch, label, locate, type Point } from "../review/diff";
import { History } from "../tasks/controls";
import { agentLabel, type Task, type TaskBridge } from "../tasks/types";
import { TaskHeader, type TaskNavigation } from "../workspace/TaskHeader";
import type { Memory } from "../workspace/memory";
import { archiveBlock } from "./model";
import { StorageButton } from "./Storage";

type Props = { task: Task; act: TaskBridge["act"] };
export function ArchiveButton({ task, act }: Props) {
  const [show, setShow] = useState(false),
    [error, warn] = useState(""),
    [busy, wait] = useState(false);
  const reason = archiveBlock(task);
  async function archive() {
    wait(true);
    try {
      await act({ type: "archiveTask", id: task.id, updated: task.updated });
    } catch (e) {
      warn(message(e));
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <button
        title={reason ?? "Archive task and keep files"}
        aria-label="Archive task"
        disabled={!!reason}
        onClick={() => setShow(true)}
      >
        <Archive />
      </button>
      {show && (
        <Modal title="Archive task?" close={() => setShow(false)} narrow>
          <div className="s-body i-scroll">
            <h2>{task.issue.title}</h2>
            <p>
              Move this task out of active work. The worktree, staging area,
              review history and unsent comments stay on this desktop.
            </p>
            <p>
              Find it again in Tasks → Archived. You can review cleanup
              suggestions separately in Storage.
            </p>
            {error && <Note tone="danger">{error}</Note>}
            <div className="i-line">
              <Button kind="secondary" onClick={() => setShow(false)}>
                Cancel
              </Button>
              <div className="spacer" />
              <Button busy={busy} onClick={archive}>
                Archive and keep files
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
export function SavedReview({
  task: t,
  act,
  book,
  ...nav
}: Props & TaskNavigation & { book: Memory }) {
  const [error, warn] = useState(""),
    [busy, wait] = useState(false),
    [conflict, ask] = useState<string>();
  const [choice, pick] = useState<number>(),
    [delta, compare] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const focus = useState(false);
  const history = t.review?.history ?? [],
    number = choice ?? history.length + 1;
  const round = history.at(number - 1) ?? t,
    rev = round.revision;
  const patch = delta && rev?.delta !== undefined ? rev.delta : rev?.patch;
  const files = useMemo(() => parsePatch(patch ?? ""), [patch]);
  const plan = ("priorPlan" in round && round.priorPlan) || t;
  const key = ["review", t.id, number, rev?.tree].join(":");
  const draft = book.get<{ point: Point; text: string } | undefined>(
    key + "draft",
    undefined,
  );
  const unsent = book.get<
    { key: string; text: string; location: string } | undefined
  >("unfinished:" + t.id, undefined);
  const threads = useMemo(
    () =>
      (t.review?.threads ?? []).map((th) => ({
        th,
        at:
          th.anchor.revision <= number
            ? locate(files, th.anchor, number, delta)
            : undefined,
      })),
    [t.review?.threads, files, number, delta],
  );
  const comments = new Map<string, typeof threads>();
  for (const entry of threads)
    if (entry.at) {
      const k = entry.at.file + ":" + (entry.at.end ?? entry.at.row);
      const group = comments.get(k) ?? [];
      group.push(entry);
      comments.set(k, group);
    }
  const d = t.delivery;
  async function restore(separate = false) {
    wait(true);
    warn("");
    ask(undefined);
    try {
      ask(
        (
          await act({
            type: "restoreTask",
            id: t.id,
            at: t.archived!,
            separate,
          })
        ).restoreConflict,
      );
    } catch (e) {
      warn(message(e));
    } finally {
      wait(false);
    }
  }
  function thread({ th }: (typeof threads)[number]) {
    return (
      <article className="r-thread" key={th.id}>
        <strong>
          {label(th.anchor)} · R{th.anchor.revision} · {th.author}
          {th.resolved ? " · Resolved" : ""}
        </strong>
        <p>{th.text}</p>
        {th.replies.map((r, i) => (
          <p className="r-reply" key={i}>
            {r.author} · R{r.revision} · {r.text}
          </p>
        ))}
      </article>
    );
  }
  return (
    <section className="ds-surface t-work r-work saved-review">
      <TaskHeader task={t} {...nav}>
        <StorageButton />
        {!t.release && (
          <button
            onClick={() =>
              void act({ type: "showFolder", id: t.id, key: t.id }).catch((e) =>
                warn(message(e)),
              )
            }
          >
            <FolderOpen /> Open folder
          </button>
        )}
      </TaskHeader>
      <div className={"r-title" + (focus[0] ? " reading-title" : "")}>
        <h2>{t.issue.title}</h2>
        <div className="i-line">
          <Status tone="muted">Archived · Read only</Status>
          <span>
            {t.release && t.release.state !== "released"
              ? "Interrupted worktree operation"
              : t.release
                ? "Worktree released · " + t.release.head.slice(0, 12)
                : "Worktree kept"}
          </span>
          <div className="spacer" />
          <Button busy={busy} kind="secondary" onClick={() => void restore()}>
            <RotateCcw />
            {t.release && t.release.state !== "released"
              ? "Reconcile worktree"
              : t.release
                ? "Restore worktree"
                : "Unarchive"}
          </Button>
        </div>
      </div>
      {error && <Note tone="danger">{error}</Note>}
      {conflict && (
        <Modal title="Restore separately?" narrow close={() => ask(undefined)}>
          <div className="s-body">
            <p>{conflict}</p>
            <Button onClick={() => void restore(true)}>
              Create separate worktree
            </Button>
          </div>
        </Modal>
      )}
      <Guide
        offline
        key={key + delta}
        focusMode={focus}
        owner={t}
        locked
        source={{
          kind: "local",
          task: t.id,
          head: rev?.tree ?? "",
          base: t.base.sha,
        }}
        files={files}
        book={book}
        progress={"archive:" + key + delta}
        version={rev?.tree ?? ""}
        body={body}
        comment={() => {}}
        after={(i, j) => comments.get(i + ":" + j)?.map(thread)}
        tools={
          <>
            <select
              aria-label="Saved revision"
              value={number}
              onChange={(e) => {
                pick(Number(e.target.value));
                compare(false);
              }}
            >
              {[...history, t].map((r, i) => (
                <option key={i} value={i + 1}>
                  R{i + 1} · {r.revision?.tree.slice(0, 10) ?? "Run report"}
                </option>
              ))}
            </select>
            {rev?.delta !== undefined && (
              <button aria-pressed={delta} onClick={() => compare(!delta)}>
                Since R{number - 1}
              </button>
            )}
          </>
        }
      >
        <div className="saved-report">
          <strong>
            Saved review · R{number} ·{" "}
            {new Date(rev?.captured ?? t.updated).toLocaleString()}
          </strong>
          <p>
            {round.summary ?? (!patch ? "No changes in this revision." : "")}
          </p>
          {round.error && <Note>{round.error}</Note>}
          {(draft?.text || unsent) && (
            <Note tone="info">
              Unsent comment ·{" "}
              {draft?.text ?? [unsent?.location, unsent?.text].join(" · ")}
            </Note>
          )}
          {(t.review?.analyses ?? [])
            .filter((a) => a.revision === number)
            .map((a, i) => (
              <div className="r-analysis" key={i}>
                {agentLabel(a.reviewer)} · {a.summary}
              </div>
            ))}
          {round === t && t.review?.analysis && !t.review.analyses?.length && (
            <p>{t.review.analysis}</p>
          )}
          <details open={!files.length || undefined}>
            <summary>
              Checks · {round.checks.length} historical{" "}
              {round.checks.length === 1 ? "result" : "results"}
              {round.changed ? " · Outdated" : ""}
            </summary>
            {round.checks.map((c, i) => (
              <div key={i}>
                <Status
                  tone={
                    c.status === "passed"
                      ? "success"
                      : c.status === "failed"
                        ? "danger"
                        : "muted"
                  }
                >
                  {c.status} · {c.command}
                </Status>
                <pre>{c.output || "No output"}</pre>
              </div>
            ))}
          </details>
          <details>
            <summary>Plan and conversation</summary>
            <Rich text={plan.plan.body} />
            {plan.plan.files.map((f) => (
              <code key={f}>{f} </code>
            ))}
            {plan.messages.map((m, i) => (
              <p key={i}>
                {m.role} · {m.text}
              </p>
            ))}
          </details>
          {!!threads.length && (
            <details>
              <summary>All feedback · {threads.length}</summary>
              {threads.map(thread)}
            </details>
          )}
          <details>
            <summary>Run history and delivery</summary>
            <History task={t} />
            {t.events.map((s, i) => (
              <p key={i}>{s}</p>
            ))}
            {d && (
              <>
                <p>
                  {d.destination?.repository} · {d.branch ?? t.branch}{" "}
                  {d.pull && " · PR #" + d.pull.number} {d.lifecycle?.stage}
                </p>
                {d.commits.map((c) => (
                  <p key={c.sha}>
                    <code>{c.sha}</code> {c.message}
                  </p>
                ))}
                {d.pushed && <p>Pushed · {d.pushed}</p>}{" "}
                {d.pull && <p>{d.pull.url}</p>}
                {d.lifecycle && (
                  <p>
                    {new Date(d.lifecycle.checked).toLocaleString()} ·{" "}
                    {d.lifecycle.mergeSha} {d.lifecycle.release?.tag}
                  </p>
                )}
                {d.replies?.map((r, i) => (
                  <p key={i}>
                    {r.item.title} · {r.text}
                  </p>
                ))}
              </>
            )}
          </details>
        </div>
      </Guide>
    </section>
  );
}
