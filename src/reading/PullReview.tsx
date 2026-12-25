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
import type { Audience, Incoming } from "../workspace/model";
import { message, Note } from "../issues/components";
import { anchor, label, type Anchor } from "../review/diff";
import { Editor } from "../review/thread";
import { useReviewActions } from "./Actions";
import { Guide } from "./Guide";
import type { Launch } from "./types";
type Props = {
  owner: Audience;
  agent?: { name: string; model: string };
  item: Incoming;
  back: () => void;
  toggle: () => void;
  external: () => void;
  capture: (text: string) => void;
};
type Draft = {
  id: string;
  version: string;
  point: Anchor;
  text: string;
  private: boolean;
};
export function PullReview(props: Props) {
  const { owner, item, back, toggle, external } = props;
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
    const project = item.scope!.project;
    check(false);
    set(undefined);
    warn("");
    void window.desktop
      .reading(owner, {
        type: "open",
        key: {
          host: item.scope!.provider,
          account: item.account,
          repositoryId: project.id,
          repository: project.name,
          number: Number(item.display.split("#").at(-1)),
        },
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
    <section className="issues t-work r-work g-review">
      <div className="i-top">
        <button onClick={toggle} aria-label="Toggle sidebar">
          <PanelLeft />
        </button>
        <button onClick={back} aria-label="Back to Home">
          <ArrowLeft />
          Home
        </button>
        <strong>
          {item.project} <span>{item.display}</span>
        </strong>
        <div className="spacer" />
        <button onClick={() => refresh(round + 1)} aria-label="Refresh review">
          <RefreshCw />
        </button>
        <button onClick={external}>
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
        <Workspace {...props} {...review} />
      ) : (
        <p className="g-loading">Loading comparison and discussion…</p>
      )}
      {checking && !error && <div className="g-cover">Checking access…</div>}
    </section>
  );
}
function Workspace({
  agent,
  owner,
  capture,
  launch,
  book,
}: Props & { launch: Launch; book: Memory }) {
  const { pull, source } = launch;
  const version = [pull.base, pull.mergeBase, pull.head].join("/");
  const body = useRef<HTMLDivElement>(null);
  const [panel, open] = useState<"Discussion" | "Checks" | "Drafts">();
  const [notes, save] = useState<Draft[]>(() => book.get("notes", [])),
    [draft, edit] = useState<Draft | undefined>(() =>
      book.get("writing", undefined),
    ),
    [error, warn] = useState("");
  const active = draft?.version === version ? draft : undefined;
  const earlier = draft && !active ? [draft, ...notes] : notes;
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
  function comment(file: number, row: number, extend: boolean) {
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
        private: active?.private ?? false,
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
        private: privateNote,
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
          </>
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
  const summary = {
    Discussion: pull.discussion.length,
    Checks: passed + "/" + pull.checks.length,
    Drafts: earlier.length,
  };
  const pane = panel && (
    <section className="g-inspect">
      <div className="g-head i-line">
        <strong>{panel}</strong>
        <button onClick={() => open(undefined)} aria-label="Hide panel">
          <X />
        </button>
      </div>
      <div className="g-pane">
        {panel === "Discussion" ? (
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
            <p>Only on this desktop. Click a line number to start a draft.</p>
            {earlier.map(card)}
          </>
        )}
      </div>
    </section>
  );
  return (
    <>
      <div className="r-title g-title">
        <div className="i-line g-pr-header">
          <h2>
            <GitPullRequest />
            {pull.title}
          </h2>
          {actions.controls}
        </div>
        {actions.modal}
        <div className="i-line">
          <span>@{pull.author}</span>
          <code title={pull.branch + " → " + pull.target}>
            {pull.branch} → {pull.target}
          </code>
          <code title={pull.head}>{pull.head.slice(0, 8)}</code>
          <div className="spacer" />
          {(["Discussion", "Checks", "Drafts"] as const).map((name) => (
            <button
              key={name}
              className={panel === name ? "chosen" : ""}
              onClick={() => open(name === panel ? undefined : name)}
            >
              {name === "Discussion" && <MessageSquare />}
              {name} {summary[name]}
            </button>
          ))}
        </div>
      </div>
      {error && <Note clear={() => warn("")}>{error}</Note>}
      <Guide
        {...{ owner, source, book, body, version, comment }}
        include={(ref) => actions.ask(active?.point, ref)}
        progress="read"
        files={pull.files}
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
                  <button
                    aria-pressed={!active.private}
                    onClick={() => change({ ...active, private: false })}
                  >
                    Comment draft
                  </button>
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
            Earlier drafts are available in Drafts. Review them against this
            revision.
          </Note>
        )}
        <div className="r-tip">
          <small>
            Click a line number to draft feedback · Shift-click for a range ·
            Select a name to follow it
          </small>
        </div>
      </Guide>
    </>
  );
}
