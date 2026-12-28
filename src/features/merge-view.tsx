import { Button, Modal, Note } from "../design/Controls";
import { useEffect, useState } from "react";
import {
  ExternalLink,
  GitMerge,
  ListOrdered,
  Pause,
  Check,
} from "lucide-react";
import { message } from "../issues/components";
import type { Task, TaskBridge } from "../tasks/types";
import type { Feature } from "./model";
import {
  eligible,
  needsInspection,
  mergeSummary,
  methodName,
  pendingStep,
  type MergeRequest,
  type MergeMethod,
  type MergePreview,
  type MergeReport,
  type MergeRow,
} from "./merges";

export function useMergeReports(
  features: Feature[],
  tasks: Task[],
  home: boolean,
  view: string,
) {
  const [reports, set] = useState(new Map<string, MergeReport>());
  const [tick, bump] = useState(0);
  const visible = features.filter(
    (f) =>
      f.projects &&
      (view === f.id || (home && !view)) &&
      tasks.some((t) => t.combined?.feature === f.id && t.delivery?.pull),
  );
  const key = JSON.stringify(
    visible.map((f) => [
      f.id,
      f.version,
      tasks
        .filter((t) => t.combined?.feature === f.id)
        .map((t) => [
          t.id,
          t.review?.serial,
          t.delivery?.pushed,
          t.delivery?.pull?.number,
          t.changed,
        ]),
    ]),
  );
  const active = visible.some((f) => {
    const b = reports.get(f.id)?.batch,
      s = pendingStep(b);
    return s && (!b?.paused || (s.sent && !s.inspected));
  });
  function change(id: string, r: MergeReport) {
    set((prev) => new Map(prev).set(id, r));
  }
  useEffect(() => {
    let live = true,
      loading = false;
    async function read(force = false) {
      if (document.hidden || loading) return;
      loading = true;
      for (const f of visible) {
        if (!live) return;
        const result = await window.desktop.tasks
          .act({ type: "featureMerges", feature: f.id, op: "status", force })
          .catch(() => undefined);
        if (live && result?.merges) change(f.id, result.merges);
      }
      loading = false;
    }
    void read(!active);
    const focus = () => void read();
    const interval = setInterval(focus, active ? 5000 : 120000);
    document.addEventListener("visibilitychange", focus);
    return () => {
      live = false;
      clearInterval(interval);
      document.removeEventListener("visibilitychange", focus);
    };
  }, [key, tick, active, view]);
  return { reports, change, refresh: () => bump((n) => n + 1) };
}
export type MergeProps = {
  report?: MergeReport;
  setReport: (r: MergeReport) => void;
};
type Props = MergeProps & {
  f: Feature;
  tasks: Task[];
  act: TaskBridge["act"];
  open: (id: string) => void;
  disabled: boolean;
};
export function MergePanel({
  f,
  tasks,
  act,
  report,
  setReport,
  open,
  disabled,
}: Props) {
  const [preview, show] = useState<MergePreview>(),
    [busy, wait] = useState(false),
    [error, warn] = useState(""),
    [limit, select] = useState<number>(),
    [methods, choose] = useState<Record<string, MergeMethod>>({});
  const rows = report?.rows ?? [],
    batch = report?.batch,
    step = pendingStep(batch),
    running = step && !batch?.paused;
  const inspectFirst = needsInspection(batch);
  const pending = rows.find((r) => r.project === step?.project)?.observation;
  const ready = inspectFirst ? [] : eligible(rows),
    count = Math.min(limit ?? ready.length, ready.length);
  const selected = ready.slice(0, count);
  const method = (row: MergeRow) =>
    row.observation!.methods.includes(methods[row.project])
      ? methods[row.project]
      : row.observation!.methods[0];
  async function run(request: MergeRequest) {
    wait(true);
    warn("");
    try {
      const r = await act({ type: "featureMerges", feature: f.id, ...request });
      setReport(r.merges!);
      show(r.mergePreview);
      if (request.op === "approve") select(undefined);
    } catch (e) {
      show(undefined);
      warn(message(e));
    } finally {
      wait(false);
    }
  }
  async function visit(row: MergeRow) {
    const t = tasks.find((x) => x.id === row.task);
    if (!t?.review || !t.revision) return;
    try {
      await act({
        type: "openPull",
        id: t.id,
        tree: t.revision.tree,
        serial: t.review.serial,
      });
    } catch (e) {
      warn(message(e));
    }
  }
  const draft = preview?.steps[0].method === "READY";
  const locked = busy || disabled;
  return (
    <section className="fm" aria-label="Merge readiness">
      <div className="i-line">
        <GitMerge />
        <strong aria-live="polite">
          {report
            ? !step && ready.length
              ? ready.length + (ready.length === 1 ? " PR ready" : " PRs ready")
              : (mergeSummary(report) ?? "All PRs merged")
            : "Checking merge readiness…"}
        </strong>
        <div className="spacer" />
        {report && (
          <small>Checked {new Date(report.checked).toLocaleTimeString()}</small>
        )}
        <button
          disabled={locked}
          onClick={() => run({ op: "status", force: true })}
        >
          Refresh readiness
        </button>
      </div>
      {step && batch && (
        <div className="fm-progress">
          <div className="i-line">
            <span>
              {batch.steps.filter((s) => s.result).length} of{" "}
              {batch.steps.length} confirmed
            </span>
            {running && (
              <button
                disabled={busy}
                onClick={() => run({ op: "stop", batch: batch.id })}
              >
                <Pause />
                Stop remaining merges
              </button>
            )}
          </div>
          {step.sent && !step.inspected && (
            <small>
              Sent a request for {step.name} #{step.target.pull.number}. GitHub
              can finish it even if you stop or close Cheesesauce.
            </small>
          )}
          {inspectFirst &&
            pending?.stage === "open" &&
            !pending.entry &&
            !step.expected && (
              <button
                disabled={busy}
                onClick={() => run({ op: "inspected", batch: batch.id })}
              >
                I checked GitHub · Allow a new preview
              </button>
            )}
          {batch.paused && (
            <details>
              <summary>What changed</summary>
              {batch.steps.map((s) => {
                const o = rows.find(
                  (r) => r.project === s.project,
                )?.observation;
                return (
                  <div key={s.project}>
                    <strong>{s.name}</strong>
                    <small>
                      Approved · {s.head.slice(0, 9)} into {s.base.slice(0, 9)}{" "}
                      · {s.review}
                    </small>
                    <small>
                      Current ·{" "}
                      {o
                        ? o.head.slice(0, 9) +
                          " into " +
                          o.base.slice(0, 9) +
                          " · " +
                          o.review
                        : "Unavailable"}
                    </small>
                    {s.checks
                      .filter((c) => !o?.checks.includes(c))
                      .map((c, i) => (
                        <small key={i}>Previously · {c}</small>
                      ))}
                    {o?.checks
                      .filter((c) => !s.checks.includes(c))
                      .map((c, i) => (
                        <small key={i}>Now · {c}</small>
                      ))}
                  </div>
                );
              })}
            </details>
          )}
        </div>
      )}
      <ol>
        {rows.map((row, i) => {
          const o = row.observation,
            entry = o?.entry,
            prior = rows.slice(0, i).find((x) => !x.merged);
          return (
            <li
              key={row.project}
              className={
                row.merged ? "done" : row.blockers.length ? "blocked" : ""
              }
            >
              <span className="fm-order">{row.merged ? <Check /> : i + 1}</span>
              <div>
                <div className="i-line">
                  <strong>{row.name}</strong>
                  {row.target && (
                    <button onClick={() => visit(row)}>
                      #{row.target.pull.number}
                      <ExternalLink />
                    </button>
                  )}
                  <div className="spacer" />
                  {o?.canReady && !running && !inspectFirst && (
                    <button
                      disabled={locked}
                      onClick={() => run({ op: "ready", project: row.project })}
                    >
                      Mark ready for review
                    </button>
                  )}
                  {selected.includes(row) && !running && (
                    <select
                      aria-label={"Merge method for " + row.name}
                      disabled={locked}
                      value={method(row)}
                      onChange={(e) =>
                        choose({
                          ...methods,
                          [row.project]: e.target.value as MergeMethod,
                        })
                      }
                    >
                      {o!.methods.map((m) => (
                        <option key={m} value={m}>
                          {methodName[m]}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                {f.projects?.find((p) => p.id === row.project)?.reason && (
                  <small>
                    {f.projects.find((p) => p.id === row.project)?.reason}
                  </small>
                )}
                {row.blockers.length > 0 && (
                  <div className="fm-alert">{row.blockers.join(" · ")}</div>
                )}
                {entry && (
                  <strong>
                    Queue position {entry.position} ·{" "}
                    {entry.state.toLowerCase().replaceAll("_", " ")}
                    {o?.queueChecks &&
                      " · Checks " + o.queueChecks.toLowerCase()}
                  </strong>
                )}
                {row.merged && (
                  <small>
                    Merged as {o?.result?.sha.slice(0, 9)} ·{" "}
                    {o?.result?.by ?? "GitHub"}
                  </small>
                )}
                {!row.merged && o && (
                  <small>
                    {o.head.slice(0, 9)} → {row.target!.destination.base} ·{" "}
                    {o.review}
                    {prior ? " · After " + prior.name : ""}
                  </small>
                )}
                {o?.warnings.map((w, j) => (
                  <small key={j}>Advisory · {w}</small>
                ))}
                {o && !row.merged && (
                  <details>
                    <summary>{o.checks.length} GitHub checks</summary>
                    {o.checks.map((c, j) => (
                      <small key={j}>{c}</small>
                    ))}
                  </details>
                )}
                {row.task && row.blockers.length > 0 && (
                  <button onClick={() => open(row.task!)}>
                    Review diff and feedback
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {!!ready.length && !running && (
        <div className="i-line">
          {ready.length > 1 && (
            <select
              aria-label="Merge through"
              disabled={locked}
              value={count}
              onChange={(e) => select(Number(e.target.value))}
            >
              {ready.map((r, i) => (
                <option key={r.project} value={i + 1}>
                  Through {r.name}
                </option>
              ))}
            </select>
          )}
          <Button
            disabled={locked}
            onClick={() =>
              run({
                op: "preview",
                choices: selected.map((r) => ({
                  project: r.project,
                  method: method(r),
                })),
              })
            }
          >
            <ListOrdered />
            Review {count} {count === 1 ? "merge" : "merges"}
          </Button>
        </div>
      )}
      {busy && <small role="status">Checking GitHub…</small>}
      {error && (
        <Note tone="danger" clear={() => warn("")}>
          {error}
        </Note>
      )}
      {preview && (
        <Modal
          title={draft ? "Mark ready for review" : "Review ordered merges"}
          close={busy ? undefined : () => show(undefined)}
        >
          <div className="ft">
            <section className="ft-projects fm-preview">
              <h2>
                {draft
                  ? "Mark this draft ready for review?"
                  : "Approve this sequence?"}
              </h2>
              <p>
                {draft
                  ? "This may notify reviewers. It gives no permission to merge."
                  : "Each PR must merge before the next submission. Changed conditions pause the remaining steps."}
              </p>
              {preview.steps.map((s, i) => (
                <div className="ft-repository" key={s.project}>
                  <strong>
                    {i + 1}. {s.target.destination.repository} #
                    {s.target.pull.number}
                  </strong>
                  <p>
                    {s.method === "READY"
                      ? "Mark ready for review"
                      : methodName[s.method]}
                    {s.queueMethod && s.method === "QUEUE"
                      ? " · " + s.queueMethod.toLowerCase()
                      : ""}{" "}
                    as {s.target.destination.account}
                  </p>
                  <code>
                    {s.target.branch} @ {s.head} → {s.target.destination.base} @{" "}
                    {s.base}
                  </code>
                  {s.headline && <p>Commit title · {s.headline}</p>}
                  {s.method === "QUEUE" && (
                    <p>
                      GitHub can merge this PR against a newer target even if
                      you stop or close the desktop.
                    </p>
                  )}
                  <small>Reviewed tree · {s.tree}</small>
                  <small>
                    Verified together{" "}
                    {f.history?.[0] &&
                      new Date(f.history[0].at).toLocaleString()}
                  </small>
                  <small>{s.review}</small>
                  {s.checks.map((c, j) => (
                    <small key={j}>{c}</small>
                  ))}
                  {s.warnings.map((w, j) => (
                    <small key={j}>Advisory · {w}</small>
                  ))}
                </div>
              ))}
            </section>
            <footer className="i-line">
              <button disabled={busy} onClick={() => show(undefined)}>
                Back
              </button>
              <div className="spacer" />
              <Button
                disabled={busy}
                onClick={() => run({ op: "approve", token: preview.token })}
              >
                {busy
                  ? "Verifying…"
                  : draft
                    ? "Confirm ready for review"
                    : "Approve " +
                      preview.steps.length +
                      (preview.steps.length === 1 ? " step" : " steps")}
              </Button>
            </footer>
          </div>
        </Modal>
      )}
    </section>
  );
}
