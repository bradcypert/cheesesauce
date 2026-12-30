import { StorageButton } from "../archive/Storage";
import { SchedulesButton, Missed } from "../schedules/view";
import { LibraryButton } from "../memory/view";
import { useRowMenu } from "../design/Desktop";
import { Mascot } from "../art";
import { Button, Modal, Note } from "../design/Controls";
import { useState, useLayoutEffect, useRef, type ReactNode } from "react";
import {
  House,
  Search,
  RefreshCw,
  Pin,
  PinOff,
  RotateCcw,
  Eye,
  ChevronDown,
  CircleCheck,
  ListFilter,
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
import { shortTime, message } from "../issues/components";
import type { Item, Incoming, SourceResult } from "./model";
import { Horizon } from "./Horizon";
import { QuickLook, type LocalRecords } from "./QuickLook";
import { outline } from "./outline";
import type { Memory } from "./memory";
export const symbols = {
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
export function WorkspaceNav({
  home,
  search,
  active,
}: {
  active: boolean;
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
        Home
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
  return (
    i.reason +
    (i.scheduled ? " · " + i.scheduled : "") +
    (i.group === "Recent" ? " · " + shortTime(i.updated) : "")
  );
}
export function Home({
  archived = [],
  records,
  items,
  open,
  page,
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
  archived?: Item[];
  records: LocalRecords;
  page?: ReturnType<typeof import("./ProjectRail").sectionPage>;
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
  const [history, showHistory] = useState(false);
  if (history) items = archived;
  const prefix = page ? page.key + ":" : "";
  const [project, pick] = useState(() => (page ? "" : book.get("project", ""))),
    [pins, pin] = useState<string[]>(() => book.get("pins", [])),
    [q, search] = useState(() => book.get(prefix + "query", "")),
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
  const resume = history ? undefined : visible.find((i) => i.id === last);
  const activePins = new Set(pins);
  const [collapsed, fold] = useState<string[]>(() =>
    book.get(prefix + "collapsed", []),
  );
  const [peek, inspect] = useState<string>();
  const filter = useRef<HTMLInputElement>(null);
  const grouped = outline(
    visible,
    history ? [] : pins,
    q ? [] : collapsed,
    resume?.id,
  );
  const ordered = grouped.flatMap((g) => (g.folded ? [] : g.list));
  const at = peek ? ordered.findIndex((i) => i.id === peek) : -1;
  const scenic = !page || page.section === "Overview";
  function rows() {
    return Array.from(
      scroll.current?.querySelectorAll<HTMLButtonElement>("[data-item]") ?? [],
    );
  }
  function focusItem(id: string) {
    const button = rows().find((b) => b.dataset.item === id);
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: "nearest" });
  }
  function closeLook() {
    inspect(undefined);
    if (peek) requestAnimationFrame(() => focusItem(peek));
  }
  function query(text: string) {
    search(text);
    book.put(prefix + "query", text);
  }
  useLayoutEffect(() => {
    if (peek && at < 0) inspect(undefined);
  }, [peek, at]);
  useLayoutEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        e.isComposing ||
        e.defaultPrevented ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        document.querySelector('dialog[open],[role="dialog"]') ||
        !scroll.current?.offsetWidth ||
        (e.target instanceof HTMLElement &&
          (e.target.isContentEditable ||
            e.target.closest("input,textarea,select")))
      )
        return;
      if (e.key === "/") {
        e.preventDefault();
        filter.current?.focus();
        filter.current?.select();
      }
    }
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, []);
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
    const pos = book.get(prefix + "scroll", 0);
    el.scrollTop = pos;
    const id = book.get(prefix + "focus", "");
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
    book.put(prefix + "focus", i.id);
    book.put(prefix + "scroll", scroll.current?.scrollTop);
    open(i);
  }
  const actions = useRowMenu();
  function render(i: Item) {
    const Icon = symbols[i.icon],
      pinned = activePins.has(i.id);
    function togglePin() {
      const next = pinned ? pins.filter((k) => k !== i.id) : [i.id, ...pins];
      pin(next);
      book.put("pins", next);
    }
    return (
      <div
        {...actions.handlers([
          { name: "Open", run: () => enter(i) },
          { name: "Quick look", run: () => inspect(i.id) },
          ...(history
            ? []
            : [{ name: pinned ? "Unpin" : "Pin to Home", run: togglePin }]),
          {
            name: "Copy title",
            run: () => void navigator.clipboard.writeText(i.title),
          },
        ])}
        className={
          "w-entry" +
          (i.source?.authored ? " w-authored" : "") +
          (i === resume && !q ? " is-resume" : "")
        }
        onKeyDown={(e) => {
          if (
            !(e.target instanceof HTMLElement) ||
            !e.target.dataset.item ||
            e.altKey ||
            e.ctrlKey ||
            e.metaKey
          )
            return;
          const n = ordered.indexOf(i);
          if (e.key === " ") {
            e.preventDefault();
            if (!e.repeat) inspect(i.id);
          }
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const next = ordered[n + (e.key === "ArrowDown" ? 1 : -1)];
            if (next) focusItem(next.id);
            else if (!n && e.key === "ArrowUp") filter.current?.focus();
          }
        }}
        key={i.id}
      >
        {i.source?.authored ? (
          <MyPull
            row={i.source}
            title={() => enter(i)}
            review={(focus) => {
              book.put(prefix + "focus", i.id);
              review(i.source!, focus);
            }}
            openTask={openTask}
          />
        ) : (
          <button
            aria-keyshortcuts="Space"
            data-item={i.id}
            className={"w-item w-" + i.icon}
            onClick={() => enter(i)}
          >
            <Icon />
            <span>
              <strong>{i.title}</strong>
              <small title={[i.agent, i.latest].filter(Boolean).join(" · ")}>
                {meta(i)} <Elapsed since={i.started} />{" "}
                {i.latest && " · " + i.latest}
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
        {i === resume && !q && (
          <button
            className="w-continue"
            aria-label="Continue"
            title={"Continue " + i.title}
            onClick={() => enter(i)}
          >
            <RotateCcw />
            Resume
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
          className="w-peek"
          aria-label={"Preview " + i.title}
          title="Quick look (Space)"
          onClick={() => inspect(i.id)}
        >
          <Eye />
        </button>
        {!history && (
          <button
            aria-label={(pinned ? "Unpin " : "Pin ") + i.title}
            title={pinned ? "Unpin" : "Pin to Home"}
            className={"w-pin " + (pinned ? "on" : "")}
            onClick={togglePin}
          >
            {pinned ? <PinOff /> : <Pin />}
          </button>
        )}
      </div>
    );
  }
  const reset = () => {
    pick("");
    query("");
    if (!page) book.put("project", "");
  };
  return (
    <div
      className={page?.scoped ? "w-page project-page" : "w-page"}
      ref={scroll}
      onScroll={(e) => book.put(prefix + "scroll", e.currentTarget.scrollTop)}
    >
      {actions.menu}
      <div className="w-inner">
        <div className={scenic ? "w-head scenic" : "w-head"}>
          {scenic && <Horizon project={page?.projectId} />}
          <button aria-label="Toggle sidebar" onClick={toggle}>
            <PanelLeft />
          </button>
          <div className="page-heading">
            <h1>{page?.title ?? "Home"}</h1>
            <small>{page?.subtitle ?? "Across all projects"}</small>
          </div>
          <div className="spacer" />
        </div>
        <div className="w-filters">
          <label>
            <Search />
            <input
              ref={filter}
              aria-keyshortcuts="/"
              placeholder="Filter work"
              aria-label="Filter work"
              value={q}
              onChange={(e) => query(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Escape") {
                  e.stopPropagation();
                  if (q) query("");
                  else e.currentTarget.blur();
                } else if (
                  ordered.length &&
                  (e.key === "ArrowDown" || e.key === "Enter")
                ) {
                  e.preventDefault();
                  if (e.key === "ArrowDown") focusItem(ordered[0].id);
                  else enter(ordered[0]);
                }
              }}
            />
            {q ? (
              <button
                aria-label="Clear search"
                onClick={() => {
                  query("");
                  filter.current?.focus();
                }}
              >
                <X />
              </button>
            ) : (
              <kbd>/</kbd>
            )}
          </label>
          {page?.section === "Tasks" && (
            <>
              <button
                aria-pressed={history}
                onClick={() => showHistory((old) => !old)}
              >
                Archived ({archived.length})
              </button>
              <StorageButton project={page.projectId} />
            </>
          )}
          {page?.section === "Overview" && page.projectId && (
            <>
              <StorageButton project={page.projectId} />
              <SchedulesButton project={page.projectId} />
              <LibraryButton id={page.projectId} />
            </>
          )}
          {!page && (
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
          )}
          {page?.tools}
          {(!page || page.section === "Pull requests") && (
            <button className="w-open-pr" onClick={() => setPaste(true)}>
              <GitPullRequest />
              Open my PR
            </button>
          )}
        </div>
        {error && (
          <div className="w-warning">
            <Note tone="danger">{error}</Note>
          </div>
        )}
        {(!page || page.section === "Overview") && (
          <Missed project={page?.projectId} />
        )}
        <div className="w-sync">
          {!!sources.length &&
            (!page ||
              ["Overview", "Issues", "Pull requests"].includes(
                page.section,
              )) && (
              <details className="w-health">
                <summary>
                  {sources.some((s) => s.warning || s.partial) ? (
                    <CircleAlert className="attention" />
                  ) : (
                    <CircleCheck />
                  )}
                  <span>
                    {sources.some((s) => s.warning || s.partial)
                      ? "Some sources need attention"
                      : sources.some((s) => s.limited)
                        ? "Connected sources · Showing recent results"
                        : "Connected sources"}
                  </span>
                  <ChevronDown />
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
          <small role="status">
            {busy
              ? "Checking sources…"
              : updated.length
                ? "Checked " + shortTime(Math.min(...updated))
                : "Local work"}
          </small>
          <button className="w-refresh" disabled={busy} onClick={refresh}>
            <RefreshCw className={busy ? "spin" : ""} />
            Refresh
          </button>
          {(!page || ["Overview", "Pull requests"].includes(page.section)) &&
            sources.some((s) => s.supportsTeamReviews) && (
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
        {!visible.length && (
          <div className="w-empty">
            {q || project ? <ListFilter /> : <Mascot mood="empty" />}
            <h2>
              {project || q
                ? "No matches"
                : history
                  ? "No archived tasks"
                  : (page?.empty ?? "Your workspace is ready")}
            </h2>
            {project || q ? (
              <button onClick={reset}>Clear filters</button>
            ) : page ? (
              <p>
                {history
                  ? "Archive a finished review to keep its history here."
                  : page.hint}
              </p>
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
        {grouped.map(({ name: g, list, folded }) => (
          <section className="w-group" key={g}>
            <h2>
              <button
                disabled={!!q}
                aria-expanded={!folded}
                onClick={() => {
                  const next = folded
                    ? collapsed.filter((c) => c !== g)
                    : [...collapsed, g];
                  fold(next);
                  book.put(prefix + "collapsed", next);
                }}
              >
                <ChevronDown />
                {g} <small>{list.length}</small>
              </button>
              {g === "Incoming" ? (
                <span>Assignments and reviews</span>
              ) : (
                !folded &&
                ordered[0] === list[0] && (
                  <span className="look-hint">
                    <kbd>Space</kbd> Quick look
                  </span>
                )
              )}
            </h2>
            {!folded && list.map(render)}
          </section>
        ))}
      </div>
      {at >= 0 && (
        <QuickLook
          records={records}
          list={ordered}
          index={at}
          choose={inspect}
          close={closeLook}
          open={(i) => {
            inspect(undefined);
            enter(i);
          }}
        />
      )}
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
              <div className="w-warning">
                <Note tone="danger">{problem}</Note>
              </div>
            )}
            <Button disabled={resolving || !url.trim()}>
              {resolving ? "Checking access…" : "Open pull request"}
            </Button>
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
                          <Button onClick={() => review(r)}>Review PR</Button>
                        )}
                      {r.url && (
                        <Button onClick={() => external(r)}>
                          <ExternalLink />
                          Open in {r.provider}
                        </Button>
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
            {error && <Note tone="danger">{error}</Note>}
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
