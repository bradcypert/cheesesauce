import { useState, useLayoutEffect, useRef, type ReactNode } from "react";
import {
  House,
  Search,
  RefreshCw,
  Pin,
  PinOff,
  ArrowRight,
  RotateCcw,
  MessageSquare,
  ClipboardList,
  CircleAlert,
  GitPullRequest,
  FilePenLine,
  Activity,
  CirclePause,
  CircleDot,
  FileDiff,
  PanelLeft,
  ExternalLink,
  Check,
  ChevronRight,
  X,
} from "lucide-react";
import type { AuthorTarget } from "../reading/types";
import { Modal, shortTime, message } from "../issues/components";
import type { Item, Incoming, SourceResult } from "./model";
import type { Memory } from "./memory";
const symbols = {
  issue: CircleDot,
  session: MessageSquare,
  plan: ClipboardList,
  error: CircleAlert,
  pull: GitPullRequest,
  draft: FilePenLine,
  run: Activity,
  pause: CirclePause,
  diff: FileDiff,
};
const groups = [
  "Pinned",
  "Needs you",
  "My PRs",
  "Incoming",
  "Running",
  "Queued",
  "Recent",
];
export function find(items: Item[], query: string) {
  const words = query.trim().toLowerCase().split(/\s+/);
  return items.filter((i) => {
    const value = [i.title, i.project, i.keywords, i.reason, i.group]
      .join(" ")
      .toLowerCase();
    return words.every((w) => value.includes(w));
  });
}
type Props = { items: Item[]; open: (item: Item) => void };
export function Switcher({
  items,
  open,
  close,
}: { close: () => void } & Props) {
  const [q, set] = useState(""),
    [cursor, move] = useState<string>();
  const list = find(items, q).slice(0, 60);
  const active = Math.max(
    0,
    list.findIndex((i) => i.id === cursor),
  );
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() =>
      document.querySelector<HTMLInputElement>(".w-switch input")?.focus(),
    );
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <Modal title="Find work" narrow close={close}>
      <div className="w-switch">
        <label>
          <Search />
          <input
            autoFocus
            aria-label="Find work"
            placeholder="Project, title, issue or PR"
            value={q}
            onChange={(e) => {
              set(e.target.value);
              move(undefined);
            }}
            onKeyDown={(e) => {
              if (!list.length) return;
              if (e.key === "Enter") {
                e.preventDefault();
                open(list[active]);
              }
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const target =
                  (active + (e.key === "ArrowUp" ? -1 : 1) + list.length) %
                  list.length;
                move(list[target].id);
                document
                  .getElementById("result-" + target)
                  ?.scrollIntoView({ block: "nearest" });
              }
            }}
          />
        </label>
        <div className="w-results">
          {list.map((i, n) => {
            const Icon = symbols[i.icon];
            return (
              <button
                id={"result-" + n}
                key={i.id}
                className={n === active ? "chosen" : ""}
                onClick={() => open(i)}
              >
                <Icon />
                <span>
                  {i.title}
                  <small>
                    {i.project} · {i.reason} <Elapsed since={i.started} />
                  </small>
                </span>
                <ChevronRight />
              </button>
            );
          })}
          {!list.length && <p>No matching work in your projects.</p>}
        </div>
      </div>
    </Modal>
  );
}
export function WorkspaceNav({
  home,
  search,
  active,
  count,
}: {
  active: boolean;
  count: number;
  home: () => void;
  search: () => void;
}) {
  const mod = navigator.platform.includes("Mac") ? "⌘" : "Ctrl";
  return (
    <div className="w-nav">
      <button
        aria-label="Home"
        className={active ? "chosen" : ""}
        onClick={home}
      >
        <House />
        Home{count > 0 && <span title="Incoming">{count}</span>}
        <kbd>{mod} ⇧ H</kbd>
      </button>
      <button onClick={search} aria-label="Find work">
        <Search />
        Find work<kbd>{mod} K</kbd>
      </button>
    </div>
  );
}
export function Elapsed({ since }: { since?: number }) {
  const [, tick] = useState(0);
  useLayoutEffect(() => {
    if (!since) return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [since]);
  if (!since) return null;
  const s = Math.max(0, Math.floor((Date.now() - since) / 1000));
  return (
    <time className="activity-time" title={new Date(since).toLocaleString()}>
      {Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}
    </time>
  );
}
function meta(i: Item) {
  return i.reason + (i.group === "Recent" ? " · " + shortTime(i.updated) : "");
}
export function Home({
  items,
  open,
  book,
  toggle,
  refresh,
  changeTeams,
  busy,
  sources,
  last,
  error,
  quick,
  seen,
  ack,
  external,
  review,
  openTask,
  fromUrl,
  preview,
  close,
}: Props & {
  book: Memory;
  toggle: () => void;
  refresh: () => void;
  changeTeams: (enabled: boolean) => void;
  busy: boolean;
  sources: SourceResult[];
  last?: string;
  error: string;
  quick: ReactNode;
  seen: Record<string, string>;
  ack: (r: Incoming) => void;
  external: (r: Incoming) => void;
  review: (r: Incoming, focus?: AuthorTarget) => void;
  openTask: (id: string) => void;
  fromUrl: (url: string) => Promise<void>;
  preview?: Item;
  close: () => void;
}) {
  const [paste, setPaste] = useState(false),
    [url, setUrl] = useState(""),
    [problem, setProblem] = useState(""),
    [resolving, setResolving] = useState(false);
  const [project, pick] = useState(() => book.get("project", "")),
    [pins, pin] = useState<string[]>(() => book.get("pins", [])),
    [q, search] = useState(() => book.get("query", "")),
    [team, teams] = useState(() => book.get("teams", false));
  const scroll = useRef<HTMLDivElement>(null);
  const projects = new Map(
    items.flatMap(
      (i) =>
        i.relatedProjects?.map((p) => [p.id, p.name] as const) ?? [
          [i.projectId, i.project] as const,
        ],
    ),
  );
  const visible = find(
    items.filter(
      (i) =>
        (!project ||
          project === i.projectId ||
          i.relatedProjects?.some((p) => p.id === project)) &&
        (team || !i.source?.team),
    ),
    q,
  );
  const resume = visible.find((i) => i.id === last);
  const activePins = new Set(pins);
  const restoredFocus = useRef(false);
  const updated = sources.flatMap((s) => (s.checked ? [s.checked] : []));
  useLayoutEffect(() => {
    if (restoredFocus.current) return;
    const el = scroll.current!;
    if (
      document.activeElement !== document.body &&
      document.activeElement !== el &&
      !document.activeElement?.closest("aside")
    )
      return;
    const pos = book.get("scroll", 0);
    el.scrollTop = pos;
    const id = book.get("focus", "");
    const row = Array.from(
      el.querySelectorAll<HTMLElement>("[data-item]"),
    ).find((e) => e.dataset.item === id);
    if (row) {
      restoredFocus.current = true;
      row.focus({ preventScroll: true });
      if (
        row.getBoundingClientRect().bottom >
          el.getBoundingClientRect().bottom ||
        row.getBoundingClientRect().top < el.getBoundingClientRect().top
      )
        row.scrollIntoView({ block: "nearest" });
    }
  }, [book, items.length]);
  function enter(i: Item) {
    book.put("focus", i.id);
    book.put("scroll", scroll.current?.scrollTop);
    open(i);
  }
  function render(i: Item) {
    const Icon = symbols[i.icon],
      pinned = activePins.has(i.id);
    return (
      <div
        className={"w-entry" + (i.source?.authored ? " w-authored" : "")}
        key={i.id}
      >
        {i.source?.authored ? (
          <MyPull
            row={i.source}
            title={() => enter(i)}
            review={(focus) => {
              book.put("focus", i.id);
              review(i.source!, focus);
            }}
            openTask={openTask}
          />
        ) : (
          <button
            data-item={i.id}
            className={"w-item w-" + i.icon}
            onClick={() => enter(i)}
          >
            <Icon />
            <span>
              <strong>{i.title}</strong>
              <small title={i.latest}>
                {meta(i)} {i.agent && " · " + i.agent}{" "}
                <Elapsed since={i.started} /> {i.latest && " · " + i.latest}
              </small>
            </span>
            <span className="w-project" title={i.project}>
              {i.project}
            </span>
            <span className="w-action">
              {i.action}
              <ChevronRight />
            </span>
          </button>
        )}
        {i.linked
          ?.filter((r) => r.authored)
          .map((r) => (
            <button
              key={r.id}
              className="g-launch"
              title={r.title}
              onClick={() => review(r, "Overview")}
            >
              {r.display} · {r.authored!.failed.length} failed ·{" "}
              {r.authored!.unanswered} unanswered
            </button>
          ))}
        {!i.source?.authored &&
          i.source?.kind === "review" &&
          i.source.scope?.provider === "github" && (
            <button className="g-launch" onClick={() => review(i.source!)}>
              Review PR
            </button>
          )}
        {[i.source, ...(i.linked ?? [])].map((r) =>
          r?.kind === "assignment" ? (
            <button
              className="w-pin"
              key={r.id}
              aria-label={
                (seen[r.id] === r.version
                  ? "Mark unseen "
                  : "Mark seen locally ") + r.display
              }
              title={
                seen[r.id] === r.version ? "Mark unseen" : "Mark seen locally"
              }
              onClick={() => ack(r)}
            >
              <Check />
            </button>
          ) : null,
        )}
        <button
          aria-label={(pinned ? "Unpin " : "Pin ") + i.title}
          title={pinned ? "Unpin" : "Pin to Home"}
          className={"w-pin " + (pinned ? "on" : "")}
          onClick={() => {
            const next = pinned
              ? pins.filter((k) => k !== i.id)
              : [i.id, ...pins];
            pin(next);
            book.put("pins", next);
          }}
        >
          {pinned ? <PinOff /> : <Pin />}
        </button>
      </div>
    );
  }
  const reset = () => {
    pick("");
    search("");
    book.put("project", "");
    book.put("query", "");
  };
  return (
    <div
      className="w-page"
      ref={scroll}
      onScroll={(e) => book.put("scroll", e.currentTarget.scrollTop)}
    >
      <div className="w-inner">
        <div className="w-head">
          <button aria-label="Toggle sidebar" onClick={toggle}>
            <PanelLeft />
          </button>
          <h1>Home</h1>
          <div className="spacer" />
          <small role="status">
            {busy
              ? "Checking sources…"
              : updated.length
                ? "Checked " + shortTime(Math.min(...updated))
                : "Local work"}
          </small>
          <button className="w-open-pr" onClick={() => setPaste(true)}>
            <GitPullRequest />
            Open my PR
          </button>
          <button className="w-refresh" disabled={busy} onClick={refresh}>
            <RefreshCw className={busy ? "spin" : ""} />
            Refresh
          </button>
        </div>
        <div className="w-filters">
          <label>
            <Search />
            <input
              placeholder="Filter work"
              aria-label="Filter work"
              value={q}
              onChange={(e) => {
                search(e.target.value);
                book.put("query", e.target.value);
              }}
            />
          </label>
          <select
            aria-label="Filter by project"
            value={project}
            onChange={(e) => {
              pick(e.target.value);
              book.put("project", e.target.value);
            }}
          >
            <option value="">All projects</option>
            {project && !projects.has(project) && (
              <option value={project}>Saved project</option>
            )}
            {[...projects]
              .sort((a, b) => a[1].localeCompare(b[1]))
              .map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
          </select>
          {sources.some((s) => s.supportsTeamReviews) && (
            <label>
              <input
                type="checkbox"
                disabled={busy}
                checked={team}
                onChange={(e) => {
                  teams(e.target.checked);
                  changeTeams(e.target.checked);
                }}
              />
              Team reviews
            </label>
          )}
        </div>
        {error && (
          <p className="w-warning" role="alert">
            {error}
          </p>
        )}
        {!!sources.length && (
          <details className="w-health">
            <summary>
              {sources.some((s) => s.warning || s.partial)
                ? "Some sources need attention"
                : sources.some((s) => s.limited)
                  ? "Connected sources · Showing recent results"
                  : "Connected sources"}
            </summary>
            {sources.map((s) => (
              <p key={s.name}>
                {s.name}
                {s.checked && " · " + shortTime(s.checked)}
                {" · " +
                  s.rows.length +
                  (s.rows.length === 1 ? " item" : " items")}
                {s.limited &&
                  " · Showing the most recently updated results. More are available in the tracker."}
                {s.warning
                  ? " · " + s.warning
                  : s.partial
                    ? " · Partial results"
                    : ""}
              </p>
            ))}
          </details>
        )}
        {resume && !q && (
          <div className="w-resume">
            <div>
              <small>
                <RotateCcw />
                Continue · {resume.project}
              </small>
              <h2>{resume.title}</h2>
              <p>{meta(resume)}</p>
            </div>
            <button className="i-primary" onClick={() => enter(resume)}>
              Continue
              <ArrowRight />
            </button>
          </div>
        )}
        {!visible.length && (
          <div className="w-empty">
            <House />
            <h2>{project || q ? "No matches" : "Your workspace is ready"}</h2>
            {project || q ? (
              <button onClick={reset}>Clear filters</button>
            ) : (
              <>
                <p>
                  Start a conversation, plan local work, or connect a tracker in
                  Issues.
                </p>
                <div>{quick}</div>
              </>
            )}
          </div>
        )}
        {groups.map((g) => {
          const list = visible
            .filter(
              (i) =>
                (activePins.has(i.id) ? "Pinned" : i.group) === g &&
                (i !== resume || g !== "Recent" || q),
            )
            .sort((a, b) =>
              g === "Pinned"
                ? pins.indexOf(a.id) - pins.indexOf(b.id)
                : a.priority - b.priority ||
                  b.updated - a.updated ||
                  a.id.localeCompare(b.id),
            );
          return list.length ? (
            <div className="w-group" key={g}>
              <h2>
                {g} <small>{list.length}</small>
                {g === "Incoming" && <span>Assignments and reviews</span>}
              </h2>
              {list.map(render)}
            </div>
          ) : null;
        })}
      </div>
      {paste && (
        <Modal narrow title="Open my PR" close={() => setPaste(false)}>
          <form
            className="i-scroll w-paste"
            onSubmit={async (e) => {
              e.preventDefault();
              if (resolving) return;
              setResolving(true);
              setProblem("");
              try {
                await fromUrl(url);
              } catch (e) {
                setProblem(message(e));
              } finally {
                setResolving(false);
              }
            }}
          >
            <label>
              GitHub pull request URL
              <input
                autoFocus
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://github.com/owner/repo/pull/123"
              />
            </label>
            {problem && (
              <p className="w-warning" role="alert">
                {problem}
              </p>
            )}
            <button className="i-primary" disabled={resolving || !url.trim()}>
              {resolving ? "Checking access…" : "Open pull request"}
            </button>
          </form>
        </Modal>
      )}
      {preview && (
        <Modal narrow title={preview.title} close={close}>
          <div className="i-scroll w-preview">
            <p>{preview.project}</p>
            {[preview.source, ...(preview.linked ?? [])].map(
              (r) =>
                r && (
                  <div key={r.id}>
                    <h3>
                      {r.provider} · {r.display}
                    </h3>
                    <p>{r.reason ?? preview.reason}</p>
                    {r.details && <p>{r.details}</p>}
                    {r.kind === "notification" && (
                      <p>
                        Linear reported a review request. Check the current
                        status in Linear.
                      </p>
                    )}
                    <div className="i-line">
                      {r.kind === "review" &&
                        r.scope?.provider === "github" && (
                          <button
                            className="i-primary"
                            onClick={() => review(r)}
                          >
                            Review PR
                          </button>
                        )}
                      {r.url && (
                        <button
                          className="i-primary"
                          onClick={() => external(r)}
                        >
                          <ExternalLink />
                          Open in {r.provider}
                        </button>
                      )}
                      <button onClick={() => ack(r)}>
                        <Check />
                        {seen[r.id] === r.version
                          ? "Mark unseen"
                          : "Mark seen locally"}
                      </button>
                    </div>
                  </div>
                ),
            )}
            {error && <p role="alert">{error}</p>}
            <button onClick={close}>
              <X />
              Close preview
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function MyPull({
  row,
  title,
  review,
  openTask,
}: {
  row: Incoming;
  title: () => void;
  review: (focus: AuthorTarget) => void;
  openTask: (id: string) => void;
}) {
  const a = row.authored!;
  return (
    <div className="w-own">
      <button className="w-own-title" data-item={row.id} onClick={title}>
        <GitPullRequest />
        <strong>{row.title}</strong>
        <small>
          {row.project} #{row.display.split("#")[1]}
          {a.draft ? " · Draft" : ""}
        </small>
      </button>
      <div className="w-signals">
        {a.pendingReply && (
          <button className="ask" onClick={() => review("Threads")}>
            Reply unconfirmed
          </button>
        )}
        {a.failed.length > 0 && (
          <button className="bad" onClick={() => review("Checks")}>
            <CircleAlert />
            {a.failed[0]} failed
            {a.failed.length > 1 ? " +" + (a.failed.length - 1) : ""}
          </button>
        )}
        {a.blockers.map((b) => (
          <button key={b} className="bad" onClick={() => review("Overview")}>
            {b}
          </button>
        ))}
        {a.review && (
          <button onClick={() => review("Overview")}>{a.review}</button>
        )}
        {a.unanswered > 0 && (
          <button className="ask" onClick={() => review("Threads")}>
            <MessageSquare />
            {a.unanswered} unanswered
          </button>
        )}
        {a.running > 0 && (
          <button onClick={() => review("Checks")}>{a.running} running</button>
        )}
        {a.waiting > 0 && (
          <button onClick={() => review("Waiting")}>
            {a.waiting} waiting for review
          </button>
        )}
        {a.warnings.length > 0 && (
          <button
            className="ask"
            title={a.warnings.join(" ")}
            onClick={() => review("Overview")}
          >
            {a.warnings[0]}
          </button>
        )}
        {!a.running && !a.failed.length && !a.warnings.length && (
          <button className="ok" onClick={() => review("Checks")}>
            <Check />
            No failing checks
          </button>
        )}
        {row.task && (
          <button onClick={() => openTask(row.task!)}>
            Open task <ChevronRight />
          </button>
        )}
      </div>
    </div>
  );
}
