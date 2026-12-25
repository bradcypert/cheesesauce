import { useState } from "react";
import {
  Check,
  MessageSquare,
  GitPullRequestArrow,
  LockKeyhole,
} from "lucide-react";
import { Modal, Note, message } from "../issues/components";
import { label } from "../review/diff";
import type { Audience } from "../workspace/model";
import type { Memory } from "../workspace/memory";
import {
  verdicts,
  outcomes,
  type Verdict,
  type ReviewDraft,
  type Launch,
  type SubmissionPreview,
  type PublishRequest,
} from "./types";

const choices = [
  {
    id: "comment",
    Icon: MessageSquare,
    detail: "Leave feedback without a decision.",
  },
  { id: "approve", Icon: Check, detail: "Accept the changes at this commit." },
  {
    id: "changes",
    Icon: GitPullRequestArrow,
    detail: "Ask the author to revise this PR.",
  },
] as const;

export function SubmitReview({
  owner,
  launch,
  notes,
  editing,
  book,
  reload,
  close,
}: {
  owner: Audience;
  launch: Launch;
  notes: ReviewDraft[];
  editing?: ReviewDraft;
  book: Memory;
  reload: () => void;
  close: () => void;
}) {
  const { source, pull } = launch;
  const version = [pull.base, pull.mergeBase, pull.head].join("/");
  const key = "summary:" + version;
  const [summary, write] = useState(() => book.getItem(key) ?? "");
  const previous = Object.keys(launch.memory).filter(
    (name) =>
      name.startsWith("summary:") && name !== key && launch.memory[name].trim(),
  );
  const [verdict, choose] = useState<Verdict>("comment");
  const [selected, pick] = useState<string[]>([]);
  const [preview, set] = useState<SubmissionPreview>();
  const [busy, wait] = useState(false),
    [error, warn] = useState("");
  const [result, show] = useState(
    launch.publication?.pending ? launch.publication : undefined,
  );
  const eligible = notes.filter(
    (n) =>
      n.version === version &&
      !n.private &&
      n.id !== editing?.id &&
      !pull.files[n.point.file]?.note,
  );
  function cancel() {
    if (preview)
      void window.desktop
        .reading(owner, { source, type: "cancelReview" })
        .catch(() => {});
    set(undefined);
    warn("");
  }
  async function act(req: PublishRequest) {
    if (busy) return;
    wait(true);
    warn("");
    try {
      const reply = await window.desktop.reading(owner, req);
      set(reply.submission);
      if (reply.publication) {
        if (req.type === "markReviewed") reload();
        else {
          show(reply.publication);
          if (req.type === "recoverReview" && reply.publication.pending)
            warn(
              "No exact match found yet. Check GitHub again later. Nothing was resent.",
            );
        }
      }
    } catch (e) {
      warn(message(e));
      set(undefined);
    } finally {
      wait(false);
    }
  }
  const done = result?.receipt && !result.pending;
  function exit() {
    cancel();
    if (result) reload();
    else close();
  }
  return (
    <Modal
      title={
        result?.pending
          ? "Check submission"
          : done
            ? "Review submitted"
            : preview
              ? "Confirm GitHub review"
              : "Finish review"
      }
      close={busy ? undefined : exit}
    >
      <div
        key={result ? "result" : preview ? "confirm" : "edit"}
        className="i-scroll g-work g-submit"
      >
        <div className="g-destination">
          <strong>
            {pull.key.repository} #{pull.key.number}
          </strong>
          <small>
            {preview ? "@" + preview.login + " · " : ""}
            {(
              result?.pending?.head ??
              result?.receipt?.head ??
              pull.head
            ).slice(0, 12)}
          </small>
        </div>
        {error && <Note>{error}</Note>}
        {result?.pending ? (
          <>
            <h3>GitHub hasn’t confirmed this review.</h3>
            <p>
              @{result.pending.login} · {verdicts[result.pending.verdict]}
            </p>
            <p>
              Your drafts are saved. Check for a matching review before
              continuing. Cheesesauce will never resend it automatically.
            </p>
            <button
              disabled={busy}
              onClick={() =>
                act({ source, type: "visitReview", receipt: false })
              }
            >
              Open pull request
            </button>
          </>
        ) : done && result?.receipt ? (
          <>
            <h3>
              {outcomes[result.receipt.verdict]} · @{result.receipt.login}
            </h3>
            <p>
              Submitted on {result.receipt.head.slice(0, 12)}.{" "}
              {result.changed || result.receipt.head !== pull.head
                ? "Refresh before reviewing any newer changes."
                : ""}
            </p>
            <button
              disabled={busy}
              onClick={() =>
                act({ source, type: "visitReview", receipt: true })
              }
            >
              View review on GitHub
            </button>
          </>
        ) : preview ? (
          <>
            <h3>{verdicts[preview.verdict]}</h3>
            {pull.warnings.length > 0 && <Note>{pull.warnings.join(" ")}</Note>}
            <small>Commit</small>
            <pre>{preview.head}</pre>
            <p>{preview.summary || "No summary"}</p>
            <strong>
              {preview.comments.length} inline{" "}
              {preview.comments.length === 1 ? "comment" : "comments"}
            </strong>
            {preview.comments.map((c) => (
              <article key={c.id}>
                <small>{label(c.point)}</small>
                <pre>{c.point.quote}</pre>
                <p>{c.text}</p>
              </article>
            ))}
            <p>Only the feedback shown here will be published to GitHub.</p>
          </>
        ) : (
          <>
            <div
              className="g-verdict"
              role="radiogroup"
              aria-label="Review decision"
            >
              {choices.map(({ id, Icon, detail }) => (
                <label key={id}>
                  <input
                    type="radio"
                    name="verdict"
                    checked={verdict === id}
                    onChange={() => choose(id)}
                  />
                  <Icon />
                  <span>
                    <strong>{verdicts[id]}</strong>
                    <small>{detail}</small>
                  </span>
                </label>
              ))}
            </div>
            <label htmlFor="review-summary">
              Summary{verdict === "changes" ? " (required)" : ""}
            </label>
            <textarea
              id="review-summary"
              rows={4}
              value={summary}
              maxLength={16000}
              placeholder="What should the author know?"
              onChange={(e) => {
                write(e.target.value);
                book.setItem(key, e.target.value);
              }}
            />
            {previous.length > 0 && (
              <details>
                <summary>Earlier summaries · {previous.length}</summary>
                {previous.map((name) => (
                  <section key={name}>
                    <small>{name.split("/").at(-1)?.slice(0, 12)}</small>
                    <p>{launch.memory[name]}</p>
                    <button
                      disabled={busy || !!summary.trim()}
                      onClick={() => {
                        write(launch.memory[name]);
                        book.setItem(key, launch.memory[name]);
                      }}
                    >
                      Use as draft
                    </button>
                  </section>
                ))}
              </details>
            )}
            <strong>
              Include comments · {selected.length} of {eligible.length}
            </strong>
            {eligible.map((n) => (
              <label key={n.id} className="g-choose">
                <input
                  type="checkbox"
                  checked={selected.includes(n.id)}
                  onChange={(e) =>
                    pick(
                      e.target.checked
                        ? [...selected, n.id]
                        : selected.filter((id) => id !== n.id),
                    )
                  }
                />
                <span>
                  <small>{label(n.point)}</small>
                  {n.text}
                </span>
              </label>
            ))}
            {editing && (
              <p>Save your open draft first if you want to include it.</p>
            )}
            <p className="g-private">
              <LockKeyhole /> Private notes, earlier drafts and agent findings
              stay here.
            </p>
            <button
              disabled={busy}
              title="Save the current comparison as a local checkpoint without publishing"
              onClick={() => act({ type: "markReviewed", source })}
            >
              Mark reviewed locally
            </button>
          </>
        )}
      </div>
      <div className="g-submit-foot i-line">
        {busy ? (
          <span role="status">Checking GitHub…</span>
        ) : result?.pending ? (
          <button
            className="i-primary"
            onClick={() => act({ source, type: "recoverReview" })}
          >
            Check submission
          </button>
        ) : done ? (
          <button className="i-primary" onClick={exit}>
            Return to review
          </button>
        ) : preview ? (
          <>
            <button onClick={cancel}>Edit review</button>
            <button
              className="i-primary"
              onClick={() =>
                act({ source, type: "submitReview", token: preview.token })
              }
            >
              Submit to GitHub
            </button>
          </>
        ) : (
          <>
            <small>Saved on this desktop</small>
            <div className="spacer" />
            <button
              className="i-primary"
              disabled={
                !summary.trim() &&
                (verdict === "changes" ||
                  (verdict === "comment" && !selected.length))
              }
              onClick={() =>
                act({
                  source,
                  type: "previewReview",
                  ids: selected,
                  verdict,
                  summary,
                })
              }
            >
              Preview review
            </button>
          </>
        )}
      </div>
    </Modal>
  );
}
