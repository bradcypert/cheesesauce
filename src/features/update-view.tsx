import { Button, Note } from "../design/Controls";
import { Screen } from "../workspace/Screen";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, GitMerge, RefreshCw } from "lucide-react";
import { message } from "../issues/components";
import { Resolve } from "../combine/view";
import type { Resolution } from "../combine/types";
import type { Task, TaskBridge } from "../tasks/types";
import type { Feature } from "./model";
import { attention, type Impact, type Comparison } from "./updates";
import { parsePatch } from "../review/diff";

export function useTargets(
  features: Feature[],
  tasks: Task[],
  home: boolean,
  view: string,
) {
  const [state, set] = useState(new Map<string, Impact[]>());
  const [tick, bump] = useState(0);
  const lastRefresh = useRef("");
  const signature = JSON.stringify(
    features.map((f) => [
      f.id,
      f.version,
      tasks
        .filter((t) => t.combined?.feature === f.id || t.feature?.id === f.id)
        .map((t) => [
          t.id,
          t.base.sha,
          t.phase,
          t.review?.serial,
          t.delivery?.pushed,
          t.delivery?.pull?.number,
          t.delivery?.lifecycle?.stage,
          t.feature?.retained,
        ]),
    ]),
  );
  useEffect(() => {
    let live = true;
    async function scan(force = false) {
      if (document.hidden) return;
      for (const f of features) {
        if (!live) return;
        if (f.mode !== "one" || (!(home && !view) && view !== f.id)) continue;
        const result = await window.desktop.tasks
          .act({ type: "observeTargets", feature: f.id, force })
          .catch(() => undefined);
        if (live && result?.impacts)
          set((prev) => new Map(prev).set(f.id, result.impacts!));
      }
    }
    const timer = setInterval(() => void scan(), 180000);
    const focus = () => void scan();
    document.addEventListener("visibilitychange", focus);
    const refreshKey = JSON.stringify([view, home, tick]);
    void scan(lastRefresh.current !== refreshKey);
    lastRefresh.current = refreshKey;
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", focus);
    };
  }, [signature, view, home, tick]);
  return { state, refresh: () => bump((n) => n + 1) };
}
function Patch({ text }: { text: string }) {
  if (!text) return <p>No file changes in this comparison.</p>;
  return (
    <>
      {parsePatch(text).map((file, i) => (
        <details className="tu-file" open key={i}>
          <summary>
            {file.path}{" "}
            <span>
              +{file.added} −{file.removed}
            </span>
          </summary>
          {file.note && <small>{file.note}</small>}
          <pre className="ft-diff">
            {file.rows.map((row, i) => (
              <span key={i} className={row.kind}>
                {row.kind === "add" ? "+" : row.kind === "del" ? "−" : " "}
                {row.text}
                {"\n"}
              </span>
            ))}
          </pre>
        </details>
      ))}
    </>
  );
}
type Props = {
  f: Feature;
  rows: Impact[];
  tasks: Task[];
  act: TaskBridge["act"];
  open: (id: string) => void;
  close: () => void;
  refresh: () => void;
};
const label = (r: Impact) =>
  r.problem
    ? "Check target"
    : r.conflicts
      ? r.conflicts + " conflict" + (r.conflicts === 1 ? "" : "s")
      : r.target !== r.base.sha
        ? "Target changed"
        : r.references.some((x) => !x.retained)
          ? "Reference changed"
          : "Up to date";
export function TargetReview(props: Props) {
  const { rows, close, refresh } = props;
  const [choice, pick] = useState(rows.find(attention)?.project);
  const [busy, wait] = useState(false);
  const selected = rows.find((r) => r.project === choice) ?? rows[0];
  return (
    <Screen title="Review target updates" close={busy ? undefined : close}>
      <div className="cg tu">
        <div className="cg-split">
          <aside className="cg-scroll cg-list">
            <h3>Feature targets</h3>
            {rows.map((r) => (
              <button
                key={r.project ?? r.name}
                aria-pressed={r === selected}
                disabled={busy}
                onClick={() => pick(r.project)}
              >
                <span>
                  {r.name}
                  <small className={attention(r) ? "cg-alert" : "cg-ok"}>
                    {label(r)}
                  </small>
                </span>
                {attention(r) ? <GitMerge /> : <Check />}
              </button>
            ))}
            <h3>Verification</h3>
            {rows.map((r) => (
              <div className="tu-reason" key={r.project ?? r.name}>
                {r.name}
                <small>
                  {!r.task
                    ? "Awaiting combined review"
                    : r.problem
                      ? "Waiting for review"
                      : r.target !== r.base.sha
                        ? "Rerun local checks"
                        : "Keep matching local results"}
                </small>
              </div>
            ))}
            {props.f.projects && (
              <div className="tu-reason">
                Shared check
                <small>Regenerate fixtures after updating a repository.</small>
              </div>
            )}
          </aside>
          {selected && (
            <Detail
              {...props}
              row={selected}
              key={JSON.stringify([
                props.f.version,
                selected.project,
                selected.task,
                selected.base.sha,
                selected.target,
                selected.local,
                selected.published,
                selected.problem,
              ])}
              busy={busy}
              wait={wait}
            />
          )}
        </div>
        <footer>
          <button disabled={busy} onClick={refresh}>
            <RefreshCw />
            Check targets
          </button>
          <div className="spacer" />
          <button disabled={busy} onClick={close}>
            Back to feature
          </button>
        </footer>
      </div>
    </Screen>
  );
}
function Detail({
  row: r,
  act,
  tasks,
  f,
  open,
  busy,
  wait,
  refresh,
}: Props & { row: Impact; busy: boolean; wait: (value: boolean) => void }) {
  const [comparison, set] = useState<Comparison>();
  const [incoming, show] = useState<string>();
  const [check, edit] = useState("");
  const [added, include] = useState<string>();
  const [resolutions, decide] = useState<Resolution[]>([]);
  const [error, warn] = useState("");
  const [tab, select] = useState("Incoming");
  const task = tasks.find((t) => t.id === r.task);
  const sequence = useRef(0);
  const request = { feature: f.id, id: r.task!, resolutions, check: added };
  async function compare(list: Resolution[], command = added) {
    const token = ++sequence.current;
    warn("");
    try {
      const result = await act({
        type: "compareTarget",
        ...request,
        resolutions: list,
        check: command,
      });
      if (token !== sequence.current) return;
      set(result.comparison);
      decide(list);
      include(command);
      if (list.length && !result.comparison?.files.length) select("My changes");
    } catch (e) {
      if (token === sequence.current) warn(message(e));
    }
  }
  useEffect(() => {
    if (task && r.target !== r.base.sha && !r.problem) void compare([]);
    else if (r.incoming && r.target)
      void window.desktop.tasks
        .act({
          type: "incomingTarget",
          feature: f.id,
          project: r.project,
          target: r.target,
        })
        .then((result) => {
          if (result.error) warn(result.error);
          else show(result.diff);
        })
        .catch((e) => warn(message(e)));
    return () => {
      sequence.current++;
    };
  }, []);
  async function run(fn: () => Promise<void>) {
    wait(true);
    warn("");
    try {
      await fn();
    } catch (e) {
      warn(message(e));
    } finally {
      wait(false);
    }
  }
  const c = comparison;
  const conflict = c?.files[0];
  return (
    <section className="cg-scroll cg-inspect">
      <div className="cg-filename">
        <h2>
          {r.name} / {r.base.name}
        </h2>
        <span className={attention(r) ? "cg-alert" : "cg-ok"}>{label(r)}</span>
      </div>
      <div className="tu-commits">
        <code>{r.base.sha.slice(0, 10)}</code>
        <ArrowRight />
        <code>{r.target?.slice(0, 10) ?? "Unverified"}</code>
      </div>
      <small>
        Local {r.local?.slice(0, 10) ?? "missing"} · Checked{" "}
        {new Date(r.checked).toLocaleTimeString()}
      </small>
      {r.remote && r.remoteChecked && (
        <small>
          GitHub {r.remote.slice(0, 10)} · Checked{" "}
          {new Date(r.remoteChecked).toLocaleTimeString()}
        </small>
      )}
      {r.problem && <Note>{r.problem}</Note>}
      {error && <Note tone="danger">{error}</Note>}
      {r.incoming && (
        <p>
          {r.incoming.length} incoming file{r.incoming.length === 1 ? "" : "s"}{" "}
          · Overlapping files {r.overlaps?.length ?? 0}
          {r.overlaps?.length ? " — " + r.overlaps.join(", ") : ""}
        </p>
      )}
      {!!r.supplied?.length && (
        <p>Already on the target · {r.supplied.join(", ")}</p>
      )}
      {r.references.map((x) => (
        <details className="tu-file" key={x.stamp} open={!x.retained}>
          <summary>
            {x.title} · {x.path} ·{" "}
            {x.retained ? "Original retained" : "Review reference"}
          </summary>
          <small>Approved planning context</small>
          <pre>{x.previous}</pre>
          <small>Updated file</small>
          <pre>{x.next ?? "Deleted"}</pre>
          {!x.retained && (
            <>
              <p>
                Dequeue or finish this task before deciding. No new file is sent
                to the agent.
              </p>
              <button
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await act({
                      type: "retainReference",
                      feature: f.id,
                      id: x.task,
                      stamp: x.stamp,
                    });
                    refresh();
                  })
                }
              >
                Keep original reference
              </button>
            </>
          )}
        </details>
      ))}
      {incoming !== undefined && (
        <>
          <h3>Incoming</h3>
          <Patch text={incoming} />
        </>
      )}
      {!task && (
        <p>
          Prepare a combined review to update this repository. Independent tasks
          can continue on their pinned inputs.
        </p>
      )}
      {task?.combined?.updates
        ?.slice()
        .reverse()
        .map((update) => (
          <details key={update.workspace} className="tu-file">
            <summary>
              Updated {update.old.sha.slice(0, 9)} → {update.target.slice(0, 9)}{" "}
              · {new Date(update.at).toLocaleString()}
            </summary>
            <small>Previous worktree · {update.folder}</small>
            <small>Original tree · {update.tree}</small>
            <small>Prepared tree · {update.candidate}</small>
            {update.delivery?.commits.map((commit) => (
              <small key={commit.sha}>
                {commit.sha.slice(0, 10)} · {commit.message}
              </small>
            ))}
          </details>
        ))}
      {task && (
        <button disabled={busy} onClick={() => open(task.id)}>
          Open current review
        </button>
      )}
      {task && !c && !r.problem && !error && r.target !== r.base.sha && (
        <p>Comparing contributions…</p>
      )}
      {c && task && (
        <>
          {c.unpublished && (
            <details className="tu-file">
              <summary>Unpublished edits included in this update</summary>
              <Patch text={c.unpublished} />
            </details>
          )}
          {conflict?.conflict && (
            <div className="tu-conflict">
              <h3>
                {conflict.path} · {c.files.length} remaining
              </h3>
              <Resolve
                key={conflict.conflict.key}
                conflict={conflict.conflict}
                target={f.id}
                rows={[task]}
                selection={{ picks: [], resolutions }}
                stamp={c.stamp}
                act={act}
                busy={busy}
                approve={(decision) =>
                  void run(() => compare([...resolutions, decision]))
                }
              />
            </div>
          )}
          {!!resolutions.length && (
            <button disabled={busy} onClick={() => void compare([])}>
              Revisit resolutions
            </button>
          )}
          <div className="tu-tabs">
            {["Incoming", "My changes", "Since my review"].map((x) => (
              <button
                aria-pressed={tab === x}
                key={x}
                onClick={() => select(x)}
              >
                {x}
              </button>
            ))}
          </div>
          {tab !== "Incoming" && !c.tree ? (
            <p>Approve each resolution to see the refreshed patch.</p>
          ) : (
            <>
              {tab === "Since my review" && (
                <p>
                  Only contribution files are shown. Previous comments stay on
                  their original revision. Check locations that no longer match.
                </p>
              )}
              <Patch
                text={
                  (tab === "Incoming"
                    ? c.incoming
                    : tab === "My changes"
                      ? c.patch
                      : c.delta) ?? ""
                }
              />
            </>
          )}
          {c.tree && (
            <div className="tu-verify">
              <h3>Verify {c.tree.slice(0, 10)}</h3>
              {c.setup.map((s) => (
                <small key={s}>{s}</small>
              ))}
              {c.impact.checks.map((s) => (
                <code key={s}>{s}</code>
              ))}
              {!c.impact.checks.length && (
                <>
                  <label>
                    Local check
                    <input
                      placeholder="Enter a project check"
                      value={check}
                      onChange={(e) => edit(e.target.value)}
                    />
                  </label>
                  <button
                    disabled={busy || !check.trim()}
                    onClick={() =>
                      run(() => compare(resolutions, check.trim()))
                    }
                  >
                    Preview check
                  </button>
                </>
              )}
              <p>
                Prepare a separate worktree for {r.name}. Review the result
                before committing
                {task.delivery?.pull
                  ? " to PR #" + task.delivery.pull.number
                  : ""}
                . Nothing will be pushed.
              </p>
              <Button
                disabled={busy || !c.impact.checks.length}
                onClick={() =>
                  run(async () => {
                    await act({
                      type: "applyTarget",
                      ...request,
                      stamp: c.stamp,
                    });
                    refresh();
                    open(task.id);
                  })
                }
              >
                {busy ? "Preparing…" : "Approve update & run checks"}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
