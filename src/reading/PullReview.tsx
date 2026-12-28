import { Skeleton } from "../design/Desktop";
import { Button, Note } from "../design/Controls";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ExternalLink,
  GitPullRequest,
  MessageSquare,
  PanelLeft,
  RefreshCw,
  X,
} from "lucide-react";
import { makeMemory, type Memory } from "../workspace/memory";
import type { Audience } from "../workspace/model";
import { message } from "../issues/components";
import { anchor, label, locate, type Anchor } from "../review/diff";
import { Editor } from "../review/thread";
import { useReviewActions } from "./Actions";
import { Guide } from "./Guide";
import { FixDialog } from "./FixDialog";
import { AuthorPanel } from "./AuthorPanel";
import type { AuthorFocus, AuthorTarget } from "./types";
import { SubmitReview } from "./SubmitReview";
import { outcomes } from "./types";
import type { Launch, PullKey, ReviewDraft as Draft } from "./types";
type Props = {
  start: (id: string) => Promise<void>;
  owner: Audience;
  agent?: { name: string; model: string };
  item: PullKey;
  initialFocus?: AuthorTarget;
  initialThread?: string;
  back: () => void;
  backLabel?: string;
  toggle: () => void;
  capture: (text: string) => void;
};
export function PullReview(props: Props) {
  const { owner, item, back, toggle } = props;
  const [review, set] = useState<{ launch: Launch; book: Memory }>(),
    [error, warn] = useState(""),
    [round, refresh] = useState(0),
    [checking, check] = useState(false);
  useEffect(() => {
    let alive = true,
      opened: Launch | undefined;
    const close = (l: Launch) =>
      void window.desktop
        .reading(owner, { type: "close", source: l.source })
        .catch(() => {});
    function fail(e: unknown) {
      if (alive) {
        set(undefined);
        warn(message(e));
      }
    }

    check(false);
    set(undefined);
    warn("");
    void window.desktop
      .reading(owner, {
        type: "open",
        key: item,
      })
      .then(({ launch }) => {
        if (!launch) throw Error("Review unavailable.");
        if (!alive) {
          close(launch);
          return;
        }
        opened = launch;
        const book = makeMemory(
          launch.memory,
          (key, value) =>
            void window.desktop
              .reading(owner, {
                type: "save",
                source: launch.source,
                key,
                value,
              })
              .catch(fail),
        );
        // An explicit Home shortcut takes precedence over the last thread.
        // Ordinary opens and restarts keep the saved position.
        if (
          round === 0 &&
          (props.initialFocus === "Threads" || props.initialFocus === "Waiting")
        ) {
          const waiting = props.initialFocus === "Waiting";
          const thread =
            launch.pull.authorDetails?.threads.find(
              (t) => t.id === props.initialThread && !t.resolved,
            ) ??
            launch.pull.authorDetails?.threads.find(
              (t) => !t.resolved && t.comments.at(-1)?.mine === waiting,
            );
          if (thread) book.setItem("author-thread", thread.id);
        }
        set({ launch, book });
      })
      .catch(fail);
    const verify = () => {
      if (!opened) return;
      check(true);
      void window.desktop
        .reading(owner, { type: "verify", source: opened.source })
        .then(() => {
          if (alive) check(false);
        })
        .catch(fail);
    };
    window.addEventListener("focus", verify);
    return () => {
      alive = false;
      window.removeEventListener("focus", verify);
      if (opened) close(opened);
    };
  }, [round, item, owner]);
  return (
    <section className="ds-surface t-work r-work g-review">
      <div className="i-top">
        <button onClick={toggle} aria-label="Toggle sidebar">
          <PanelLeft />
        </button>
        <button
          onClick={back}
          aria-label={"Back to " + (props.backLabel ?? "Home")}
        >
          <ArrowLeft />
          {props.backLabel ?? "Home"}
        </button>
        <strong>
          {review?.launch.pull.key.repository} <span>PR #{item.number}</span>
        </strong>
        <div className="spacer" />
        <button onClick={() => refresh(round + 1)} aria-label="Refresh review">
          <RefreshCw />
        </button>
        <button
          disabled={!review}
          onClick={() =>
            review &&
            void window.desktop
              .reading(owner, {
                type: "visitReview",
                source: review.launch.source,
                receipt: false,
              })
              .catch((e) => warn(message(e)))
          }
        >
          <ExternalLink />
          Open in GitHub
        </button>
      </div>
      {error ? (
        <Note>
          {error} Check GitHub access and refresh. Your drafts stay on this
          desktop.
        </Note>
      ) : review ? (
        <Workspace
          key={round}
          {...props}
          initialFocus={round === 0 ? props.initialFocus : undefined}
          {...review}
          reload={() => refresh((n) => n + 1)}
        />
      ) : (
        <Skeleton label="Loading comparison and discussion…" />
      )}
      {checking && !error && <div className="g-cover">Checking access…</div>}
    </section>
  );
}
function Workspace({
  start,
  agent,
  initialFocus,
  owner,
  capture,
  launch,
  book,
  reload,
}: Props & { launch: Launch; book: Memory; reload: () => void }) {
  const focusMode = useState(false);
  const [fix, planFix] = useState(false);
  const { pull, source } = launch;
  const version = [pull.base, pull.mergeBase, pull.head].join("/");
  const body = useRef<HTMLDivElement>(null);
  type Panel = AuthorFocus | "Discussion" | "Drafts";
  const [panel, setPanel] = useState<Panel | undefined>(() =>
    pull.mine
      ? launch.pendingReply || initialFocus === "Waiting"
        ? "Threads"
        : (initialFocus ??
          book.get<Panel | undefined>("author-panel", undefined))
      : undefined,
  );
  useEffect(() => {
    if (pull.mine) book.put("author-panel", panel);
  }, [panel, pull.mine, book]);
  function open(p: Panel | undefined) {
    setPanel(p);
  }
  const [notes, save] = useState<Draft[]>(() => book.get("notes", [])),
    [draft, edit] = useState<Draft | undefined>(() =>
      book.get("writing", undefined),
    ),
    [error, warn] = useState("");
  const [finish, submit] = useState(false),
    [delta, compare] = useState<Launch>(),
    [loading, wait] = useState(false);
  const [moving, move] = useState<Draft>();
  const { pending, receipt } = launch.publication ?? {};
  const comparison = launch.fixComparison;
  const baseline = comparison
    ? { head: comparison.from, base: pull.base }
    : launch.publication?.baseline;
  const newer = baseline && baseline.head !== pull.head;
  useEffect(
    () => () => {
      if (delta)
        void window.desktop
          .reading(owner, { source: delta.source, type: "close" })
          .catch(() => {});
    },
    [delta],
  );
  const comparisonKey = baseline?.head + "/" + version;
  useEffect(() => {
    if (newer && !initialFocus && book.getItem("comparison") === comparisonKey)
      void since();
  }, [comparisonKey]);
  async function since() {
    wait(true);
    warn("");
    try {
      const result = await window.desktop.reading(owner, {
        source,
        type: "sinceReview",
      });
      compare(result.launch);
      book.setItem("comparison", comparisonKey);
      open(undefined);
    } catch (e) {
      warn(message(e));
    } finally {
      wait(false);
    }
  }
  const active = draft?.version === version ? draft : undefined;
  const earlier =
    draft && !active
      ? [draft, ...notes.filter((n) => n.id !== draft.id)]
      : notes;
  function change(d?: Draft) {
    edit(d);
    book.put("writing", d);
    warn("");
  }
  function update(rows: Draft[]) {
    if (JSON.stringify(rows).length > 1000000) {
      warn("Draft storage is full. Remove a note before saving another.");
      return false;
    }
    save(rows);
    book.put("notes", rows);
    return true;
  }
  function attach(n: Draft, point: Anchor) {
    if (draft && draft !== n) {
      warn("Finish your open draft first.");
      return;
    }
    // Leave the original in storage until the reviewer explicitly saves the replacement.
    if (n === draft && !update([...notes.filter((x) => x.id !== n.id), n]))
      return;
    change({
      ...n,
      version,
      point,
      original: n.original ?? { version: n.version, point: n.point },
    });
    open(undefined);
    move(undefined);
    const file = document.getElementById(
      "file-" + point.file,
    ) as HTMLDetailsElement | null;
    if (file) file.open = true;
    requestAnimationFrame(() =>
      document.querySelector(".r-editor")?.scrollIntoView({ block: "center" }),
    );
  }
  function comment(file: number, row: number, extend: boolean) {
    if (moving) {
      try {
        attach(moving, anchor(pull.files, { file, row }, 1));
      } catch (e) {
        warn(message(e));
      }
      return;
    }
    if (draft && !active) {
      open("Drafts");
      warn(
        "Keep or discard the unfinished draft from the earlier comparison first.",
      );
      return;
    }
    if (active?.text && !extend) {
      warn("Save or cancel your open comment first.");
      return;
    }
    const first =
      extend && active?.point.file === file ? active.point.row : row;
    try {
      const point = anchor(
        pull.files,
        { file, row: Math.min(first, row), end: Math.max(first, row) },
        1,
      );
      change({
        id: active?.id ?? crypto.randomUUID(),
        point,
        version,
        text: active?.text ?? "",
        private: pull.mine || active?.private || false,
        original: active?.original,
      });
    } catch (e) {
      warn(message(e));
    }
  }
  const actions = useReviewActions({
    launch,
    owner,
    agent,
    book,
    occupied: !!draft?.text || (!!draft && !active),
    capture,
    draft: (point, text, privateNote) => {
      if (draft?.text || (draft && !active)) {
        open("Drafts");
        warn("Finish the current draft before adding another.");
        return;
      }
      const location = anchor(pull.files, point, 1);
      change({
        id: crypto.randomUUID(),
        version,
        text,
        point: location,
        private: pull.mine || privateNote,
      });
      open(undefined);
      const file = document.getElementById(
        "file-" + point.file,
      ) as HTMLDetailsElement | null;
      if (file) file.open = true;
      requestAnimationFrame(() =>
        document
          .querySelector(".r-editor")
          ?.scrollIntoView({ block: "center" }),
      );
    },
  });
  function card(n: Draft) {
    const old = n.version !== version;
    const match = old ? locate(pull.files, n.point, 2) : undefined;
    let suggested: Anchor | undefined;
    if (match)
      try {
        const next = anchor(pull.files, match, 1);
        if (next.side === n.point.side && next.quote === n.point.quote)
          suggested = next;
      } catch {
        /* Ask for a new line when a range no longer fits. */
      }
    return (
      <div key={n.id} className="r-thread g-note">
        <strong>
          {n.private ? "Private note" : "Comment draft"} · {label(n.point)}
        </strong>
        {old && (
          <>
            <p>
              Earlier comparison · {n.version.split("/").at(-1)?.slice(0, 8)}
            </p>
            <pre>{n.point.quote}</pre>
            {suggested ? (
              <>
                <small>Possible match · {label(suggested)}</small>
                <pre>
                  {[suggested.before, suggested.quote, suggested.after].join(
                    "\n",
                  )}
                </pre>
                <button
                  disabled={!!draft && draft !== n}
                  onClick={() => attach(n, suggested!)}
                >
                  Review at new location
                </button>
              </>
            ) : (
              <p>
                No reliable match. Choose a new line or keep this earlier draft.
              </p>
            )}
            <button
              disabled={!!draft && draft !== n}
              onClick={() => {
                move(n);
                open(undefined);
                warn("");
              }}
            >
              Choose another line
            </button>
          </>
        )}
        {n.original && (
          <details>
            <summary>
              Original location · {label(n.original.point)} ·{" "}
              {n.original.version.split("/").at(-1)?.slice(0, 8)}
            </summary>
            <pre>{n.original.point.quote}</pre>
          </details>
        )}
        <p>{n.text}</p>
        <div className="i-line">
          {!old && (
            <button
              disabled={!!draft}
              onClick={() => {
                change(n);
                open(undefined);
                requestAnimationFrame(() =>
                  document
                    .querySelector(".r-editor")
                    ?.scrollIntoView({ block: "center" }),
                );
              }}
            >
              Edit
            </button>
          )}
          {n === draft && (
            <button
              onClick={() => {
                if (update([...notes.filter((x) => x.id !== n.id), n]))
                  change();
              }}
            >
              Keep note
            </button>
          )}
          <button
            onClick={() =>
              capture(
                n.text +
                  "\n\n" +
                  pull.key.repository +
                  " #" +
                  pull.key.number +
                  " · " +
                  label(n.point),
              )
            }
          >
            Create issue
          </button>
          <button
            onClick={() =>
              n === draft
                ? change()
                : update(notes.filter((x) => x.id !== n.id))
            }
          >
            Discard
          </button>
        </div>
      </div>
    );
  }
  const passed = pull.checks.filter((c) => c.status === "success").length;
  const own = pull.authorDetails;
  const panels: Panel[] = pull.mine
    ? ["Overview", "Checks", "Threads", "Discussion", "Drafts"]
    : ["Discussion", "Checks", "Drafts"];
  const summary = {
    Overview: "",
    Threads: own ? own.summary.unanswered + " unanswered" : "—",
    Discussion: pull.discussion.length,
    Checks: own
      ? own.summary.failed.length
        ? own.summary.failed.length + " failed"
        : own.checks.length
      : passed + "/" + pull.checks.length,
    Drafts: earlier.length,
  };
  const pane = panel && (
    <section className="g-inspect">
      <div className="g-head i-line">
        <strong>
          {pull.mine && panel === "Drafts" ? "Private notes" : panel}
        </strong>
        <button onClick={() => open(undefined)} aria-label="Hide panel">
          <X />
        </button>
      </div>
      <div className="g-pane">
        {pull.mine &&
        (panel === "Checks" || panel === "Threads" || panel === "Overview") ? (
          <AuthorPanel
            key={panel}
            {...{ owner, launch, agent, book, reload, panel, open }}
          />
        ) : panel === "Discussion" ? (
          <>
            <h4>@{pull.author} · Description</h4>
            <p>{pull.body || "No description."}</p>
            {pull.discussion.map((n, i) => (
              <div className="g-topic" key={i}>
                <strong>@{n.author}</strong>
                <small>
                  {n.path}
                  {n.line ? " · " + n.line : ""}
                </small>
                <p>{n.text}</p>
              </div>
            ))}
          </>
        ) : panel === "Checks" ? (
          <>
            {pull.checks.length === 0 && <p>No check runs available.</p>}
            {pull.checks.map((c, i) => (
              <p className="g-topic" key={i}>
                <strong>{c.name}</strong>
                <br />
                {c.status}
              </p>
            ))}
          </>
        ) : (
          <>
            <p>
              Only on this desktop. Click a line number to{" "}
              {pull.mine ? "write a note" : "start a draft"}.
            </p>
            {earlier.map(card)}
          </>
        )}
      </div>
    </section>
  );
  return (
    <>
      <div className={"r-title g-title" + (focusMode[0] ? " reading-pr" : "")}>
        <div className="i-line g-pr-header">
          <h2>
            <GitPullRequest />
            {focusMode[0] && "#" + pull.key.number + " · "}
            {pull.title}
          </h2>
          <div className="i-line">
            {!delta && actions.controls}
            {!delta && !pull.mine && (
              <Button onClick={() => submit(true)}>
                {pending ? "Check submission" : "Finish review"}
              </Button>
            )}
          </div>
        </div>
        {actions.modal}
        {fix && (
          <FixDialog
            {...{ owner, launch, agent, start }}
            close={() => planFix(false)}
          />
        )}
        {pull.mine && (
          <div className="i-line a-summary">
            <strong>Your PR{own?.summary.draft ? " · Draft" : ""}</strong>
            <code title={pull.branch + " → " + pull.target}>
              {pull.branch} → {pull.target}
            </code>
            <code title={pull.head}>{pull.head.slice(0, 8)}</code>
            {own?.summary.blockers.map((b) => (
              <button
                key={b}
                className="a-fail"
                onClick={() => open("Overview")}
              >
                {b}
              </button>
            ))}
            {own?.summary.review && (
              <button onClick={() => open("Overview")}>
                {own.summary.review}
              </button>
            )}
            {own && <Button onClick={() => planFix(true)}>Plan a fix</Button>}
            {launch.pendingReply && (
              <button onClick={() => open("Threads")}>Reply unconfirmed</button>
            )}
          </div>
        )}
        {finish && (
          <SubmitReview
            {...{ owner, launch, notes, book, reload }}
            editing={draft}
            close={() => submit(false)}
          />
        )}
        {(baseline || pending) && (
          <div className="i-line g-baseline">
            {pending ? (
              <span>Submission unconfirmed · {pending.head.slice(0, 8)}</span>
            ) : (
              baseline && (
                <span>
                  {newer
                    ? comparison?.published
                      ? "Fix published since "
                      : "New commits since "
                    : baseline.base !== pull.base
                      ? "Base changed since "
                      : "Reviewed "}
                  {baseline.head.slice(0, 8)}
                </span>
              )
            )}
            {receipt && (
              <button
                onClick={() =>
                  void window.desktop
                    .reading(owner, {
                      source,
                      type: "visitReview",
                      receipt: true,
                    })
                    .catch((e) => warn(message(e)))
                }
              >
                {outcomes[receipt.verdict]} · View on GitHub <ExternalLink />
              </button>
            )}
            <div className="spacer" />
            {newer && (
              <button
                className="g-switch"
                disabled={loading}
                onClick={() => {
                  if (delta) {
                    book.removeItem("comparison");
                    compare(undefined);
                  } else void since();
                }}
              >
                {loading
                  ? "Comparing…"
                  : delta
                    ? "Full comparison"
                    : comparison
                      ? comparison.published
                        ? "Compare published fix"
                        : "Compare new commits"
                      : "Since my last review"}
              </button>
            )}
          </div>
        )}
        <div className="i-line">
          {!pull.mine && !focusMode[0] && (
            <>
              <span>@{pull.author}</span>
              <code title={pull.branch + " → " + pull.target}>
                {pull.branch} → {pull.target}
              </code>
              <code title={pull.head}>{pull.head.slice(0, 8)}</code>
              <div className="spacer" />
            </>
          )}
          {!delta &&
            panels.map((name) => (
              <button
                key={name}
                className={panel === name ? "chosen" : ""}
                onClick={() => open(name === panel ? undefined : name)}
              >
                {name === "Discussion" && <MessageSquare />}
                {pull.mine && name === "Drafts" ? "Notes" : name}{" "}
                {summary[name]}
              </button>
            ))}
        </div>
      </div>
      {error && (
        <Note tone="danger" clear={() => warn("")}>
          {error}
        </Note>
      )}
      {moving && (
        <Note clear={() => move(undefined)}>
          Choose a line for “{moving.text.slice(0, 80)}”. You can edit the draft
          before saving.
        </Note>
      )}
      {delta ? (
        <Guide
          focusMode={focusMode}
          key="delta"
          source={delta.source}
          files={delta.pull.files}
          owner={owner}
          book={book}
          body={body}
          version={delta.pull.mergeBase + "/" + pull.head}
          progress={"since:" + delta.pull.mergeBase}
          locked
          comment={() => {}}
          after={() => null}
        >
          <div className="r-tip">
            {comparison
              ? comparison.published
                ? "Published fix"
                : "New commits"
              : "Since my last review"}{" "}
            · {delta.pull.mergeBase.slice(0, 10)} → {pull.head.slice(0, 10)} ·
            Return to the full comparison to comment.
          </div>
          {receipt?.feedback && receipt.head === baseline?.head && (
            <details className="g-prior" open>
              <summary>
                {outcomes[receipt.verdict]} on {receipt.head.slice(0, 8)} · Your
                previous feedback
              </summary>
              <p>{receipt.feedback.summary}</p>
              {receipt.feedback.comments.map((c) => (
                <div key={c.id}>
                  <small>{label(c.point)}</small>
                  <pre>{c.point.quote}</pre>
                  <p>{c.text}</p>
                </div>
              ))}
            </details>
          )}
          {!delta.pull.files.length && (
            <p>No file changes between these commits.</p>
          )}
          {delta.pull.warnings.length > 0 && (
            <Note>{delta.pull.warnings.join(" ")}</Note>
          )}
        </Guide>
      ) : (
        <Guide
          key="full"
          {...{ owner, source, book, body, version, comment }}
          include={(ref) => actions.ask(active?.point, ref)}
          progress="read"
          files={pull.files}
          focusMode={focusMode}
          closePanel={() => open(undefined)}
          panel={pane}
          point={active?.point}
          after={(file, row, range) => (
            <>
              {notes
                .filter(
                  (n) =>
                    n.id !== active?.id &&
                    n.version === version &&
                    n.point.file === file &&
                    n.point.end === row,
                )
                .map(card)}
              {range && active && active.point.end === row && (
                <>
                  <div className="i-line g-kind">
                    {!pull.mine && (
                      <button
                        aria-pressed={!active.private}
                        onClick={() => change({ ...active, private: false })}
                      >
                        Comment draft
                      </button>
                    )}
                    <button
                      aria-pressed={active.private}
                      onClick={() => change({ ...active, private: true })}
                    >
                      Private note
                    </button>
                    <button onClick={() => actions.ask(active.point)}>
                      Ask about selection
                    </button>
                  </div>
                  <Editor
                    value={active.text}
                    set={(text) =>
                      change({ ...active, text: text.slice(0, 16000) })
                    }
                    busy={false}
                    button={active.private ? "Save note" : "Save draft"}
                    cancel={() => change()}
                    submit={() => {
                      if (
                        update([
                          ...notes.filter((n) => n.id !== active.id),
                          active,
                        ])
                      )
                        change();
                    }}
                  />
                </>
              )}
            </>
          )}
        >
          {pull.warnings.length > 0 && <Note>{pull.warnings.join(" ")}</Note>}
          {earlier.some((n) => n.version !== version) && (
            <Note>
              Earlier drafts are available in {pull.mine ? "Notes" : "Drafts"}.
              Review them against this revision.
            </Note>
          )}
          <div className="r-tip">
            <small>
              Click a line number to{" "}
              {pull.mine ? "write a private note" : "draft feedback"} ·
              Shift-click for a range · Select a name to follow it
            </small>
          </div>
        </Guide>
      )}
    </>
  );
}
