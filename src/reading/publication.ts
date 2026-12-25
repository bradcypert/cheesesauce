import { createHash, randomUUID } from "node:crypto";
import { Rejected } from "../issues/tracker";
import { anchor } from "../review/diff";
import { permitted } from "../tasks/git";
import type { journal } from "../workspace/journal";
import type { Audience } from "../workspace/model";
import type { ReviewHost } from "./host";
import type {
  PullData,
  PullKey,
  PublicationState,
  SubmissionPreview,
  ReviewDraft,
  Outgoing,
  Receipt,
  PublishRequest,
  Response,
} from "./types";

type Book = ReturnType<typeof journal>;
type Attempt = {
  review: Outgoing;
  login: string;
  existing: number[];
  store: Audience;
  version: string;
};
type State = {
  pending?: Attempt;
  receipt?: Receipt;
  baseline?: PublicationState["baseline"];
  sent?: string[];
};
export const revision = (d: PullData) =>
  [d.base, d.mergeBase, d.head].join("/");
const fingerprint = (r: Outgoing) =>
  createHash("sha256")
    .update(
      JSON.stringify([
        r.head,
        r.verdict,
        r.summary,
        r.comments
          .map((c) => [
            c.point.path,
            c.point.side,
            c.point.line,
            c.point.last,
            c.text,
          ])
          .sort(),
      ]),
    )
    .digest("hex");
// A retry must remain blocked across windows, restarts and agent switches.
// Never expose this journal through the renderer's ordinary review memory.
function target(k: PullKey) {
  return {
    provider: "review-publication",
    account: JSON.stringify([k.host, k.account, k.repositoryId, k.number]),
  };
}
export function publicationState(book: Book, k: PullKey): State {
  return JSON.parse(book.read(target(k)).state ?? "{}");
}
function drafts(book: Book, store: Audience): ReviewDraft[] {
  const value = JSON.parse(book.read(store).notes ?? "[]");
  if (!Array.isArray(value)) throw Error("Could not verify saved comments.");
  return value;
}
function outgoing(
  data: PullData,
  book: Book,
  store: Audience,
  verdict: Outgoing["verdict"],
  summary: string,
  ids: string[],
): Outgoing {
  if (
    !["approve", "changes", "comment"].includes(verdict) ||
    typeof summary !== "string" ||
    !Array.isArray(ids) ||
    new Set(ids).size !== ids.length ||
    ids.length > 50
  )
    throw Error("Choose a verdict and up to 50 distinct comments.");
  summary = summary.replaceAll("\r\n", "\n").trim();
  if (
    summary.length > 16000 ||
    (!summary &&
      (verdict === "changes" || (verdict === "comment" && !ids.length)))
  )
    throw Error(
      "Include a summary for change requests, or a summary or inline comment for a comment review.",
    );
  const notes = drafts(book, store);
  const comments = ids.map((id) => {
    const d = notes.find((n) => n.id === id);
    if (
      !d ||
      typeof id !== "string" ||
      d.private !== false ||
      d.version !== revision(data) ||
      !d.text.trim() ||
      d.text.length > 16000 ||
      d.point.delta
    )
      throw Error("Only saved comments on this comparison can be sent.");
    const point = anchor(data.files, d.point, 1);
    if (
      !permitted(point.path) ||
      !permitted(point.oldPath) ||
      data.files[point.file].note ||
      JSON.stringify(point) !== JSON.stringify(d.point)
    )
      throw Error(
        "A line changed or its patch is incomplete. Check the draft again.",
      );
    return { id, text: d.text.replaceAll("\r\n", "\n"), point };
  });
  const review = { head: data.head, verdict, summary, comments };
  if (Buffer.byteLength(JSON.stringify(review)) > 250000)
    throw Error("Select fewer comments for this review.");
  return review;
}
export class Publication {
  private preview?: SubmissionPreview;
  private closed = false;
  constructor(
    private book: Book,
    private store: Audience,
    private host: ReviewHost,
    private data: PullData,
    private authorized: () => boolean,
  ) {}
  close() {
    this.closed = true;
    this.preview = undefined;
  }
  private read() {
    return publicationState(this.book, this.data.key);
  }
  private save(state: State) {
    const raw = JSON.stringify(state);
    if (raw.length > 1000000) throw Error("Review record too large.");
    this.book.save(target(this.data.key), "state", raw);
  }
  private live() {
    if (this.closed || !this.authorized())
      throw Error("Review closed or account changed.");
  }
  status(): PublicationState {
    const { pending, receipt, baseline } = this.read();
    return {
      receipt,
      baseline,
      pending: pending
        ? {
            head: pending.review.head,
            login: pending.login,
            verdict: pending.review.verdict,
          }
        : undefined,
    };
  }
  private confirmed(attempt: Attempt, receipt: Receipt) {
    const state = this.read();
    if (
      !state.pending ||
      fingerprint(state.pending.review) !== fingerprint(attempt.review)
    )
      return;
    const [base] = attempt.version.split("/");
    const sent = [...(state.sent ?? []), fingerprint(attempt.review)].slice(
      -100,
    );
    // Remove only the exact submitted versions. A newer edit must survive recovery.
    if (attempt.review.comments.length) {
      const keep = drafts(this.book, attempt.store).filter(
        (d) =>
          !attempt.review.comments.some(
            (c) =>
              c.id === d.id &&
              d.private === false &&
              d.version === attempt.version &&
              d.text.replaceAll("\r\n", "\n") === c.text &&
              JSON.stringify(c.point) === JSON.stringify(d.point),
          ),
      );
      this.book.save(attempt.store, "notes", JSON.stringify(keep));
    }
    const key = "summary:" + attempt.version;
    if (this.book.read(attempt.store)[key]?.trim() === attempt.review.summary)
      this.book.save(attempt.store, key, null);
    this.save({
      receipt: {
        ...receipt,
        feedback: {
          summary: attempt.review.summary,
          comments: attempt.review.comments,
        },
      },
      baseline: { head: receipt.head, base },
      sent,
    });
  }
  async handle(req: PublishRequest): Promise<Response> {
    const api = this.host.publication;
    if (!api) throw Error("Review publishing is unavailable.");
    const data = this.data,
      k = data.key;
    this.live();
    const preview = this.preview;
    this.preview = undefined;
    if (req.type === "cancelReview") return {};
    if (req.type === "visitReview") {
      await api.status(k);
      const link = req.receipt
        ? this.read().receipt?.url
        : "https://github.com/" + k.repository + "/pull/" + k.number;
      if (!link) throw Error("Review unavailable.");
      return { link };
    }
    if (req.type === "recoverReview") {
      const pending = this.read().pending;
      if (pending) {
        const match = await api.recover(k, pending.review, pending.existing);
        if (match) this.confirmed(pending, match);
      }
      return { publication: this.status() };
    }
    if (this.read().pending)
      throw Error(
        "The previous submission is unconfirmed. Check GitHub before sending another review.",
      );
    if (req.type === "markReviewed") {
      await this.host.verify(data);
      this.live();
      const state = this.read();
      if (state.pending) throw Error("Check the pending submission first.");
      this.save({ ...state, baseline: { head: data.head, base: data.base } });
      return { publication: this.status() };
    }
    if (req.type === "previewReview") {
      const { login } = await api.inspect(data);
      this.live();
      const review = outgoing(
        data,
        this.book,
        this.store,
        req.verdict,
        req.summary,
        req.ids,
      );
      if (this.read().sent?.includes(fingerprint(review)))
        throw Error("You already submitted this review.");
      this.preview = { ...review, login, token: randomUUID() };
      return { submission: this.preview };
    }
    if (req.type !== "submitReview" || !preview || preview.token !== req.token)
      throw Error("Preview the review again.");
    const { token, login, ...review } = preview;
    // Re-fetch the exact GitHub diff before committing any inline positions.
    const fresh = await this.host.open(k);
    if (revision(fresh) !== revision(data))
      throw Error("The comparison changed. Refresh and preview again.");
    const checked = await api.inspect(fresh);
    this.live();
    const current = outgoing(
      fresh,
      this.book,
      this.store,
      review.verdict,
      review.summary,
      review.comments.map((c) => c.id),
    );
    if (
      checked.login !== login ||
      JSON.stringify(current) !== JSON.stringify(review)
    )
      throw Error("The account or comments changed. Preview again.");
    const state = this.read();
    if (state.pending || state.sent?.includes(fingerprint(review)))
      throw Error("Check the previous submission before sending again.");
    const attempt = {
      review,
      login,
      existing: checked.existing,
      store: this.store,
      version: revision(data),
    };
    this.save({ ...state, pending: attempt });
    let result: Receipt;
    try {
      result = await api.publish(data, review, login);
    } catch (error) {
      if (error instanceof Rejected) {
        this.save(state);
        throw Error(
          "GitHub rejected this review. Check permissions and line placement. " +
            error.message,
        );
      }
      // A timeout, malformed reply or server error may hide a successful write.
      return { publication: this.status() };
    }
    this.confirmed(attempt, result);
    const publication = this.status();
    try {
      await this.host.verify(data);
    } catch {
      publication.changed = true;
    }
    return { publication };
  }
}
