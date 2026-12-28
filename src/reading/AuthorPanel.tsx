import { AgentText } from "../design/Agent";
import { Button, Modal, Note } from "../design/Controls";
import { useEffect, useState } from "react";
import {
  ChevronDown,
  MessageSquare,
  ArrowUpRight,
  CheckCircle2,
  CircleAlert,
} from "lucide-react";
import type { Audience } from "../workspace/model";
import type { Memory } from "../workspace/memory";
import { message } from "../issues/components";
import { threadLine, threadState, replyEvidence, replyKey } from "./author";
import type {
  AuthorFocus,
  AuthorRequest,
  ReviewThread,
  Launch,
  ReplyPreview,
} from "./types";
type Props = {
  owner: Audience;
  launch: Launch;
  book: Memory;
  agent?: { name: string; model: string };
  reload: () => void;
  panel: AuthorFocus;
  open: (panel: AuthorFocus) => void;
};
function jump(p: { file: number; row: number }) {
  const file = document.getElementById(
    "file-" + p.file,
  ) as HTMLDetailsElement | null;
  if (file) file.open = true;
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const row = document.getElementById("line-" + p.file + "-" + p.row);
      row?.scrollIntoView({ block: "center" });
      row?.animate(
        [
          { boxShadow: "inset 5px 0 #ffcf67", background: "#554435" },
          { boxShadow: "inset 0 0 transparent" },
        ],
        { duration: 2200 },
      );
    }),
  );
}
export function AuthorPanel({
  owner,
  launch,
  book,
  agent,
  reload,
  panel,
  open,
}: Props) {
  const { pull, source } = launch,
    details = pull.authorDetails;
  const [busy, wait] = useState(""),
    [error, warn] = useState(""),
    [logs, showLog] = useState<Record<string, string>>({});
  const [pending, hold] = useState(launch.pendingReply);
  const [selected, pick] = useState(
    () => pending?.thread ?? book.getItem("author-thread") ?? "",
  );
  const [modal, set] = useState<"agent" | "preview" | "suggestion">(),
    [preview, confirm] = useState<ReplyPreview>(),
    [suggestion, suggest] = useState(""),
    [guidance, guide] = useState(""),
    [line, include] = useState(false);
  const threads = details?.threads ?? [];
  const current = threads.find((t) => t.id === selected) ?? threads[0];
  const [draft, write] = useState(() =>
    current ? (book.getItem(replyKey(current.id)) ?? "") : "",
  );
  const location = current && threadLine(pull, current);
  const draftRef = current ? "reply-ref:" + current.id : "";
  const context = current
    ? JSON.stringify([
        pull.head,
        pull.base,
        current.comments.map((c) => [c.id, c.updated]),
      ])
    : "";
  const olderDraft =
    !!draft && !!book.getItem(draftRef) && book.getItem(draftRef) !== context;
  const evidence =
    current && modal === "agent"
      ? replyEvidence(pull, current, guidance, line)
      : undefined;
  useEffect(() => {
    if (panel === "Threads" && current) {
      book.setItem("author-thread", current.id);
      if (location) jump(location);
    }
  }, [panel, current?.id]);
  function choose(t: ReviewThread) {
    pick(t.id);
    book.setItem("author-thread", t.id);
    write(book.getItem(replyKey(t.id)) ?? "");
    guide("");
    include(false);
    warn("");
  }
  function edit(value: string) {
    if (!current) return;
    book.removeItem("reply-sent");
    write(value);
    book.setItem(replyKey(current.id), value || null);
    book.setItem(draftRef, value ? context : null);
  }
  async function act(req: AuthorRequest) {
    if (busy) return;
    wait(req.type);
    warn("");
    try {
      const r = await window.desktop.reading(owner, req);
      if (r.replyPreview) {
        confirm(r.replyPreview);
        set("preview");
      }
      if (r.suggestion) {
        suggest(r.suggestion);
        set("suggestion");
      }
      if (req.type === "failedLog" && r.text)
        showLog({ ...logs, [req.job]: r.text });
      if (r.pendingReply) {
        set(undefined);
        hold(r.pendingReply);
        if (req.type === "sendReply") {
          reload();
          return;
        }
        warn(
          req.type === "recoverReply"
            ? "No unique match yet. Check GitHub again later. Nothing was resent."
            : "GitHub didn’t confirm this reply. Your draft is safe.",
        );
      }
      if (r.replied) {
        const sent = pending?.thread ?? current?.id;
        book.setItem("author-thread", sent ?? "");
        book.setItem("reply-sent", sent ?? "");
        reload();
      }
    } catch (e) {
      warn(message(e));
      set(undefined);
    } finally {
      wait("");
    }
  }
  if (!details)
    return (
      <Note>
        GitHub could not verify author details. Refresh this PR or open it on
        GitHub.
      </Note>
    );
  const a = details.summary;
  const issues = [...a.blockers, a.review, a.draft ? "Draft PR" : ""].filter(
    Boolean,
  );
  const header = (
    <>
      {!modal && error && (
        <Note tone="danger" clear={() => warn("")}>
          {error}
        </Note>
      )}
      {pending && (
        <div className="a-unconfirmed">
          <strong>Reply unconfirmed</strong>
          <p>
            @{pending.login} · {pending.head.slice(0, 8)}. Check GitHub for a
            matching reply before posting again.
          </p>
          <button
            disabled={!!busy}
            onClick={() => act({ type: "recoverReply", source })}
          >
            Check submission
          </button>
        </div>
      )}
    </>
  );
  if (panel === "Overview")
    return (
      <div className="a-author">
        {header}
        <h4>Merge status</h4>
        {issues.map((s) => (
          <p key={s}>{s}</p>
        ))}
        {!issues.length && <p>No confirmed merge blockers reported.</p>}
        {a.warnings.map((w) => (
          <p key={w} className="a-warning">
            {w}
          </p>
        ))}
        <button className="a-index" onClick={() => open("Checks")}>
          Checks · {a.failed.length} failed · {a.running} running{" "}
          <ArrowUpRight />
        </button>
        <button className="a-index" onClick={() => open("Threads")}>
          Threads · {a.unanswered} unanswered <ArrowUpRight />
        </button>
        <h4>From the PR description</h4>
        <p>{pull.body || "No description."}</p>
      </div>
    );
  if (panel === "Checks")
    return (
      <div className="a-author">
        {header}
        <small>Current commit · {pull.head.slice(0, 10)}</small>
        {a.warnings.map((w) => (
          <p key={w} className="a-warning">
            {w}
          </p>
        ))}
        {details.checks.map((c, i) => (
          <div className="g-topic" key={i}>
            <strong className={c.failed ? "a-fail" : ""}>
              {c.failed ? (
                <CircleAlert />
              ) : c.status === "SUCCESS" ? (
                <CheckCircle2 />
              ) : null}
              {c.name}
            </strong>
            <small>
              {c.status.toLowerCase().replaceAll("_", " ")} ·{" "}
              {c.required === true
                ? "Required"
                : c.required === false
                  ? "Optional"
                  : "Requirement unknown"}
            </small>
            {c.failed && c.details && <p>{c.details}</p>}
            {c.failed &&
              c.job &&
              (logs[c.job] ? (
                <pre>{logs[c.job]}</pre>
              ) : (
                <button
                  disabled={!!busy}
                  onClick={() =>
                    act({ type: "failedLog", job: c.job!, source })
                  }
                >
                  Show failed step log
                </button>
              ))}
          </div>
        ))}
      </div>
    );
  return (
    <div className="a-author">
      {header}
      {a.warnings
        .filter((w) => w.includes("thread"))
        .map((w) => (
          <Note key={w}>{w}</Note>
        ))}
      {!threads.length && <p>No review threads available.</p>}
      {current && (
        <>
          <label className="a-select">
            <select
              disabled={!!busy}
              aria-label="Review thread"
              value={current.id}
              onChange={(e) =>
                choose(threads.find((t) => t.id === e.target.value)!)
              }
            >
              {threads.map((t, i) => (
                <option key={t.id} value={t.id}>
                  {i + 1}. {threadState(t)} · {t.path}
                  {t.line ? ":" + t.line : ""}
                  {book.getItem(replyKey(t.id)) ? " · Draft" : ""}
                </option>
              ))}
            </select>
            <ChevronDown />
          </label>
          <div className="a-target">
            <span>
              {threadState(current)}
              {current.outdated ? " · Outdated" : ""}
            </span>
            {location ? (
              <button title="Show line in diff" onClick={() => jump(location)}>
                {current.path}:{current.line}
                <ArrowUpRight />
              </button>
            ) : (
              <small>{current.path}</small>
            )}
          </div>
          {current.incomplete && (
            <Note>
              Only recent comments are available. Open GitHub to reply.
            </Note>
          )}
          {current.comments.map((c) => (
            <div key={c.id} className="g-topic">
              <strong>{c.mine ? "You" : "@" + c.author}</strong>
              <p>{c.body}</p>
            </div>
          ))}
          {book.getItem("reply-sent") === current.id &&
            current.comments.at(-1)?.mine && (
              <p className="a-success">Reply posted to GitHub.</p>
            )}
          {olderDraft && (
            <Note>
              This draft predates changes to the PR or conversation. Check the
              latest feedback before posting.
            </Note>
          )}
          {(current.resolved || current.incomplete) && draft && (
            <>
              <small>Saved reply · Only on this desktop</small>
              <p>{draft}</p>
            </>
          )}
          {!current.resolved && !current.incomplete && (
            <>
              {launch.fixComparison?.threads.includes(current.id) && !draft && (
                <button
                  disabled={!!busy || !!pending}
                  onClick={() =>
                    edit("Fixed in " + pull.head.slice(0, 12) + ". ")
                  }
                >
                  Draft “Fixed in {pull.head.slice(0, 8)}”
                </button>
              )}
              <textarea
                aria-label="Reply to thread"
                rows={4}
                maxLength={16000}
                disabled={!!busy || !!pending}
                placeholder="Reply to this thread…"
                value={draft}
                onChange={(e) => edit(e.target.value)}
              />
              <small>
                {draft
                  ? "Draft saved on this desktop"
                  : "Only you can see your draft"}
              </small>
              <div className="i-line">
                {agent && (
                  <button
                    disabled={!!busy || !!pending}
                    onClick={() => set("agent")}
                  >
                    Draft with agent
                  </button>
                )}
                <Button
                  disabled={!!busy || !!pending || !draft.trim()}
                  onClick={() =>
                    act({
                      type: "previewReply",
                      source,
                      thread: current.id,
                      body: draft,
                    })
                  }
                >
                  Preview reply
                </Button>
              </div>
            </>
          )}
          {busy && !modal && <small role="status">Checking GitHub…</small>}
          {modal && (
            <Modal
              title={
                modal === "preview"
                  ? "Confirm GitHub reply"
                  : modal === "suggestion"
                    ? "Suggested reply"
                    : "Draft a reply"
              }
              close={busy ? undefined : () => set(undefined)}
            >
              <div className="i-scroll g-work a-confirm">
                <strong>
                  {pull.key.repository} #{pull.key.number} ·{" "}
                  {pull.head.slice(0, 12)}
                </strong>
                <small>
                  {current.path}
                  {current.line ? ":" + current.line : ""} ·{" "}
                  {current.side === "old" ? "Before" : "After"} ·{" "}
                  {current.outdated ? "Outdated thread" : "Review thread"}
                </small>
                {modal === "agent" && agent ? (
                  <>
                    <p>
                      Share this thread with {agent.name} · {agent.model}. Only
                      the evidence shown below will be included.
                    </p>
                    {location && (
                      <label>
                        <input
                          type="checkbox"
                          checked={line}
                          disabled={!!busy}
                          onChange={(e) => include(e.target.checked)}
                        />{" "}
                        Include this line of code
                      </label>
                    )}
                    <AgentText
                      aria-label="Reply guidance"
                      maxLength={2000}
                      rows={2}
                      value={guidance}
                      onChange={(e) => guide(e.target.value)}
                      placeholder="Optional guidance for the agent"
                      disabled={!!busy}
                    />
                    <div className="a-evidence">
                      {evidence?.source !== undefined && (
                        <pre>{evidence.source}</pre>
                      )}
                      {evidence?.comments.map((c, i) => (
                        <div className="g-topic" key={i}>
                          <strong>
                            @{c.author}
                            {c.mine ? " · You" : ""}
                          </strong>
                          <p>{c.text}</p>
                        </div>
                      ))}
                    </div>
                    {busy ? (
                      <button
                        onClick={() =>
                          void window.desktop
                            .reading(owner, { type: "stopReply", source })
                            .catch(() => {})
                        }
                      >
                        Stop drafting
                      </button>
                    ) : (
                      <Button
                        kind="agent"

                        onClick={() =>
                          act({
                            type: "suggestReply",
                            source,
                            thread: current.id,
                            model: agent.model,
                            guidance,
                            includeLine: line,
                          })
                        }
                      >
                        Send to agent
                      </Button>
                    )}
                  </>
                ) : modal === "suggestion" ? (
                  <>
                    <p>{suggestion}</p>
                    <small>
                      This is a private suggestion. Check the facts before
                      posting.
                    </small>
                    <Button
                      onClick={() => {
                        edit(suggestion);
                        set(undefined);
                      }}
                    >
                      {draft ? "Replace draft" : "Use draft"}
                    </Button>
                  </>
                ) : (
                  preview && (
                    <>
                      <p>In reply to @{current.comments.at(-1)!.author}</p>
                      <blockquote>{current.comments.at(-1)!.body}</blockquote>
                      <strong>Posting as @{preview.login}</strong>
                      <p>{preview.body}</p>
                      <small>
                        Anyone with access to this PR can see your reply. The
                        thread stays open.
                      </small>
                      <div className="i-line">
                        <button
                          disabled={!!busy}
                          onClick={() => set(undefined)}
                        >
                          Edit reply
                        </button>
                        <Button
                          disabled={!!busy}

                          onClick={() =>
                            act({
                              type: "sendReply",
                              source,
                              token: preview.token,
                            })
                          }
                        >
                          <MessageSquare />
                          {busy ? "Posting…" : "Post reply"}
                        </Button>
                      </div>
                    </>
                  )
                )}
              </div>
            </Modal>
          )}
        </>
      )}
    </div>
  );
}
