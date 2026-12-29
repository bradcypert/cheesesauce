import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { BookOpen, History, Plus, Undo2 } from "lucide-react";
import { Button, Modal } from "../design/Controls";
import type { Project } from "../projects/model";
import type { Audience } from "../workspace/model";
import {
  guidance,
  latest,
  maxChars,
  maxEntries,
  rank,
  type Book,
  type Entry,
  type Request,
  type Selection,
  type Draft,
} from "./model";
type SourceLink = (
  source: import("./model").Source,
) => { label: string; go: () => void } | undefined;
type Open = (id: string, focus?: string) => void;
const Context = createContext<{
  owner: Audience;
  projects: Project[];
  link?: SourceLink;
  open: Open;
}>({ owner: { provider: "", account: "" }, projects: [], open: () => {} });
export const useLibrary = () => useContext(Context);
export function MemoryProvider({
  owner,
  projects,
  link,
  children,
}: {
  owner: Audience;
  projects: Project[];
  link: SourceLink;
  children: ReactNode;
}) {
  const [panel, set] = useState<{ id: string; focus?: string }>();
  const project = projects.find((p) => p.id === panel?.id);
  const [error, warn] = useState("");
  useEffect(
    () =>
      window.desktop.onMemory((e) => {
        if (e) warn(e);
      }),
    [],
  );
  return (
    <Context.Provider
      value={{
        owner,
        projects,
        link,
        open: (id, focus) => set({ id, focus }),
      }}
    >
      {children}
      {project && panel && (
        <Library
          key={project.id}
          project={project}
          focus={panel.focus}
          close={() => set(undefined)}
        />
      )}
      {error && (
        <button className="mem-alert" role="alert" onClick={() => warn("")}>
          {error} · Dismiss
        </button>
      )}
    </Context.Provider>
  );
}
export function LibraryButton({ id }: { id: string }) {
  const { open } = useLibrary();
  return (
    <button type="button" className="mem-button" onClick={() => open(id)}>
      <BookOpen />
      Project memory
    </button>
  );
}
function useBook(o: Audience, p?: Project) {
  const key = JSON.stringify([o.provider, o.account, p?.id, p?.identity]);
  const [data, set] = useState<{ key: string; book?: Book; error?: string }>();
  useEffect(() => {
    if (!p || !o.account) return;
    let seq = 0;
    function read() {
      const n = ++seq;
      void window.desktop.memory(o, p!.id, p!.identity, { type: "read" }).then(
        (book) => {
          if (n === seq) set({ key, book });
        },
        () => {
          if (n === seq) set({ key, error: "Memory unavailable" });
        },
      );
    }
    read();
    const off = window.desktop.onMemory(read);
    return () => {
      seq++;
      off();
    };
  }, [key]);
  async function change(a: Request) {
    if (p) await window.desktop.memory(o, p.id, p.identity, a);
  }
  const visible = data?.key === key ? data : undefined;
  const book = visible?.book;
  const index = useMemo(() => {
    const revisions = new Map<string, Entry>();
    const current = new Map<string, Entry>();
    const messages = new Map<string, Entry>();
    for (const entry of book?.history ?? []) {
      revisions.set(entry.id + "@" + entry.revision, entry);
      current.set(entry.id, entry);
      if (entry.source.message !== undefined)
        messages.set(entry.source.id + "@" + entry.source.message, entry);
    }
    return { revisions, current, messages };
  }, [book]);
  return { key, ...visible, change, index };
}
export function useGuidance(
  o: Audience,
  p: Project | undefined,
  text: string,
  paths: string[],
  turn: string,
  initial?: Selection["refs"],
) {
  const { key, book, error, change, index } = useBook(o, p);
  const scope = key + turn;
  const [custom, set] = useState<{
    scope: string;
    allOff?: boolean;
    overrides: Record<string, boolean>;
  }>();
  const current =
    custom?.scope === scope
      ? custom
      : initial
        ? {
            allOff: true,
            overrides: Object.fromEntries(initial.map((r) => [r.id, true])),
          }
        : undefined;
  const choices = book ? rank(book, text, paths) : [];
  const entries = choices
    .filter(
      ({ entry: e, included }) =>
        current?.overrides[e.id] ?? (!current?.allOff && included),
    )
    .map((c) => c.entry);
  const tooMany =
    entries.length > maxEntries ||
    entries.reduce((n, e) => n + e.text.length, 0) > maxChars;
  const selection: Selection | undefined =
    p && book
      ? {
          project: p.id,
          identity: p.identity,
          refs: entries.map(({ id, revision }) => ({ id, revision })),
        }
      : undefined;
  return {
    project: p,
    index,
    book,
    error,
    change,
    choices,
    entries,
    items: guidance(entries),
    selection,
    tooMany,
    blocked: !!(p && o.account && !error && (!book || tooMany)),
    toggle: (id: string, on: boolean) =>
      set({
        ...current,
        scope,
        overrides: { ...current?.overrides, [id]: on },
      }),
    reset: (off = false) => set({ scope, allOff: off, overrides: {} }),
  };
}
type Choice = ReturnType<typeof useGuidance>;
function Description({ entry: e }: { entry: Entry }) {
  return (
    <div className="mem-description">
      <small>
        {e.kind} · <code>{e.path || "Project"}</code>
        {e.topics.length ? " · " + e.topics.join(", ") : ""} · v{e.revision}
      </small>
      <div>{e.text}</div>
    </div>
  );
}
export function MemoryNotice({
  choice: c,
  source,
  message,
}: {
  choice: Choice;
  source?: string;
  message?: number;
}) {
  const { open } = useLibrary();
  const [error, warn] = useState("");
  const e =
    message === undefined
      ? c.book?.history.at(-1)
      : c.index.messages.get(source + "@" + message);
  const canUndo = e && c.index.current.get(e.id) === e;
  if (!e || !source || e.source.id !== source || !c.project) return null;
  return (
    <div className="mem-notice" role="status">
      <BookOpen />
      {e.state === "conflict"
        ? "Similar guidance held for review"
        : (e.revision === 1 ? "Saved " : "Updated ") + e.kind.toLowerCase()}
      <button
        type="button"
        onClick={() => open(c.project!.id, e.id + "@" + e.revision)}
      >
        View change
      </button>
      {canUndo && (
        <button
          type="button"
          onClick={() =>
            c
              .change({ type: "undo", ref: e })
              .catch(() => warn("Open history to review later changes."))
          }
        >
          Undo
        </button>
      )}
      {error}
    </div>
  );
}
export function MemoryPicker({
  choice: c,
  agent,
}: {
  choice: Choice;
  agent?: string;
}) {
  const { open } = useLibrary();
  const [show, display] = useState(false);
  const p = c.project;
  if (!p) return null;
  const count = c.entries.length;
  return (
    <>
      <button
        type="button"
        className="mem-button"
        title={p.name + " · Preview project memory"}
        onClick={() => display(true)}
      >
        <BookOpen />
        {c.error ??
          (!c.book
            ? "Loading memory…"
            : c.tooMany
              ? "Reduce selection"
              : count
                ? count + " project " + (count === 1 ? "memory" : "memories")
                : "Project memory")}
      </button>
      {show &&
        createPortal(
          <Modal title="Project memory" close={() => display(false)}>
            <div className="i-scroll mem-body">
              <strong>{p.name}</strong>
              {agent && <p>Sending to {agent}</p>}
              <p>
                Only checked entries accompany this request. Earlier messages
                may remain with the provider. Start a new chat for a fresh
                context.
              </p>
              <div className="mem-bar">
                <Button kind="secondary" onClick={() => c.reset()}>
                  Automatic
                </Button>
                <Button kind="quiet" onClick={() => c.reset(true)}>
                  Exclude all
                </Button>
                <div className="spacer" />
                <Button
                  kind="quiet"
                  onClick={() => {
                    display(false);
                    open(p.id);
                  }}
                >
                  Manage memory
                </Button>
              </div>
              {c.tooMany && (
                <p role="alert">
                  Choose up to {maxEntries} entries and {maxChars} characters.
                </p>
              )}
              {!c.choices.length && <p>{c.error ?? "No active guidance."}</p>}
              {c.book && !c.book.capture && (
                <p>Automatic capture is off for this project.</p>
              )}
              {c.choices.map(({ entry: e, reason }) => (
                <label className="mem-option" key={e.id}>
                  <input
                    type="checkbox"
                    checked={c.entries.includes(e)}
                    onChange={(ev) => c.toggle(e.id, ev.target.checked)}
                  />
                  <div>
                    <Description entry={e} />
                    <small>{reason}</small>
                  </div>
                </label>
              ))}
            </div>
            <div className="mem-bar mem-bottom">
              <span>{count} included</span>
              <div className="spacer" />
              <Button disabled={c.tooMany} onClick={() => display(false)}>
                Done
              </Button>
            </div>
          </Modal>,
          document.body,
        )}
    </>
  );
}
function Library({
  project: p,
  focus,
  close,
}: {
  project: Project;
  focus?: string;
  close: () => void;
}) {
  const { owner, link } = useLibrary();
  const { book, error, change, index } = useBook(owner, p);
  const loaded = !!book;
  useEffect(() => {
    if (loaded && focus)
      document
        .getElementById("memory-" + focus)
        ?.scrollIntoView({ block: "nearest" });
  }, [loaded, focus]);
  const [past, tab] = useState(!!focus),
    [q, query] = useState(""),
    [problem, warn] = useState(""),
    [edit, set] = useState<{
      draft: Draft;
      ref?: Entry;
      restoring?: boolean;
    }>(),
    [busy, wait] = useState(false);
  async function act(a: Request) {
    wait(true);
    warn("");
    try {
      await change(a);
      set(undefined);
    } catch (e) {
      warn(e instanceof Error ? e.message : "Could not save memory.");
    } finally {
      wait(false);
    }
  }
  const current = book ? latest(book) : [];
  const rows = (
    past
      ? (book?.history.slice().reverse() ?? [])
      : current.filter((e) => e.state !== "deleted")
  ).filter((e) =>
    [e.text, e.kind, e.path, e.state, ...e.topics]
      .join(" ")
      .toLowerCase()
      .includes(q.toLowerCase()),
  );
  const patch = (d: Partial<Draft>) =>
    edit && set({ ...edit, draft: { ...edit.draft, ...d } });
  return (
    <Modal title="Project memory" close={close}>
      <div className="i-scroll mem-body">
        <strong>{p.name}</strong>
        <p>
          Stored on this device for this project and account. Only selected
          guidance goes to the agent.
        </p>
        {book && (
          <label className="mem-switch">
            <input
              type="checkbox"
              checked={book.capture}
              disabled={busy}
              onChange={(e) =>
                act({ type: "capture", enabled: e.target.checked })
              }
            />
            Save decisions and conventions automatically
          </label>
        )}
        <div className="mem-bar">
          {["Guidance", "History"].map((name, i) => (
            <Button
              key={name}
              kind={past === !!i ? "secondary" : "quiet"}
              aria-pressed={past === !!i}
              onClick={() => {
                tab(!!i);
                set(undefined);
                query("");
              }}
            >
              {i === 1 && <History />}
              {name}
            </Button>
          ))}
          <div className="spacer" />
          <Button
            onClick={() =>
              set({
                draft: { text: "", kind: "Convention", topics: [], path: "" },
              })
            }
          >
            <Plus />
            Add memory
          </Button>
        </div>
        {error || problem ? <p role="alert">{error || problem}</p> : null}
        {edit ? (
          <div className="mem-edit">
            {edit.ref && edit.restoring && (
              <>
                <strong>Replacing current wording</strong>
                <Description entry={edit.ref} />
              </>
            )}
            <label>
              Kind
              <select
                value={edit.draft.kind}
                onChange={(e) =>
                  patch({ kind: e.target.value as Draft["kind"] })
                }
              >
                <option>Convention</option>
                <option>Decision</option>
              </select>
            </label>
            <label>
              Guidance
              <textarea
                rows={4}
                maxLength={500}
                value={edit.draft.text}
                onChange={(e) => patch({ text: e.target.value })}
              />
            </label>
            <label>
              Path pattern
              <input
                placeholder="Entire project or tests/*-flow.mjs"
                value={edit.draft.path}
                onChange={(e) => patch({ path: e.target.value })}
              />
            </label>
            <label>
              Topics
              <input
                placeholder="Optional, comma separated"
                value={edit.draft.topics.join(",")}
                onChange={(e) => patch({ topics: e.target.value.split(",") })}
              />
            </label>
            <div className="mem-bar">
              <Button
                disabled={busy || !edit.draft.text.trim()}
                onClick={() => act({ type: "save", ...edit })}
              >
                Save memory
              </Button>
              <Button kind="quiet" onClick={() => set(undefined)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <>
            <input
              type="search"
              aria-label="Search memory"
              placeholder="Search guidance, paths and topics"
              value={q}
              onChange={(e) => query(e.target.value)}
            />
            {!rows.length && (
              <p>
                {q
                  ? "No matching entries."
                  : past
                    ? "Changes will appear here."
                    : "No guidance yet. Share a convention in a project chat or add one here."}
              </p>
            )}
            {rows.map((e) => {
              const before =
                past && index.revisions.get(e.id + "@" + (e.revision - 1));
              const active = index.current.get(e.id)!;
              const source = link?.(e.source);
              return (
                <article
                  className="mem-entry"
                  id={"memory-" + e.id + "@" + e.revision}
                  data-focus={past && focus === e.id + "@" + e.revision}
                  key={e.id + e.revision}
                >
                  <strong>{e.reason}</strong> · {e.state}
                  {before && (
                    <div className="mem-before">
                      <Description entry={before} />
                      <small>Previously {before.state}</small>
                    </div>
                  )}
                  <Description entry={e} />
                  <small>
                    {e.source.id ? "Agent · " + e.source.kind : "You"} ·{" "}
                    {new Date(e.at).toLocaleString()}
                  </small>
                  {e.source.id &&
                    (source ? (
                      <button
                        type="button"
                        className="mem-source"
                        title={source.label}
                        onClick={() => {
                          close();
                          source.go();
                        }}
                      >
                        Open {source.label}
                      </button>
                    ) : (
                      <small> · Source unavailable</small>
                    ))}
                  <div className="mem-bar">
                    {active === e && e.state !== "deleted" && (
                      <>
                        <Button
                          kind="quiet"
                          onClick={() => set({ ref: e, draft: e })}
                        >
                          {e.state === "conflict" ? "Review & edit" : "Edit"}
                        </Button>
                        <Button
                          kind="quiet"
                          disabled={busy}
                          onClick={() =>
                            act({
                              type: e.state === "active" ? "pause" : "resume",
                              ref: e,
                            })
                          }
                        >
                          {e.state === "active"
                            ? "Pause"
                            : e.state === "conflict"
                              ? "Keep both"
                              : "Resume"}
                        </Button>
                        <Button
                          kind="quiet"
                          disabled={busy}
                          onClick={() => act({ type: "delete", ref: e })}
                        >
                          Delete
                        </Button>
                      </>
                    )}
                    {past &&
                      (active === e ? (
                        <Button
                          kind="quiet"
                          disabled={busy}
                          onClick={() => act({ type: "undo", ref: e })}
                        >
                          <Undo2 />
                          Undo
                        </Button>
                      ) : (
                        <Button
                          kind="quiet"
                          onClick={() =>
                            set({ ref: active, draft: e, restoring: true })
                          }
                        >
                          Restore over v{active.revision}…
                        </Button>
                      ))}
                  </div>
                </article>
              );
            })}
          </>
        )}
      </div>
    </Modal>
  );
}
export function MemoryCitation({
  choice: c,
  citation,
}: {
  choice: Choice;
  citation?: import("./model").Citation;
}) {
  const { open } = useLibrary();
  if (!citation) return null;
  const e = c.index.revisions.get(citation.reference);
  return (
    <details className="mem-citation">
      <summary>
        Project memory · {e ? e.kind + " v" + e.revision : "Source unavailable"}
      </summary>
      {e && (
        <>
          <Description entry={e} />
          {c.project && (
            <button
              type="button"
              className="mem-source"
              onClick={() => open(c.project!.id, citation.reference)}
            >
              View change and source
            </button>
          )}
        </>
      )}
    </details>
  );
}
export function BoundMemory({
  choice: c,
  bound,
  approve,
}: {
  choice: Choice;
  bound?: Selection;
  approve?: (s?: Selection) => void;
}) {
  if (!bound?.refs.length || (c.project && !c.book && !c.error)) return null;
  const rows = bound.refs.map((ref) => ({
    old: c.index.revisions.get(ref.id + "@" + ref.revision),
    now: c.index.current.get(ref.id),
  }));
  const stale = rows.some(
    (x) => !x.now || x.old !== x.now || x.now.state !== "active",
  );
  return (
    <details className="mem-bound" open={stale}>
      <summary>
        {stale
          ? "Project memory changed"
          : bound.refs.length + " approved memories"}
      </summary>
      {rows.map(({ old, now }, i) => (
        <div key={i}>
          {old ? (
            <Description entry={old} />
          ) : (
            <p>Previous entry unavailable</p>
          )}
          {now && now !== old && (
            <>
              <b>Now · {now.state}</b>
              <Description entry={now} />
            </>
          )}
        </div>
      ))}
      {stale && approve && (
        <>
          <p>Choose the guidance to use for subsequent requests in this run.</p>
          <MemoryPicker choice={c} />
          {c.entries.map((e) => (
            <Description key={e.id} entry={e} />
          ))}
          <Button disabled={c.blocked} onClick={() => approve(c.selection)}>
            Approve {c.entries.length ? "selected guidance" : "without memory"}
          </Button>
        </>
      )}
    </details>
  );
}
