import { useState, useEffect, useRef, type ReactNode } from "react";
import Markdown from "react-markdown";
import {
  ArrowUp,
  Check,
  CircleCheck,
  CircleDot,
  ExternalLink,
  LoaderCircle,
  LockKeyhole,
  MessageSquare,
  Search,
  Square,
  Tag,
  UserRound,
  X,
  Sparkles,
  GitBranch,
  UsersRound,
  KeyRound,
  ArrowRight,
  Link2,
} from "lucide-react";
import type {
  DeskState,
  Catalog,
  Comment,
  Draft,
  Fields,
  Issue,
  Project,
  Proposal,
  Scope,
  TrackerInfo,
  Page,
} from "./types";
import { fieldDiff } from "./types";

export const call = window.desktop.issues;
export function message(e: unknown) {
  return e instanceof Error ? e.message : "Unable to complete request.";
}
export function shortTime(iso: string | number) {
  const minutes = Math.max(0, (Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return "now";
  if (minutes < 60) return Math.floor(minutes) + "m";
  if (minutes < 1440) return Math.floor(minutes / 60) + "h";
  if (minutes < 43000) return Math.floor(minutes / 1440) + "d";
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}
export function Note({
  children,
  clear,
}: {
  children: ReactNode;
  clear?: () => void;
}) {
  return (
    <div className="i-note" role="alert">
      <span>{children}</span>
      {clear && (
        <button aria-label="Dismiss notice" onClick={clear}>
          <X />
        </button>
      )}
    </div>
  );
}
export function Modal({
  children,
  title,
  close,
  narrow = false,
}: {
  children: ReactNode;
  title: string;
  close?: () => void;
  narrow?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      className={"issues i-dialog " + (narrow ? "center" : "side")}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close?.();
      }}
      aria-label={title}
    >
      <div className="i-title">
        <strong>{title}</strong>
        <div className="spacer" />
        {close && (
          <button aria-label="Close panel" onClick={close}>
            <X />
          </button>
        )}
      </div>
      {children}
    </dialog>
  );
}
type PickerProps = {
  providers: TrackerInfo[];
  scope?: Scope;
  connect: (id: string, name: string) => Promise<void>;
  configured: (state: DeskState) => void;
  close: () => void;
};
export function ProjectPicker(props: PickerProps) {
  const [id, setId] = useState(props.scope?.provider ?? props.providers[0].id);
  const info = props.providers.find((p) => p.id === id)!;
  const [saving, save] = useState(false);
  return (
    <Modal
      title={"Choose " + info.projectLabel.toLowerCase()}
      close={saving ? undefined : props.close}
      narrow
    >
      <div className="i-line i-providers">
        {props.providers.map((p) => (
          <button
            key={p.id}
            aria-pressed={id === p.id}
            disabled={saving}
            onClick={() => setId(p.id)}
          >
            {p.name}
          </button>
        ))}
      </div>
      <Connection key={id} {...props} info={info} save={save} />
    </Modal>
  );
}
function Connection({
  info,
  scope,
  connect,
  configured,
  save,
}: PickerProps & { info: TrackerInfo; save: (v: boolean) => void }) {
  const { id, apiKey } = info;
  const [q, set] = useState("");
  const [items, list] = useState<Project[]>([]),
    [actor, user] = useState(""),
    [next, page] = useState<string>();
  const [busy, wait] = useState(false),
    [error, warn] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const ready = !apiKey || apiKey.configured;
  async function load(cursor?: string) {
    wait(true);
    warn("");
    try {
      const r = await call("projects", { provider: id, cursor });
      user(r.user.name);
      list((old) => [...(cursor ? old : []), ...r.projects.items]);
      page(r.projects.next);
    } catch (e) {
      warn(message(e));
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    if (ready) void load();
  }, [ready]);
  async function submit(action: () => Promise<void>) {
    save(true);
    wait(true);
    warn("");
    try {
      await action();
    } catch (e) {
      warn(message(e));
    } finally {
      save(false);
      wait(false);
    }
  }
  function configure(key: string | null) {
    if (input.current) input.current.value = "";
    void submit(async () => {
      const state = await call("configure", { provider: id, key });
      list([]);
      set("");
      user("");
      page(undefined);
      configured(state);
    });
  }
  const choose = (name: string) => submit(() => connect(id, name));
  const matches = items.filter((i) =>
    [i.name, i.title].some((v) => v?.toLowerCase().includes(q.toLowerCase())),
  );
  return (
    <>
      <div className="i-pad">
        {!ready ? (
          <>
            <b>Connect {info.name}</b>
            <p>{info.setup}</p>
            <form
              className="i-line i-key"
              onSubmit={(e) => {
                e.preventDefault();
                configure(input.current!.value.trim());
              }}
            >
              <div className="i-search">
                <KeyRound />
                <input
                  ref={input}
                  required
                  autoFocus
                  type="password"
                  autoComplete="off"
                  placeholder="Personal API key"
                  aria-label="Personal API key"
                  maxLength={512}
                />
              </div>
              <button className="i-primary" disabled={busy}>
                Connect
              </button>
            </form>
            <p className="i-hint">
              {apiKey?.persistent
                ? "Your key is encrypted on this device using the OS keychain."
                : "No secure keychain available. Your key stays in memory until you quit."}
            </p>
          </>
        ) : (
          <>
            <div className="i-line">
              {actor && <small>Signed in as @{actor}</small>}
              <div className="spacer" />
              {apiKey && (
                <button disabled={busy} onClick={() => configure(null)}>
                  Forget key
                </button>
              )}
            </div>
            <form
              className="i-search"
              onSubmit={(e) => {
                e.preventDefault();
                if (!busy && q.trim())
                  void choose(matches.length === 1 ? matches[0].name : q);
              }}
            >
              <Search />
              <input
                autoFocus
                aria-label={"Find " + info.projectLabel.toLowerCase()}
                placeholder={
                  "Find or enter a " +
                  info.projectLabel.toLowerCase() +
                  (apiKey ? " key" : "")
                }
                value={q}
                onChange={(e) => set(e.target.value)}
              />
              {q && (
                <button disabled={busy} aria-label="Open project">
                  <ArrowRight />
                </button>
              )}
            </form>
          </>
        )}
        {error && (
          <Note>
            {error} {ready && <button onClick={() => load()}>Retry</button>}
          </Note>
        )}
      </div>
      {ready && (
        <div className="i-scroll i-projects">
          {matches.map((p) => (
            <button disabled={busy} key={p.id} onClick={() => choose(p.name)}>
              {p.title ? <UsersRound /> : <GitBranch />}
              <span>
                {p.title ? p.title + " · " : ""}
                {p.name}
              </span>
              {p.private && <LockKeyhole />}
              {scope?.provider === id && scope.project.id === p.id && <Check />}
            </button>
          ))}
          {next && !busy && (
            <button onClick={() => load(next)}>Load more</button>
          )}
          {busy ? (
            <p className="i-line">
              <LoaderCircle className="spin" />
              Connecting…
            </p>
          ) : (
            !matches.length &&
            !error && (
              <p>
                Enter the full {info.projectLabel.toLowerCase()}{" "}
                {apiKey ? "key" : "name"} to open it.
              </p>
            )
          )}
        </div>
      )}
    </>
  );
}
export function Rich({ text }: { text: string }) {
  return (
    <div className="i-prose">
      <Markdown
        components={{
          img: () => null,
          a: ({ children }) => <span>{children}</span>,
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}
export function Labels({ values }: { values: string[] }) {
  return (
    <>
      {values.map((v) => (
        <span className="i-tag" key={v}>
          {v}
        </span>
      ))}
    </>
  );
}
export function IssueIcon({ issue }: { issue: Issue }) {
  return issue.state === "open" ? (
    <CircleDot className="i-open" />
  ) : (
    <CircleCheck className="i-closed" />
  );
}
export function IssueDetail({
  issue,
  scope,
  edit,
  external,
  discussion,
  taskLinks,
  plan,
}: {
  taskLinks: ReactNode;
  plan: () => void;
  issue: Issue;
  scope: Scope;
  edit: (p: Proposal) => void;
  external: (url: string) => void;
  discussion: (c: Comment[]) => void;
}) {
  const [comments, set] = useState<Page<Comment>>({ items: [] }),
    [error, warn] = useState(""),
    [busy, wait] = useState(false);
  const current = useRef(true);
  async function load(cursor?: string) {
    wait(true);
    warn("");
    try {
      const result = await call("comments", { key: issue.key, cursor }, scope);
      if (current.current) {
        const value = {
          ...result,
          items: [...(cursor ? comments.items : []), ...result.items],
        };
        set(value);
        discussion(value.items);
      }
    } catch (e) {
      if (current.current) warn(message(e));
    } finally {
      if (current.current) wait(false);
    }
  }
  useEffect(() => {
    current.current = true;
    discussion([]);
    if (issue.comments) void load();
    return () => {
      current.current = false;
    };
  }, []);
  return (
    <div className="i-detail">
      <div className="i-line i-muted">
        <IssueIcon issue={issue} />
        <b>{issue.display}</b>
        <span>{issue.statusName ?? issue.state}</span>
        <span>·</span>
        <span>@{issue.author}</span>
        <div className="spacer" />
        {taskLinks}
        <button onClick={() => external(issue.url)} title="Open in browser">
          <ExternalLink />
        </button>
      </div>
      <h2>{issue.title}</h2>
      <div className="i-line i-wrap">
        <Labels values={issue.labels} />
        {issue.assignees.map((a) => (
          <span className="i-person" key={a}>
            <UserRound />
            {a}
          </span>
        ))}
      </div>
      <div className="i-actions">
        <button className="i-primary" onClick={plan}>
          <GitBranch />
          Plan issue
        </button>
        <button
          onClick={() => edit({ kind: "update", fields: {}, before: issue })}
        >
          Edit issue
        </button>
        <button
          onClick={() => edit({ kind: "comment", fields: {}, before: issue })}
        >
          <MessageSquare />
          Comment
        </button>
        <button
          onClick={() =>
            edit({
              kind: "update",
              fields: { state: issue.state === "open" ? "closed" : "open" },
              before: issue,
            })
          }
        >
          {issue.state === "open" ? "Close issue" : "Reopen"}
        </button>
      </div>
      {issue.body ? (
        <Rich text={issue.body} />
      ) : (
        <small>No description yet.</small>
      )}
      {comments.items.map((c, i) => (
        <div key={i} className="i-comment">
          <b>@{c.author}</b> <small>{shortTime(c.created)}</small>
          <Rich text={c.text} />
        </div>
      ))}
      {busy && <small>Loading comments…</small>}
      {error && <Note>{error}</Note>}
      {comments.next && (
        <button onClick={() => load(comments.next)}>More comments</button>
      )}
    </div>
  );
}
export function AgentBar({
  placeholder,
  hint,
  ask,
  stop,
  busy,
  available,
  configure,
  disabled,
  quick,
  initial = "",
}: {
  placeholder: string;
  hint: string;
  ask: (text: string) => void;
  stop: () => void;
  busy: boolean;
  available: boolean;
  configure: () => void;
  disabled?: boolean;
  quick?: string[][];
  initial?: string;
}) {
  const [text, set] = useState(initial);
  const box = useRef<HTMLTextAreaElement>(null);
  return (
    <div className="i-agent">
      <div className="i-line">
        <Sparkles />
        <span>{hint}</span>
      </div>
      {quick && (
        <div className="i-actions i-quick">
          {quick.map(([label, value]) => (
            <button
              key={label}
              disabled={busy}
              onClick={() => {
                set(value);
                box.current?.focus();
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!disabled && available && !busy && text.trim()) {
            ask(text.trim());
          }
        }}
      >
        <textarea
          ref={box}
          rows={1}
          aria-label="Ask the agent"
          value={text}
          onChange={(e) => set(e.target.value)}
          placeholder={placeholder}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
        />
        {busy ? (
          <button key="stop" type="button" title="Stop agent" onClick={stop}>
            <Square />
          </button>
        ) : !available ? (
          <button key="configure" type="button" onClick={configure}>
            Connect agent
          </button>
        ) : (
          <button
            className="ask"
            aria-label="Ask agent"
            disabled={disabled || !text.trim()}
          >
            <ArrowUp />
          </button>
        )}
      </form>
    </div>
  );
}
function Tokens({
  name,
  values,
  options,
  change,
}: {
  name: string;
  values: string[];
  options: string[];
  change: (v: string[]) => void;
}) {
  const [input, set] = useState("");
  function add(value: string) {
    const v = value.trim();
    if (v && !values.includes(v)) change([...values, v]);
    set("");
  }
  return (
    <div className="i-tokens">
      <div className="i-line">
        {name === "Labels" ? <Tag /> : <UserRound />}
        {name}
      </div>
      <div className="i-line i-wrap">
        {values.map((v) => (
          <button
            key={v}
            title={"Remove " + v}
            onClick={() => change(values.filter((x) => x !== v))}
          >
            {v}
            <X />
          </button>
        ))}
        <input
          list={"options-" + name}
          aria-label={name}
          value={input}
          placeholder="Add…"
          onChange={(e) => set(e.target.value)}
          onBlur={() => add(input)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add(input);
            }
          }}
        />
        <datalist id={"options-" + name}>
          {options
            .filter((o) => !values.includes(o))
            .map((o) => (
              <option key={o} value={o} />
            ))}
        </datalist>
      </div>
    </div>
  );
}
export function EditorFields({
  proposal,
  change,
  catalog,
  singleAssignee,
}: {
  singleAssignee?: boolean;
  proposal: Proposal;
  change: (p: Proposal) => void;
  catalog: Catalog;
}) {
  const { kind, fields, before } = proposal;
  const values = {
    title: "",
    body: "",
    labels: [] as string[],
    assignees: [] as string[],
    ...(kind === "update" ? before : {}),
    ...fields,
  };
  function patch(f: Partial<Fields>) {
    const merged = { ...fields, ...f };
    change({
      ...proposal,
      fields: kind === "update" ? fieldDiff(before!, merged) : merged,
    });
  }
  return (
    <>
      {kind !== "comment" && (
        <input
          className="i-subject"
          autoFocus
          aria-label="Issue title"
          placeholder="Issue title"
          maxLength={256}
          value={values.title}
          onChange={(e) => patch({ title: e.target.value })}
        />
      )}
      <textarea
        className="i-body"
        autoFocus={kind === "comment"}
        aria-label={kind === "comment" ? "Comment text" : "Issue description"}
        value={values.body}
        onChange={(e) => patch({ body: e.target.value })}
        placeholder={
          kind === "comment"
            ? "Write a comment…"
            : "What should change? Markdown supported."
        }
      />
      {kind !== "comment" && (
        <>
          <Tokens
            name="Labels"
            options={catalog.labels}
            values={values.labels}
            change={(labels) => patch({ labels })}
          />
          <Tokens
            name={singleAssignee ? "Assignee" : "Assignees"}
            options={catalog.assignees}
            values={values.assignees}
            change={(assignees) =>
              patch({
                assignees: singleAssignee ? assignees.slice(-1) : assignees,
              })
            }
          />
          {kind === "update" && (
            <div className="i-line i-status">
              Status
              <select
                aria-label="Status"
                value={values.state}
                onChange={(e) =>
                  patch({ state: e.target.value as Fields["state"] })
                }
              >
                <option value="open">Open</option>
                <option value="closed">Closed</option>
              </select>
            </div>
          )}
        </>
      )}
    </>
  );
}
export function actionLabel(d: Proposal) {
  return d.kind === "create"
    ? "Create issue"
    : d.kind === "comment"
      ? "Comment on " + d.before?.display
      : "Update " + d.before?.display;
}
function value(v: string | string[]) {
  return Array.isArray(v) ? v.join(", ") || "None" : v || "(empty)";
}
export function Preview({ draft: d }: { draft: Draft }) {
  return (
    <div className="i-preview">
      <div className="i-line i-muted">
        <b>{actionLabel(d)}</b>
        {d.before && <span>{d.before.title}</span>}
      </div>
      {Object.entries(d.fields).map(([k, v]) => (
        <div key={k} className="i-diff">
          <small>
            {k === "body"
              ? d.kind === "comment"
                ? "Comment"
                : "Description"
              : k}
          </small>
          {d.kind === "update" && (
            <del>{value(d.before![k as keyof Fields])}</del>
          )}
          <div>{value(v)}</div>
        </div>
      ))}
    </div>
  );
}
export function Matches({
  items,
  link,
  external,
}: {
  items: Issue[];
  link: (i: Issue) => void;
  external: (url: string) => void;
}) {
  if (!items.length) return null;
  return (
    <div className="i-matches">
      <small>Possibly related</small>
      {items.map((i) => (
        <div className="i-line" key={i.id}>
          <button className="truncate" onClick={() => external(i.url)}>
            <ExternalLink />
            <span>
              {i.display} {i.title}
            </span>
          </button>
          <button onClick={() => link(i)}>
            <Link2 />
            Link instead
          </button>
        </div>
      ))}
    </div>
  );
}
