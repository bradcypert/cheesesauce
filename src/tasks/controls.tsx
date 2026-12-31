import { AgentText, AgentComposer } from "../design/Agent";
import { Button, Note } from "../design/Controls";
import { DependencyPanel } from "../dependencies/view";
import { ProjectSummary } from "../projects/view";
import { useState } from "react";
import {
  CircleCheck,
  CirclePause,
  RotateCcw,
  Sparkles,
  Terminal,
} from "lucide-react";
import { message } from "../issues/components";
import {
  assigned,
  agentLabel,
  canRetryImplementation,
  type RunOptions,
  type Task,
  type Result,
  type TaskAction,
} from "./types";

type Act = (a: TaskAction) => Promise<Result>;
export function Policy({
  task: t,
  value,
  change,
}: {
  task: Task;
  value: RunOptions;
  change: (p: RunOptions) => void;
}) {
  const editsMetadata = t.plan.files.some((p) =>
    /^(?:package(?:-lock)?\.json|npm-shrinkwrap\.json|\.npmrc)$/i.test(p),
  );
  return (
    <div className="g-policy">
      <h3>Run settings</h3>
      {navigator.platform.startsWith("Win") && (
        <p>
          Windows checks run in an AppContainer with network access disabled.
        </p>
      )}

      {t.recipe && !editsMetadata && (
        <>
          <label>
            Dependencies{" "}
            <select
              aria-label="Dependencies"
              value={value.setup ?? ""}
              onChange={(e) =>
                change({
                  ...value,
                  setup: e.target.value === "offline" ? "offline" : undefined,
                })
              }
            >
              <option value="">Skip setup</option>
              <option value="offline">Restore from npm cache</option>
            </select>
          </label>
          {value.setup && (
            <>
              <code className="t-path">{t.recipe.command}</code>
              <p>
                {t.recipe.packages} locked packages · Checks Node and npm
                versions first. Install scripts disabled. Missing packages pause
                the run for approval.
              </p>
            </>
          )}
        </>
      )}
      {t.setupIssue && <p>Automatic setup unavailable. {t.setupIssue}</p>}
      {t.recipe && editsMetadata && (
        <p>Setup stays off because this plan changes dependency metadata.</p>
      )}
      {t.plan.checks.length > 0 ? (
        <>
          <label>
            On failed checks
            <select
              aria-label="Automatic repairs"
              value={value.repairs}
              onChange={(e) =>
                change({
                  ...value,
                  repairs: Number(e.target.value) as RunOptions["repairs"],
                })
              }
            >
              <option value="0">Stop for review</option>
              <option value="1">Allow 1 repair</option>
              <option value="2">Allow 2 repairs</option>
            </select>
          </label>
          {value.repairs > 0 && (
            <p>
              Each repair shares up to 3,000 characters per failed check with
              the agent. Redaction can miss secrets. Only the listed files and
              checks are approved.
            </p>
          )}
        </>
      ) : (
        <p>Automatic repairs require a check.</p>
      )}
    </div>
  );
}

export function RunControls({ task: t, act }: { task: Task; act: Act }) {
  const r = t.run!,
    paused = t.phase === "paused";
  const [note, write] = useState(""),
    [busy, wait] = useState(false),
    [error, warn] = useState("");
  const queued = r.guidance.slice(r.used);
  async function send(type: "steer" | "resume" | "pause" | "finish") {
    wait(true);
    warn("");
    try {
      await act({
        type,
        id: t.id,
        run: r.id,
        instruction: type === "steer" ? note : undefined,
      });
      if (type === "steer") write("");
    } catch (e) {
      warn(message(e));
    } finally {
      wait(false);
    }
  }
  return (
    <div className="g-controls">
      <div className="i-line">
        <strong>
          {paused
            ? "Paused"
            : r.step === "setup"
              ? "Setup"
              : r.step === "repair"
                ? "Repair"
                : "Attempt " + Math.max(1, r.attempts.length)}
        </strong>
        <span>
          {r.remaining} {r.remaining === 1 ? "repair" : "repairs"} left
        </span>
        <div className="spacer" />
        {!paused && (
          <button
            disabled={busy || r.pause}
            onClick={() => send("pause")}
            title="Pause after the current step"
          >
            <CirclePause />
            {r.pause ? "Pausing…" : "Pause"}
          </button>
        )}
      </div>
      {paused && (
        <>
          <p>{r.reason}</p>
          {((r.step === "setup" && t.recipe) ||
            (r.step === "check" &&
              t.project?.targets.some((x) => x.restore))) && (
            <DependencyPanel
              key={r.id}
              paused
              disabled={busy}
              lock={wait}
              request={(approval) =>
                act({ type: "dependencies", id: t.id, run: r.id, approval })
              }
              cancel={(approval) =>
                act({
                  type: "cancelDependencies",
                  id: t.id,
                  run: r.id,
                  approval,
                })
              }
            />
          )}
          <div className="i-line">
            <button disabled={busy} onClick={() => send("resume")}>
              {r.step === "setup" ? "Retry setup" : "Resume"}
            </button>
            <button disabled={busy} onClick={() => send("finish")}>
              End &amp; review
            </button>
          </div>
        </>
      )}
      {error && <Note tone="danger">{error}</Note>}
      {r.attempts[0]?.kind !== "checks" && (
        <>
          {queued.length > 0 && (
            <p className="g-queued">
              Queued for the next agent step · {queued.at(-1)}
            </p>
          )}
          <AgentComposer
            className="t-form"
            label="Steer agent"
            placeholder="Guide the next agent step…"
            sendLabel="Send guidance"
            multiline
            maxLength={4000}
            value={note}
            change={write}
            disabled={busy}
            send={() => void send("steer")}
          />
        </>
      )}
    </div>
  );
}
export function History({ task: t }: { task: Task }) {
  if (!t.run) return null;
  return (
    <div className="g-history">
      {[t.run, ...(t.pastRuns ?? []).slice().reverse()].map((r, i) => (
        <div key={r.id}>
          <h3>
            {i ? "Earlier run" : "Run history"} ·{" "}
            {new Date(r.started).toLocaleTimeString()} ·{" "}
            {agentLabel(assigned(t))}
          </h3>
          {!t.project && r.options.setup && (
            <details open={!r.ready}>
              <summary>npm setup · {r.ready ? "ready" : "pending"}</summary>
              <pre>{r.setupOutput}</pre>
            </details>
          )}
          {r.attempts.map((a, index) => {
            const active =
              i === 0 &&
              t.phase !== "review" &&
              index === r.attempts.length - 1;
            return (
              <details key={index}>
                <summary>
                  {index + 1} ·{" "}
                  {
                    {
                      checks: "Rerun",
                      implementation: "Implementation",
                      repair: "Repair",
                      revision: "Review changes",
                    }[a.kind]
                  }{" "}
                  ·{" "}
                  {a.checks.some((c) => c.status === "running")
                    ? "Testing"
                    : a.checks.every((c) => c.status === "skipped")
                      ? a.checks.length
                        ? active
                          ? "Checks pending"
                          : "Checks skipped"
                        : "No checks"
                      : a.checks.filter((c) => c.status === "passed").length +
                        "/" +
                        a.checks.length +
                        " passed"}
                </summary>
                <code>{a.tree.slice(0, 12)}</code>
                {a.guidance.map((g, j) => (
                  <p key={j}>Guidance · {g}</p>
                ))}
                <p>{a.summary}</p>
                {a.checks.map((c) => (
                  <details key={c.command}>
                    <summary>
                      {active && c.status === "skipped" ? "pending" : c.status}{" "}
                      · {c.command}
                    </summary>
                    <pre>{c.output || "No output"}</pre>
                  </details>
                ))}
                {a.delta && (
                  <details>
                    <summary>Changes in this attempt</summary>
                    <pre>{a.delta}</pre>
                  </details>
                )}
              </details>
            );
          })}
          {(!i && t.phase !== "review" ? [] : r.guidance.slice(r.used)).map(
            (g, j) => (
              <p key={j}>Unused guidance · {g}</p>
            ),
          )}
          {r.reason && (i > 0 || t.phase === "review") && <p>{r.reason}</p>}
        </div>
      ))}
    </div>
  );
}

export function CheckActions({
  task: t,
  act,
  retryNow,
}: {
  task: Task;
  act: Act;
  retryNow?: () => void;
}) {
  const unused =
    t.run?.guidance.slice(t.run.used).join("\n").slice(0, 4000) ?? "";
  const [choice, choose] = useState<"fix" | "rerun" | undefined>(
      retryNow ? "fix" : undefined,
    ),
    [note, write] = useState(unused),
    [busy, wait] = useState(false),
    [error, warn] = useState("");
  const retry = canRetryImplementation(t);
  if (!t.checks.length && !unused && !retry) return null;
  async function confirm() {
    if (!choice) return;
    wait(true);
    warn("");
    try {
      await act({
        type: choice,
        id: t.id,
        tree: t.revision!.tree,
        reviewSerial: t.review!.serial,
        instruction: choice === "fix" ? note : undefined,
      });
    } catch (e) {
      warn(message(e));
    } finally {
      wait(false);
    }
  }
  return (
    <div className="g-policy">
      {!choice ? (
        <div className="i-line">
          {t.checks.length > 0 && (
            <button onClick={() => choose("rerun")}>
              <RotateCcw />
              Rerun checks
            </button>
          )}
          {(retry || unused || t.checks.some((c) => c.status === "failed")) &&
            !t.changed &&
            t.plan.files.length > 0 && (
              <button onClick={() => choose("fix")}>
                <Sparkles />
                {retry
                  ? "Retry implementation"
                  : unused
                    ? "Apply queued guidance"
                    : "Ask for a fix"}
              </button>
            )}
        </div>
      ) : (
        <>
          <h3>
            {choice === "fix"
              ? retry
                ? "Retry the approved plan"
                : "One repair pass"
              : "Rerun on this revision"}
          </h3>
          {choice === "fix" && (
            <>
              <p>
                Share the plan, relevant files and up to 3,000 characters per
                failed check with {agentLabel(assigned(t))}. Review logs for
                sensitive data. The agent may edit these files.
              </p>
              {t.plan.files.map((f) => (
                <code className="t-path" key={f}>
                  {f}
                </code>
              ))}
              <AgentText
                aria-label={retry ? "Retry guidance" : "Repair guidance"}
                maxLength={4000}
                placeholder="Optional guidance for this pass"
                value={note}
                onChange={(e) => write(e.target.value)}
              />
            </>
          )}
          <p>
            {t.checks.length
              ? "Run these commands offline in the worktree."
              : "No tests will run."}{" "}
            This clears local acceptance.
          </p>
          {t.project && (
            <ProjectSummary project={t.project} checks={t.plan.checks} />
          )}
          {t.plan.checks.map((c) => (
            <code key={c} className="t-path">
              <Terminal />
              {c}
            </code>
          ))}
          {error && <Note tone="danger">{error}</Note>}
          <div className="i-line">
            <button
              disabled={busy}
              onClick={() => (retryNow ? retryNow() : choose(undefined))}
            >
              Cancel
            </button>
            <Button disabled={busy} onClick={confirm}>
              <CircleCheck />
              {choice === "fix"
                ? retry
                  ? "Confirm retry"
                  : "Repair & rerun"
                : "Run checks"}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
