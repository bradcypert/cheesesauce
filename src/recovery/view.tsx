import { useState, useEffect, useRef } from "react";
import {
  Check,
  GitFork,
  History,
  MessageSquare,
  Play,
  ArrowRight,
  Sparkles,
  Terminal,
} from "lucide-react";
import { Modal, Note, Button, Status } from "../design/Controls";
import { AgentText } from "../design/Agent";
import { message, Rich } from "../issues/components";
import {
  agentLabel,
  assigned,
  type Plan,
  type Task,
  type TaskBridge,
} from "../tasks/types";
import { ProjectSummary } from "../projects/view";
import {
  changes,
  checkpoints,
  diagnosis,
  stamp,
  type Preview,
  type Proposal,
} from "./model";

type Props = {
  task: Task;
  act: TaskBridge["act"];
  close: () => void;
  followUp: (body: string) => void;
};
const lines = (s: string) =>
  s
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean);
export function PlanChanges({ before, after }: { before: Plan; after: Plan }) {
  const diff = changes(before, after);
  const reordered =
    before.checks.filter((c) => after.checks.includes(c)).join("\n") !==
    after.checks.filter((c) => before.checks.includes(c)).join("\n");
  return (
    <div className="rc-changes">
      {before.body !== after.body && (
        <>
          <p>Instructions</p>
          <del>{before.body}</del>
          <ins>{after.body}</ins>
        </>
      )}
      {diff.map(({ key, value, add }) => (
        <div key={key + value}>
          <small>
            {key === "files" ? "Editable path" : "Offline check"} ·{" "}
            {add ? "Added" : "Removed"}
          </small>
          {add ? <ins>{value}</ins> : <del>{value}</del>}
        </div>
      ))}
      {reordered && (
        <>
          <small>Check order changed</small>
          <del>{before.checks.join("\n")}</del>
          <ins>{after.checks.join("\n")}</ins>
        </>
      )}
      {before.checks.some((x) => !after.checks.includes(x)) && (
        <Note>Review removed checks. The next run will skip them.</Note>
      )}
    </div>
  );
}
function Amendment({
  t,
  p,
  busy,
  submit,
  decline,
  setup,
}: {
  t: Task;
  p: Proposal;
  busy: boolean;
  submit: (plan: Plan) => void;
  decline: () => void;
  setup: React.ReactNode;
}) {
  const [body, bodyChange] = useState(p.plan.body),
    [files, filesChange] = useState(p.plan.files.join("\n")),
    [checks, checksChange] = useState(p.plan.checks.join("\n"));
  const next = { body, files: lines(files), checks: lines(checks) };
  const stale = p.version !== t.version || p.tree !== t.revision!.tree;
  const changed =
    body !== t.plan.body ||
    next.checks.join("\n") !== t.plan.checks.join("\n") ||
    changes(t.plan, next).length > 0;
  return (
    <section className="rc-amend">
      <h3>Proposed changes</h3>
      {stale && (
        <Note>Files or instructions changed. Ask for a new proposal.</Note>
      )}
      <PlanChanges before={t.plan} after={next} />
      <details>
        <summary>Review and edit full plan</summary>
        <label>
          Revised instructions
          <textarea
            aria-label="Revised instructions"
            rows={5}
            maxLength={32000}
            value={body}
            onChange={(e) => bodyChange(e.target.value)}
          />
        </label>
        <label>
          Editable paths · one per line
          <textarea
            value={files}
            onChange={(e) => filesChange(e.target.value)}
          />
        </label>
        <label>
          Offline checks · one per line
          <textarea
            value={checks}
            onChange={(e) => checksChange(e.target.value)}
          />
        </label>
      </details>
      {t.project && <ProjectSummary project={t.project} checks={next.checks} />}
      {setup}
      <p>
        Unchanged scope stays approved. This starts one local editing pass and
        runs the revised checks. Any prior acceptance clears.
      </p>
      <div className="rc-row">
        <Button
          disabled={
            busy || stale || !body.trim() || !next.files.length || !changed
          }
          onClick={() => submit(next)}
        >
          <Check />
          Approve changes &amp; continue
        </Button>
        <button disabled={busy} onClick={decline}>
          Decline
        </button>
      </div>
    </section>
  );
}
const tabs = ["Progress", "Ask agent", "Checkpoints"] as const;
type Tab = (typeof tabs)[number];
export function RecoveryPanel({ task: t, act, close, followUp }: Props) {
  const stop = diagnosis(t),
    proposal = t.recovery?.proposal;
  const [tab, visit] = useState<Tab>(
      proposal && !t.changed ? "Ask agent" : "Progress",
    ),
    [busy, wait] = useState(""),
    [error, warn] = useState(""),
    [note, write] = useState(
      t.run?.guidance.slice(t.run.used).join("\n").slice(0, 4000) ?? "",
    ),
    [question, ask] = useState(""),
    [paths, pick] = useState<string[]>([]),
    [preview, show] = useState<Preview>(),
    [comparison, compare] = useState<{
      point: string;
      diff: string;
    }>(),
    [restore, restoreChange] = useState(false),
    [created, setCreated] = useState(false);
  const setup =
    t.recipe && !t.installed && !t.project ? (
      <label className="rc-file">
        <input
          type="checkbox"
          checked={restore}
          onChange={(e) => restoreChange(e.target.checked)}
        />
        Restore offline before editing · {t.recipe.command}
      </label>
    ) : null;
  const end = useRef<HTMLDivElement>(null);
  const ref = stamp(t);
  const agent = agentLabel(assigned(t));
  useEffect(() => {
    if (tab === "Ask agent") end.current?.scrollIntoView({ block: "nearest" });
  }, [tab, t.recovery?.messages.length]);
  async function run(name: string, fn: () => Promise<void>) {
    if (busy) return;
    wait(name);
    warn("");
    try {
      await fn();
    } catch (e) {
      warn(message(e));
    } finally {
      wait("");
    }
  }
  const compareTo = (point: string) =>
    run("Comparing", async () => {
      const result = await act({ ...ref, op: "compare", point });
      compare({ point, diff: result.diff ?? "" });
    });
  function switchTo(point: string) {
    void run("Switching", async () => {
      await act({ ...ref, op: "select", point });
      close();
    });
  }
  const select = t.alternatives?.find((a) => a.branch === comparison?.point);
  const ready = !!t.plan.checks.length;
  return (
    <Modal
      title="Task recovery"
      className="rc-sheet"
      close={busy ? undefined : close}
    >
      <div className="rc-header">
        <strong>{t.issue.title}</strong>
        <small>
          {t.attemptName ?? "Original attempt"} · {t.branch} · {agent}
        </small>
        <nav aria-label="Recovery views">
          {tabs.map((name, i) => (
            <button
              key={name}
              aria-pressed={tab === name}
              aria-description={
                name === "Ask agent" && proposal
                  ? "Plan changes proposed"
                  : undefined
              }
              disabled={!!busy}
              onClick={() => {
                warn("");
                visit(name);
              }}
            >
              {i === 0 ? <Play /> : i === 1 ? <MessageSquare /> : <History />}
              {name}
              {name === "Ask agent" && proposal && (
                <span aria-hidden="true"> •</span>
              )}
            </button>
          ))}
        </nav>
      </div>
      {busy && (
        <div className="rc-busy" role="status">
          <Status busy tone="agent">
            {busy}…
          </Status>
        </div>
      )}
      {error && <Note clear={() => warn("")}>{error}</Note>}
      <div className="rc-scroll" hidden={tab !== "Progress"}>
        {tab === "Progress" && (
          <>
            <h2>{stop?.title ?? "Current work"}</h2>
            <p>
              {stop?.summary ?? (t.revision!.stats || "No file changes yet")}
            </p>
            {(t.error || t.run?.reason || t.summary) && (
              <div className="rc-reason">
                {t.error || t.run?.reason || t.summary}
              </div>
            )}
            {t.changed && (
              <details open>
                <summary>Changes since the last review</summary>
                <pre>{t.revision!.delta ?? t.revision!.patch}</pre>
              </details>
            )}
            {t.run?.attempts.length ? (
              <p>
                Last saved step · {t.run.attempts.at(-1)!.kind} at{" "}
                {new Date(t.run.attempts.at(-1)!.started).toLocaleTimeString()}
              </p>
            ) : null}
            {t.checks.map((c) => (
              <details
                key={c.command}
                className="rc-check"
                open={
                  !t.changed &&
                  c.status === "failed" &&
                  c === t.checks.find((check) => check.status === "failed")
                }
              >
                <summary>
                  <span data-result={t.changed ? "stale" : c.status}>
                    {t.changed
                      ? "Outdated"
                      : c.status === "skipped"
                        ? "Not run"
                        : c.status}
                  </span>
                  <code>{c.command}</code>
                </summary>
                <pre>{c.output || "No output recorded."}</pre>
              </details>
            ))}
            {t.run?.setupOutput && (
              <details>
                <summary>Setup output</summary>
                <pre>{t.run.setupOutput}</pre>
              </details>
            )}
            {proposal ? (
              <Button onClick={() => visit("Ask agent")}>
                Review proposed changes
              </Button>
            ) : (
              <>
                <h3>Continue with current edits</h3>
                <p>
                  Keep this worktree and its review history. {agent} can edit
                  the approved files and run the checks once. This clears local
                  acceptance.
                </p>
                <details>
                  <summary>
                    Approved scope · {t.plan.files.length}{" "}
                    {t.plan.files.length === 1 ? "file" : "files"} ·{" "}
                    {t.plan.checks.length}{" "}
                    {t.plan.checks.length === 1 ? "check" : "checks"}
                  </summary>
                  <Rich text={t.plan.body} />
                  {t.plan.files.map((p) => (
                    <code className="t-path" key={p}>
                      {p}
                    </code>
                  ))}
                  {t.plan.checks.map((c) => (
                    <code className="t-path" key={c}>
                      $ {c}
                    </code>
                  ))}
                  {t.project && (
                    <ProjectSummary
                      project={t.project}
                      checks={t.plan.checks}
                    />
                  )}
                </details>
                {setup}
                <AgentText
                  aria-label="Continuation guidance"
                  value={note}
                  maxLength={4000}
                  placeholder="What should the agent keep or change?"
                  onChange={(e) => write(e.target.value)}
                />
                <div className="rc-row">
                  <Button
                    disabled={!!busy}
                    onClick={() =>
                      run("Continuing", async () => {
                        await act({
                          ...ref,
                          op: "continue",
                          instruction: note,
                          restore,
                        });
                        close();
                      })
                    }
                  >
                    <Play />
                    Continue with current edits
                  </Button>
                  {ready && (
                    <Button
                      kind="secondary"
                      disabled={!!busy}
                      onClick={() =>
                        run("Starting checks", async () => {
                          await act({
                            type: "rerun",
                            id: t.id,
                            tree: ref.tree,
                            reviewSerial: ref.serial,
                          });
                          close();
                        })
                      }
                    >
                      <Terminal />
                      Run checks only
                    </Button>
                  )}
                </div>
              </>
            )}
            <button disabled={!!busy} onClick={() => visit("Checkpoints")}>
              <GitFork />
              Try from checkpoint
            </button>
            {!!t.recovery?.amendments.length && (
              <details>
                <summary>Approved plan changes</summary>
                {t.recovery.amendments.map((m) => (
                  <div key={m.version}>
                    <p>
                      Plan {m.version} → {m.version + 1}
                    </p>
                    <PlanChanges before={m.before} after={m.after} />
                  </div>
                ))}
              </details>
            )}
          </>
        )}
      </div>
      <div className="rc-scroll" hidden={tab !== "Ask agent"}>
        <>
          <h2>Investigate with the agent</h2>
          <p>
            Discuss what happened or ask for a plan change. Asking a question
            leaves your files untouched.
          </p>
          {t.recovery?.messages.map((m, i) => (
            <div key={i} className="rc-turn" data-role={m.role}>
              <small>
                {m.role === "user" ? "You" : "Agent"} · {m.tree.slice(0, 8)}
              </small>
              <Rich text={m.text} />
              {m.role === "agent" && (
                <div className="rc-row">
                  {!proposal && (
                    <button
                      disabled={
                        !!busy ||
                        note.length + m.text.length + (note ? 1 : 0) > 4000
                      }
                      onClick={() => {
                        write([note, m.text].filter(Boolean).join("\n"));
                        visit("Progress");
                      }}
                    >
                      Use as guidance
                    </button>
                  )}
                  <button
                    disabled={!!busy}
                    onClick={() => {
                      close();
                      followUp(m.text);
                    }}
                  >
                    Draft local follow-up
                  </button>
                </div>
              )}
            </div>
          ))}
          <div ref={end} />
          {proposal && (
            <Amendment
              key={proposal.id}
              t={t}
              p={proposal}
              setup={setup}
              busy={!!busy}
              decline={() =>
                void run("Declining", async () => {
                  await act({ ...ref, op: "decline", proposal: proposal.id });
                  show(undefined);
                })
              }
              submit={(plan) =>
                void run("Applying", async () => {
                  await act({
                    ...ref,
                    op: "amend",
                    plan,
                    proposal: proposal.id,
                    instruction: "",
                    restore,
                  });
                  close();
                })
              }
            />
          )}
          <label>
            Question or proposed change
            <AgentText
              disabled={!!busy}
              aria-label="Recovery question"
              maxLength={4000}
              placeholder="What failed? What still needs work?"
              value={question}
              onChange={(e) => ask(e.target.value)}
            />
          </label>
          <details>
            <summary>Include source excerpts · {paths.length} selected</summary>
            <p>Up to the first 120 lines of eight files from this revision.</p>
            {t.plan.files.map((p) => (
              <label className="rc-file" key={p}>
                <input
                  type="checkbox"
                  checked={paths.includes(p)}
                  disabled={!!busy || (!paths.includes(p) && paths.length >= 8)}
                  onChange={(e) => {
                    pick(
                      e.target.checked
                        ? [...paths, p]
                        : paths.filter((x) => x !== p),
                    );
                    show(undefined);
                  }}
                />
                {p}
              </label>
            ))}
          </details>
          {preview ? (
            <>
              <details open>
                <summary>Exact task context for {agent}</summary>
                <pre>{JSON.stringify(JSON.parse(preview.input), null, 2)}</pre>
              </details>
              <p>
                Check for sensitive content before sending your question and
                this context.
              </p>
              <Button
                kind="agent"
                disabled={!question.trim() || !!busy}
                onClick={() =>
                  run("Investigating", async () => {
                    await act({
                      ...ref,
                      op: "ask",
                      paths,
                      receipt: preview.receipt,
                      question,
                    });
                    ask("");
                    show(undefined);
                  })
                }
              >
                <Sparkles />
                Send question
              </Button>
              <button disabled={!!busy} onClick={() => show(undefined)}>
                Cancel
              </button>
            </>
          ) : (
            <>
              <p>
                Preview the plan, recent conversation and redacted failure
                excerpts before sharing.
              </p>
              <Button
                disabled={!!busy || !question.trim()}
                onClick={() =>
                  run("Preparing preview", async () =>
                    show(
                      (await act({ ...ref, op: "preview", paths }))
                        .recoveryPreview,
                    ),
                  )
                }
              >
                Preview context <ArrowRight />
              </Button>
            </>
          )}
        </>
      </div>
      <div className="rc-scroll" hidden={tab !== "Checkpoints"}>
        {tab === "Checkpoints" && (
          <>
            <h2>Try from checkpoint</h2>
            <p>
              Start a separate worktree. Your current attempt stays selected
              until you choose another one. No edits or checks run when you
              switch.
            </p>
            {created && (
              <Note tone="success">
                Worktree ready. Compare the new attempt below.
              </Note>
            )}
            {!!t.alternatives?.length && (
              <>
                <h3>Other attempts</h3>
                {t.alternatives.map((alt) => (
                  <div key={alt.branch} className="rc-point">
                    <div>
                      <strong>{alt.attemptName ?? "Original attempt"}</strong>
                      <small>
                        {alt.branch} · {alt.revision?.stats || "No changes"}
                      </small>
                      <small>
                        {alt.checks.filter((c) => c.status === "passed").length}
                        /{alt.checks.length} checks passed ·{" "}
                        {alt.review?.threads.length ?? 0}{" "}
                        {alt.review?.threads.length === 1
                          ? "thread"
                          : "threads"}
                      </small>
                    </div>
                    <button
                      disabled={!!busy}
                      onClick={() => compareTo(alt.branch)}
                    >
                      Compare attempt
                    </button>
                  </div>
                ))}
              </>
            )}
            <h3>Saved checkpoints</h3>
            {checkpoints(t).map((c) => (
              <div className="rc-point" key={c.tree}>
                <div>
                  <strong>{c.label}</strong>
                  <small>
                    {c.tree.slice(0, 9)}{" "}
                    {c.time && " · " + new Date(c.time).toLocaleString()}
                  </small>
                  {c.summary && <small>{c.summary.slice(0, 140)}</small>}
                  {c.checks && <small>{c.checks}</small>}
                </div>
                <button
                  disabled={!!busy || c.tree === ref.tree}
                  onClick={() => compareTo(c.tree)}
                >
                  {c.tree === ref.tree ? "Current" : "Compare"}
                </button>
              </div>
            ))}
            {comparison && (
              <section className="rc-compare">
                <h3>
                  {select
                    ? "Current → " + (select.attemptName ?? "Original attempt")
                    : "Checkpoint → current"}
                </h3>
                <pre>
                  {comparison.diff || "These revisions have identical files."}
                </pre>
                {select && (
                  <>
                    <PlanChanges before={t.plan} after={select.plan} />
                    {select.checks.map((c) => (
                      <details key={c.command} className="rc-check">
                        <summary>
                          <span
                            data-result={select.changed ? "stale" : c.status}
                          >
                            {select.changed ? "Outdated" : c.status}
                          </span>
                          <code>{c.command}</code>
                        </summary>
                        <pre>{c.output || "No output recorded."}</pre>
                      </details>
                    ))}
                  </>
                )}
                {select ? (
                  <>
                    <p>
                      This selects the other worktree for review. Both attempts
                      stay on disk. Accept the selected changes separately.
                    </p>
                    <Button
                      disabled={!!busy}
                      onClick={() => switchTo(select.branch)}
                    >
                      <Check />
                      Use this attempt
                    </Button>
                  </>
                ) : comparison.diff ? (
                  <Button
                    disabled={!!busy}
                    onClick={() =>
                      run("Creating worktree", async () => {
                        await act({
                          ...ref,
                          op: "fork",
                          point: comparison.point,
                        });
                        setCreated(true);
                        compare(undefined);
                      })
                    }
                  >
                    <GitFork />
                    Create separate worktree
                  </Button>
                ) : null}
              </section>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
