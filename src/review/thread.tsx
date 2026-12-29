import { AgentIdentity } from "../design/Agent";
import { Button } from "../design/Controls";
import { agentLabel } from "../tasks/types";
import { useState } from "react";
import { CirclePlus, Pencil, Trash2 } from "lucide-react";
import type { Thread, Action } from "./types";
import { label } from "./diff";
export function Editor({
  value,
  set,
  cancel,
  submit,
  busy,
  button,
}: {
  value: string;
  set: (s: string) => void;
  cancel: () => void;
  submit: () => void;
  busy: boolean;
  button: string;
}) {
  return (
    <div className="r-editor">
      <textarea
        autoFocus
        aria-label="Review feedback"
        rows={3}
        value={value}
        placeholder="What should change here?"
        onChange={(e) => set(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            cancel();
          }
          if (
            (e.ctrlKey || e.metaKey) &&
            e.key === "Enter" &&
            !busy &&
            value.trim()
          )
            submit();
        }}
      />
      <div className="i-line">
        <small>Local until sent</small>
        <div className="spacer" />
        <button onClick={cancel}>Cancel</button>
        <Button
          disabled={busy || !value.trim()}

          onClick={submit}
        >
          {button}
        </Button>
      </div>
    </div>
  );
}

export function ThreadCard({
  th,
  citation,
  send,
  selected,
  toggle,
  fileIssue,
  busy,
  outdated,
}: {
  th: Thread;
  citation?: React.ReactNode;
  send: (a: Action) => Promise<boolean>;
  selected: boolean;
  toggle: () => void;
  fileIssue: () => void;
  busy: boolean;
  outdated: boolean;
}) {
  const [mode, set] = useState<"editComment" | "reply">(),
    [text, write] = useState("");
  const draft = !th.sent.length && !th.replies.length;
  return (
    <div
      className={"r-thread" + (th.resolved ? " resolved" : "")}
      id={"feedback-" + th.id}
    >
      <div className="i-line">
        <strong>
          {th.author === "you"
            ? "You"
            : th.reviewer
              ? agentLabel(th.reviewer)
              : "AI finding"}
        </strong>
        <small>
          R{th.anchor.revision}
          {outdated ? " · Outdated" : ""}
          {th.resolved ? " · Resolved" : !th.sent.length ? " · Draft" : ""}
        </small>
        <div className="spacer" />
        {!th.resolved && (
          <label>
            <input
              type="checkbox"
              aria-label={"Include " + label(th.anchor)}
              checked={selected}
              onChange={toggle}
            />
            Send
          </label>
        )}
      </div>
      {outdated && (
        <>
          <code>{label(th.anchor)}</code>
          <pre>{th.anchor.quote}</pre>
        </>
      )}
      <p>{th.text}</p>
      {citation}
      {th.replies.map((r, i) => (
        <div className="r-reply" key={i}>
          <strong>
            {r.author === "agent" ? (
              <AgentIdentity>Agent</AgentIdentity>
            ) : (
              "You"
            )}
          </strong>{" "}
          <small>R{r.revision}</small>
          <p>{r.text}</p>
        </div>
      ))}
      {mode ? (
        <Editor
          value={text}
          set={write}
          busy={busy}
          cancel={() => set(undefined)}
          button={mode === "reply" ? "Add reply" : "Save edit"}
          submit={async () => {
            if (await send({ type: mode, thread: th.id, text })) set(undefined);
          }}
        />
      ) : (
        <div className="i-line r-actions">
          <button
            onClick={() => {
              write("");
              set("reply");
            }}
          >
            Reply
          </button>
          <button
            disabled={busy}
            onClick={() =>
              send({ type: "resolve", thread: th.id, resolved: !th.resolved })
            }
          >
            {th.resolved ? "Reopen" : "Resolve"}
          </button>
          <button onClick={fileIssue}>
            <CirclePlus />
            File issue
          </button>
          <div className="spacer" />
          {draft && (
            <>
              <button
                aria-label="Edit feedback"
                onClick={() => {
                  write(th.text);
                  set("editComment");
                }}
              >
                <Pencil />
              </button>
              <button
                disabled={busy}
                aria-label="Discard feedback"
                onClick={() => send({ type: "discard", thread: th.id })}
              >
                <Trash2 />
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
