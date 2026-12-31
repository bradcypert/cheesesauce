import { useState } from "react";
import { ArrowLeft, Pause, Play, Send, Square } from "lucide-react";
import { when } from "../schedules/time";
import type { Decision, Operation, RemoteTask, Report } from "./types";

export function Stop({
  run,
  stop,
  busy,
}: {
  run: string;
  stop: (run: string) => void;
  busy: boolean;
}) {
  const [confirm, ask] = useState(false);
  return confirm ? (
    <>
      <p>Stop this run? Local edits will remain.</p>
      <div className="actions">
        <button disabled={busy} onClick={() => ask(false)}>
          Cancel
        </button>
        <button className="stop" disabled={busy} onClick={() => stop(run)}>
          Confirm stop
        </button>
      </div>
    </>
  ) : (
    <button disabled={busy} className="quiet" onClick={() => ask(true)}>
      <Square />
      Stop run
    </button>
  );
}
function Controls({
  report: r,
  row,
  send,
  busy,
}: {
  report: Report;
  row: RemoteTask;
  send: (d: Decision) => void;
  busy: boolean;
}) {
  const [text, write] = useState("");
  const [confirm, ask] = useState<{ op: Operation; ticket: string }>();
  const { key, ticket, actions, missed } = r;
  function act(op: Operation) {
    send({
      key,
      ticket,
      op,
      instruction: op === "steer" ? text.trim() : undefined,
    });
    if (op === "steer") write("");
    ask(undefined);
  }
  const a = row.activity!;
  const current = confirm?.ticket === ticket ? confirm.op : undefined;
  const label = {
    run: "Run once now",
    skip: "Skip",
    resume: "Resume run",
    pause: "Request pause",
    steer: "Send guidance",
  };
  return (
    <>
      {actions.includes("steer") && (
        <div className="steer">
          <label htmlFor="guide">Guide the next agent step</label>
          <textarea
            id="guide"
            rows={3}
            maxLength={500}
            value={text}
            disabled={busy}
            onChange={(e) => write(e.target.value)}
            placeholder="What should the agent keep in mind?"
          />
          <p>
            Sending won’t resume work or add another attempt. Only the approved
            scope applies.
          </p>
          <button disabled={busy || !text.trim()} onClick={() => act("steer")}>
            <Send />
            Send guidance
          </button>
        </div>
      )}
      {actions.includes("pause") && (
        <button disabled={busy} onClick={() => act("pause")}>
          <Pause />
          Request pause
        </button>
      )}
      {actions.includes("resume") && (
        <button
          className="accept"
          disabled={busy}
          onClick={() => act("resume")}
        >
          <Play />
          Resume run
        </button>
      )}
      {missed &&
        (current ? (
          <div className="confirm">
            <h2>
              {current === "run" ? "Queue one run for" : "Skip"}{" "}
              {missed.count === 1
                ? "this start"
                : "all " + missed.count + " missed starts"}
              ?
            </h2>
            {a.start && (
              <p>
                {missed.first && missed.first !== a.start.at
                  ? when({ ...a.start, at: missed.first }) + " through "
                  : ""}
                {when(a.start)}
              </p>
            )}
            <p>
              {a.kind === "Routine"
                ? "The regular schedule stays the same."
                : current === "skip"
                  ? "The task will return to its desktop plan."
                  : "This uses the original approval."}
            </p>
            <div className="actions">
              <button disabled={busy} onClick={() => ask(undefined)}>
                Cancel
              </button>
              <button
                disabled={busy}
                className="accept"
                onClick={() => act(current)}
              >
                Confirm {current === "run" ? "run" : "skip"}
              </button>
            </div>
          </div>
        ) : (
          <div className="actions">
            {actions.map((op) => (
              <button
                key={op}
                disabled={busy}
                className={op === "run" ? "accept" : ""}
                onClick={() => ask({ op, ticket })}
              >
                {label[op]}
              </button>
            ))}
          </div>
        ))}
    </>
  );
}
export function RunReport({
  row,
  report: r,
  back,
  busy,
  send,
  stop,
}: {
  row: RemoteTask;
  report: Report;
  back: () => void;
  busy: boolean;
  send: (d: Decision) => void;
  stop: (run: string) => void;
}) {
  const a = row.activity!,
    g = r.guidance;
  const actionable = r.actions.includes("resume") || !!r.missed;
  return (
    <>
      <button className="back" onClick={back}>
        <ArrowLeft />
        All activity
      </button>
      <div className="project">
        {a.project} · {a.kind}
      </div>
      <h1>{row.title}</h1>
      <div className="run-state" data-group={a.group}>
        {row.status}
      </div>
      <p>{r.agent}</p>
      {a.start && (
        <p>
          {r.missed && r.missed.count > 1 ? "Last missed" : "Start"} ·{" "}
          {when(a.start)}
        </p>
      )}
      {a.next && <p>Next · {when(a.next)}</p>}
      <article className="report">
        {r.reason && <p className="reason">{r.reason}</p>}
        {r.step && (
          <h2>
            {r.actions.includes("resume") ? "Next step" : "Step"} · {r.step}
          </h2>
        )}
        {r.blocker && <p role="alert">{r.blocker}</p>}
        {r.outdated && (
          <p>Files changed. Recheck this revision on the desktop.</p>
        )}
        {r.summary && (
          <>
            <h2>Agent summary</h2>
            <div className="body">{r.summary}</div>
          </>
        )}
        {r.changed && (
          <>
            <h2>Changed files · {r.changed.length}</h2>
            {r.changed.map((name, i) => (
              <code key={i}>{name}</code>
            ))}
          </>
        )}
        {!!r.checks.length && (
          <>
            <h2>Recorded checks</h2>
            {r.checks.map((c, i) => (
              <div key={i} className="check">
                <code>{c.name}</code>
                <span data-result={c.status}>{c.status}</span>
                {c.excerpt && <pre>{c.excerpt}</pre>}
              </div>
            ))}
          </>
        )}
        {g && (
          <p role="status">
            Guidance · {g.used} used · {g.waiting}{" "}
            {g.ended ? "unused" : "queued"}
          </p>
        )}
        <details open={actionable}>
          <summary>Approved scope</summary>
          <p>{r.files.length ? "Editable files" : "Checks only"}</p>
          {r.files.map((file, i) => (
            <code key={i}>{file}</code>
          ))}
          <p>
            Local checks · {r.remaining}{" "}
            {r.remaining === 1 ? "repair" : "repairs"} left
          </p>
          {r.commands.map((c, i) => (
            <code key={i}>{c}</code>
          ))}
        </details>
        <Controls report={r} row={row} busy={busy} send={send} />
        {row.run && (
          <Stop key={row.run} run={row.run} stop={stop} busy={busy} />
        )}
      </article>
      <p>Review diffs and accept changes on the desktop.</p>
    </>
  );
}
