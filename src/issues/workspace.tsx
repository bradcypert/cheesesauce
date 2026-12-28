import { issueContext } from "./context";
import { ContextPreview } from "../design/ContextPreview";
import { Resize } from "../design/Resize";
import { Button, Modal, Note, Toast } from "../design/Controls";
import { InboxList, DraftList, ready, title } from "./lists";
import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  CircleDot,
  ClipboardList,
  ExternalLink,
  Inbox,
  Link2,
  LoaderCircle,
  LockKeyhole,
  MessageSquare,
  PanelLeft,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  actionLabel,
  AgentBar,
  call,
  EditorFields,
  IssueDetail,
  IssueIcon,
  Matches,
  message,
  Preview,
  ProjectPicker,
  Rich,
} from "./components";
import {
  editable,
  pending,
  sameScope,
  type AgentRequest,
  type Catalog,
  type Comment,
  type DeskState,
  type Draft,
  type Issue,
  type Page,
  type Proposal,
  type Query,
  type Reference,
  type Scope,
  type Source,
} from "./types";

export type Intent = {
  resume?: boolean;
  standalone?: boolean;
  pickTracker?: boolean;
  destination?: DeskState;
  key?: string;
  type: "inbox" | "create" | "drafts" | "ask";
  source?: Source;
  text?: string;
  draftId?: string;
  update?: { scope: Scope; proposal: Proposal };
};
type Tab = "Inbox" | "Drafts" | "Activity";
type Editing = { proposal: Proposal; draft?: Draft; seed?: string };
type Props = {
  draftRefresh: number;
  fromHome: boolean;
  unavailable: () => void;
  invalidate: () => void;
  book: import("../workspace/memory").Memory;
  backlog: (scope: Scope, selected: Issue[]) => ReactNode;
  taskLinks: (scope: Scope, issue: Issue) => ReactNode;
  backLabel?: string;
  active: boolean;
  suspended: boolean;
  intent?: Intent;
  activate: (b: boolean, scope?: Scope) => void;
  toggle: () => void;
  agent?: { provider: string; model: string; name: string; plan: string };
  configure: () => void;
  status: (d: Draft[]) => void;
  origin: (s: Source) => void;
};
const initialQuery: Query = { state: "open", text: "", mine: false };
const empty: Catalog = { labels: [], assignees: [] };
const ref = (d: Draft): Reference => ({ id: d.id, revision: d.revision });
const blank = (source?: Source): Proposal => ({
  kind: "create",
  fields: {},
  source,
});
function Destination({ scope }: { scope: Scope }) {
  return (
    <div className="i-destination">
      {scope.project.private ? <LockKeyhole /> : <ExternalLink />}
      <b>{scope.project.name}</b> ·{" "}
      {scope.project.visibility ??
        (scope.project.private ? "Private" : "Public")}{" "}
      · @{scope.user.name}
    </div>
  );
}

export function IssueWorkspace({
  draftRefresh,
  book,
  fromHome,
  unavailable,
  invalidate,
  taskLinks,
  backlog,
  backLabel,
  active,
  suspended,
  intent,
  activate,
  toggle,
  agent,
  configure,
  status,
  origin,
}: Props) {
  const [state, setState] = useState<DeskState>({ providers: [], drafts: [] });
  const { scope, drafts } = state;
  const info = state.providers.find((t) => t.id === scope?.provider);
  const [tab, tabTo] = useState<Tab>("Inbox"),
    [query, setQuery] = useState<Query>(initialQuery);
  const [page, setPage] = useState<Page<Issue>>({ items: [] }),
    [catalog, options] = useState(empty);
  const [comments, discussion] = useState<Comment[]>([]);
  const [picked, pick] = useState<string[]>([]),
    [focus, inspect] = useState(""),
    [checked, check] = useState<string[]>([]),
    [current, view] = useState("");
  const [pendingIntent, defer] = useState<Intent>();
  const [editing, edit] = useState<Editing>(),
    [confirmation, review] = useState<Draft[]>(),
    [picker, choose] = useState(false);
  const [loading, load] = useState(false),
    [working, work] = useState(false),
    [publishing, publish] = useState(false),
    [saving, saveBusy] = useState(false);
  const [error, warn] = useState(""),
    [summary, report] = useState(""),
    [toast, tell] = useState("");
  const [matches, related] = useState<Issue[]>([]),
    [confirmLink, linkTo] = useState<Issue>();
  const [prompt, seed] = useState(""),
    [context, contextFrom] = useState<Source>();
  const [uncertainKey, resolveKey] = useState("");
  const [matching, searching] = useState(false),
    [searched, didSearch] = useState(false);
  const [verifyRetry, retry] = useState(false);
  const [checkingAccess, setCheckingAccess] = useState(false);

  const [unsaved, restore] = useState<Editing>();
  const [triage, setTriage] = useState(false);
  const [undo, undoable] = useState<Proposal>();
  const [refresh, refreshNow] = useState(0);
  const loadedPage = useRef("");
  const request = useRef(0),
    last = useRef<Intent>(undefined);
  const locked = working || publishing || saving;
  const queued = drafts.filter(pending),
    records =
      tab === "Drafts"
        ? queued
        : drafts
            .filter((d) => !pending(d))
            .sort((a, b) => b.updated - a.updated);
  const issue = page.items.find((i) => i.id === focus) ?? page.items[0];
  const item = records.find((d) => d.id === current) ?? records[0];
  const selected = queued.filter((d) => checked.includes(d.id) && ready(d));
  const selectedIssues = picked.length
    ? page.items.filter((i) => picked.includes(i.id))
    : issue
      ? [issue]
      : [];
  const trigger = (d: DeskState) => {
    if (scope && !sameScope(scope, d.scope)) {
      // Keep a new, unsaved issue when its author chooses another destination.
      if (!d.scope || editing?.draft || editing?.proposal.before)
        edit(undefined);
      review(undefined);
      linkTo(undefined);
      restore(undefined);
      undoable(undefined);
      related([]);
      didSearch(false);
      setPage({ items: [] });
      discussion([]);
      options(empty);
      report("");
      seed("");
      contextFrom(undefined);
      pick([]);
      check([]);
      setQuery(initialQuery);
    }
    setState(d);
    status(d.drafts);
  };
  async function sync() {
    const next = await call("state", undefined);
    trigger(next);
    if (!sameScope(next.scope, scope))
      throw Error(
        "Project access changed. Reconnect to check your saved drafts.",
      );
    return next;
  }
  useEffect(() => {
    let current = true;
    const savedScope = book.get<Scope | undefined>("issueScope", undefined);
    const reopen =
      savedScope &&
      book.get<{ kind: string }>("view", { kind: "" }).kind === "issues";
    const initial = reopen
      ? call(
          "connect",
          { provider: savedScope.provider, project: savedScope.project.name },
          savedScope,
        )
      : call("state", undefined);
    void initial
      .then((next) => {
        if (!current) return;
        trigger(next);
        if (!next.scope) return;
        const saved = book.get<
          { tab: Tab; query: Query; focus: string; current: string } | undefined
        >("desk:" + JSON.stringify(next.scope), undefined);
        if (saved) {
          tabTo(saved.tab);
          setQuery(saved.query);
          inspect(saved.focus);
          view(saved.current);
        }
      })
      .catch(async (e) => {
        if (!current) return;
        if (!reopen) {
          warn(message(e));
          return;
        }
        const original = await call("state", undefined).catch(() => undefined);
        if (!current) return;
        trigger({ providers: original?.providers ?? [], drafts: [] });
        unavailable();
      });
    return () => {
      current = false;
    };
  }, []);
  function navigate(t: Tab, next = scope) {
    tabTo(t);
    warn("");
    view("");
    resolveKey("");
    activate(true, next);
  }
  useEffect(() => {
    if (!intent || !state.providers.length || intent === last.current) return;
    last.current = intent;
    if (locked || editing || confirmation) return;
    warn("");
    tell("");
    if (intent.pickTracker) {
      defer(intent);
      choose(true);
      return;
    }
    if (intent.destination) {
      if (!sameScope(scope, intent.destination.scope)) {
        restore(undefined);
        options(empty);
        setPage({ items: [] });
        discussion([]);
        report("");
        undoable(undefined);
      }
      trigger(intent.destination);
      const prior = intent.resume
        ? book.get<
            | { tab: Tab; query: Query; focus: string; current: string }
            | undefined
          >("desk:" + JSON.stringify(intent.destination.scope), undefined)
        : undefined;
      if (intent.type === "create") {
        edit({ proposal: blank(intent.source), seed: intent.text });
        return;
      }
      setQuery(
        prior?.query ?? {
          ...initialQuery,
          text: intent.key ?? "",
          state: intent.key ? "all" : "open",
        },
      );
      navigate(
        intent.draftId || intent.type === "drafts"
          ? "Drafts"
          : intent.type === "ask"
            ? "Inbox"
            : (prior?.tab ?? "Inbox"),
        intent.destination.scope,
      );
      view(intent.draftId ?? prior?.current ?? "");
      seed(intent.text ?? "");
      contextFrom(intent.source);
      pick([]);
      check([]);
      inspect(prior?.focus ?? "");
      return;
    }
    if (intent.update) {
      if (sameScope(intent.update.scope, scope))
        edit({ proposal: intent.update.proposal });
      else tell("Select the original issue destination to draft a PR update.");
      return;
    }
    if (intent.type === "create") {
      const source =
        active && !intent.standalone && tab === "Inbox"
          ? { ...intent.source, issue }
          : intent.source;
      edit({ proposal: blank(source), seed: intent.text });
      undoable(undefined);
    } else {
      navigate(intent.type === "drafts" ? "Drafts" : "Inbox");
      seed(intent.text ?? "");
      contextFrom(intent.source);
      view(intent.draftId ?? "");
      if (intent.type === "ask") {
        const key = intent.text?.match(/(?:^|\s)(#\d+|[a-z][a-z0-9]*-\d+)\b/i);
        if (key) setQuery({ ...initialQuery, text: key[1] });
        else if (intent.text?.startsWith("Triage these")) {
          setTriage(true);
          setQuery({ ...initialQuery });
        }
      }
    }
    if (!scope) choose(true);
  }, [intent, state.providers.length]);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => tell(""), 6500);
    return () => clearTimeout(id);
  }, [toast]);
  const scopeKey = JSON.stringify(scope);
  const syncedDrafts = useRef(0);
  // The active CLI account can change while the desktop is in the background.
  useLayoutEffect(() => {
    if (!scope) return;
    let current = true;
    const verify = async () => {
      setCheckingAccess(true);
      const next = await call("state", undefined).catch(() => undefined);
      if (!current) return;
      setCheckingAccess(false);
      if (next && sameScope(scope, next.scope)) {
        if (draftRefresh !== syncedDrafts.current) {
          syncedDrafts.current = draftRefresh;
          trigger(next);
        }
        return;
      }
      invalidate();
      trigger({ providers: state.providers, drafts: [] });
      warn(
        "Project access could not be verified. Reconnect to see saved drafts.",
      );
    };
    const focusWindow = () => void verify();
    window.addEventListener("focus", focusWindow);
    if (draftRefresh !== syncedDrafts.current || (active && tab !== "Inbox"))
      void verify();
    return () => {
      current = false;
      setCheckingAccess(false);
      window.removeEventListener("focus", focusWindow);
    };
  }, [scopeKey, active, tab, draftRefresh]);
  useEffect(() => {
    if (active && scope) {
      book.put("issueScope", scope);
      book.put("desk:" + scopeKey, { tab, query, focus, current });
    }
  }, [active, book, scopeKey, tab, query, focus, current]);
  useEffect(() => {
    if (!scope || (!active && !editing)) return;
    let current = true;
    void call("catalog", undefined, scope)
      .then((c) => {
        if (current) options(c);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [scopeKey, !!(active || editing)]);
  useEffect(() => {
    if (!active || !scope || tab !== "Inbox") return;
    const id = ++request.current;
    load(true);
    pick([]);
    const target = JSON.stringify([scopeKey, query]);
    if (loadedPage.current !== target) {
      setPage({ items: [] });
      discussion([]);
    }
    warn("");
    report("");
    const delay = setTimeout(
      () => {
        call("search", query, scope)
          .then((p) => {
            if (request.current === id) {
              loadedPage.current = target;
              setPage(p);
              if (triage) {
                pick(p.items.slice(0, 10).map((i) => i.id));
                setTriage(false);
              }
            }
          })
          .catch((e) => {
            if (request.current === id) {
              setPage({ items: [] });
              warn(message(e));
            }
          })
          .finally(() => {
            if (request.current === id) load(false);
          });
      },
      query.text ? 310 : 0,
    );
    return () => {
      clearTimeout(delay);
      ++request.current;
    };
  }, [active, scopeKey, tab, query, refresh]);
  async function more() {
    const id = request.current;
    load(true);
    try {
      const result = await call(
        "search",
        { ...query, cursor: page.next },
        scope,
      );
      if (id === request.current)
        setPage({
          items: [
            ...page.items,
            ...result.items.filter(
              (r) => !page.items.some((i) => i.id === r.id),
            ),
          ],
          next: result.next,
          partial: page.partial || result.partial,
        });
    } catch (e) {
      warn(message(e));
    } finally {
      if (id === request.current) load(false);
    }
  }
  const candidate =
    editing?.proposal.kind === "create"
      ? editing.proposal.fields.title?.trim()
      : "";
  // Draft typing never triggers a remote search. Compare with already-loaded titles.
  const words = Array.from(
    new Set(
      candidate
        ?.toLowerCase()
        .match(/[\p{L}\p{N}]+/gu)
        ?.filter((x) => x.length >= 3) ?? [],
    ),
  )
    .sort((a, b) => b.length - a.length)
    .slice(0, 3);
  const matchId = useRef(0);
  useEffect(() => {
    ++matchId.current;
    didSearch(false);
    searching(false);
    related(
      words.length
        ? page.items
            .filter(
              (i) =>
                words.filter((w) => i.title.toLowerCase().includes(w)).length >=
                Math.min(2, words.length),
            )
            .slice(0, 3)
        : [],
    );
  }, [candidate, scopeKey, page.items]);
  async function remoteMatches() {
    const id = ++matchId.current;
    searching(true);
    try {
      const result = await call(
        "search",
        { text: words.join(" "), state: "all", mine: false },
        scope,
      );
      if (matchId.current === id) {
        related(result.items.slice(0, 4));
        didSearch(!result.partial);
        if (result.partial)
          warn(
            "Some possible matches could not be loaded. Check the tracker before creating an issue.",
          );
      }
    } catch (e) {
      if (matchId.current === id) warn(message(e));
    } finally {
      if (matchId.current === id) searching(false);
    }
  }
  async function connect(provider: string, project: string) {
    const next = await call("connect", { provider, project });
    invalidate();
    if (!sameScope(scope, next.scope)) {
      if (scope) {
        seed("");
        contextFrom(undefined);
      }
      restore(undefined);
      check([]);
      pick([]);
      if (scope) setQuery(initialQuery);
      options(empty);
      setPage({ items: [] });
      report("");
      tabTo("Inbox");
      view("");
    }
    trigger(next);
    if (pendingIntent) {
      if (pendingIntent.type === "create")
        edit({
          proposal: blank(pendingIntent.source),
          seed: pendingIntent.text,
        });
      else {
        navigate(
          pendingIntent.type === "drafts" ? "Drafts" : "Inbox",
          next.scope,
        );
        seed(pendingIntent.text ?? "");
        contextFrom(pendingIntent.source);
      }
      defer(undefined);
    } else if (active) activate(true, next.scope);
    choose(false);
    warn("");
  }
  const external = (url: string) =>
    void call("open", url, scope).catch((e) => warn(message(e)));
  const changePick = (id: string) => {
    report("");
    pick((items) =>
      items.includes(id) ? items.filter((i) => i !== id) : [...items, id],
    );
  };
  const changeCheck = (id: string) =>
    check((items) =>
      items.includes(id) ? items.filter((i) => i !== id) : [...items, id],
    );
  async function save(items: Proposal[], previous?: Draft) {
    const result = await call(
      "save",
      {
        items: items.map((proposal) => ({
          proposal,
          ref: previous && ref(previous),
        })),
      },
      scope,
    );
    await sync();
    return result;
  }
  async function store(show: boolean) {
    if (!editing) return;
    saveBusy(true);
    warn("");
    try {
      const [saved] = await save([editing.proposal], editing.draft);
      edit(undefined);
      view(saved.id);
      restore(undefined);
      if (show) {
        review([saved]);
      } else {
        tell("Saved in Drafts");
        if (active) tabTo("Drafts");
      }
    } catch (e) {
      warn(message(e));
    } finally {
      saveBusy(false);
    }
  }
  async function link(i: Issue) {
    saveBusy(true);
    warn("");
    try {
      let d = editing?.draft ?? item;
      if (editing) [d] = await save([editing.proposal], editing.draft);
      const linked = await call("link", { ref: ref(d!), key: i.key }, scope);
      await sync();
      edit(undefined);
      linkTo(undefined);
      tell("Linked " + i.display);
      resolveKey("");
      if (active) {
        tabTo("Activity");
        view(linked.id);
      }
    } catch (e) {
      warn(message(e));
    } finally {
      saveBusy(false);
    }
  }
  async function send() {
    if (!confirmation || publishing) return;
    publish(true);
    warn("");
    try {
      const result = await call("publish", confirmation.map(ref), scope);
      await sync();
      review(undefined);
      check([]);
      refreshNow((n) => n + 1);
      const first = result.find((d) => d.status !== "published" || d.note);
      if (first) {
        activate(true, scope);
        tabTo(pending(first) ? "Drafts" : "Activity");
        view(first.id);
      } else if (active && tab === "Drafts") {
        tabTo("Activity");
        view(result[0].id);
      }
      tell(
        result.filter((d) => d.status === "published").length +
          " of " +
          result.length +
          " published" +
          (result.length === 1 && result[0].result
            ? " · " + result[0].result.display
            : ""),
      );
    } catch (e) {
      warn(message(e));
      await sync().catch((error) => warn(message(error)));
    } finally {
      publish(false);
    }
  }
  function buildRequest(instruction: string): AgentRequest {
    if (!agent) throw Error("Connect an agent first.");
    const target = editing?.proposal;
    const issues = target
      ? target.before
        ? [target.before]
        : target.source?.issue
          ? [target.source.issue]
          : []
      : selectedIssues;
    const source = target?.source ?? (target ? undefined : context);
    return {
      previousSummary: target ? undefined : summary,
      provider: agent.provider,
      model: agent.model,
      issues,
      source,
      draft: target,
      instruction: target
        ? "Return exactly one " +
          target.kind +
          " action for this draft. Preserve all other draft edits. " +
          instruction
        : instruction,
      catalog,
      comments:
        issues.length === 1 && issues[0].id === issue?.id
          ? comments
          : undefined,
    };
  }
  async function ask(instruction: string) {
    if (!agent || !scope || working) return;
    const target = editing?.proposal;
    const req = buildRequest(instruction);
    work(true);
    warn("");
    report("");
    try {
      const result = await call("suggest", req, scope);
      if (editing && target) {
        const proposal = result.proposals[0];
        if (
          !proposal ||
          proposal.kind !== target.kind ||
          result.proposals.length !== 1
        )
          throw Error(result.summary || "Ask for one draft at a time.");
        undoable(target);
        edit({
          ...editing,
          proposal: {
            ...proposal,
            fields: { ...target.fields, ...proposal.fields },
            reason: proposal.reason || result.summary,
          },
        });
      } else {
        if (result.proposals.length) {
          const saved = await save(result.proposals);
          check(saved.map((d) => d.id));
          view(saved[0].id);
          tabTo("Drafts");
        }
        report(result.summary);
        seed("");
        contextFrom(undefined);
      }
    } catch (e) {
      warn(message(e));
    } finally {
      work(false);
    }
  }
  function bar(
    hint: string,
    placeholder: string,
    initial?: string,
    quick?: string[][],
  ) {
    return (
      <AgentBar
        key={initial}
        preview={
          agent && !working
            ? (text) => (
                <ContextPreview
                  agent={agent.name + " · " + agent.model}
                  description="The agent can propose drafts. Publishing requires your approval."
                  entries={() => {
                    const req = buildRequest(text),
                      context = issueContext(req);
                    return [
                      ["Request", req.instruction],
                      ...context.issues.map((i): [string, string] => [
                        i.key + " · " + i.title,
                        JSON.stringify(i, null, 2),
                      ]),
                      [
                        "Loaded comments",
                        context.comments?.length
                          ? JSON.stringify(context.comments, null, 2)
                          : "",
                      ],
                      ["Previous summary", context.previousSummary ?? ""],
                      ["Selected excerpt", context.excerpt ?? ""],
                      [
                        "Current draft",
                        context.currentDraft
                          ? JSON.stringify(context.currentDraft, null, 2)
                          : "",
                      ],
                      [
                        "Available labels and assignees",
                        JSON.stringify(context.available, null, 2),
                      ],
                    ];
                  }}
                />
              )
            : undefined
        }
        hint={
          working
            ? "Preparing suggestions…"
            : hint + (agent ? " · " + agent.plan : "")
        }
        placeholder={placeholder}
        ask={ask}
        available={!!agent}
        configure={configure}
        busy={working}
        disabled={saving || publishing || !scope || (!editing && loading)}
        initial={initial}
        quick={quick}
        stop={() => void call("stop", undefined)}
      />
    );
  }
  const banner = error && (
    <Note tone="danger" clear={() => warn("")}>
      {error}
    </Note>
  );
  function openEditor(proposal: Proposal, draft?: Draft) {
    warn("");
    undoable(undefined);
    edit({ proposal, draft });
  }
  function newIssue() {
    const excerpt = window.getSelection()?.toString().trim();
    openEditor(blank({ issue: tab === "Inbox" ? issue : undefined, excerpt }));
    if (!scope) choose(true);
  }
  function pauseEditor() {
    if (
      editing &&
      (!editing.draft ||
        JSON.stringify(editing.proposal) !== JSON.stringify(editing.draft)) &&
      (editing.proposal.source?.excerpt ||
        Object.keys(editing.proposal.fields).length)
    ) {
      restore(editing);
      tell("Draft paused");
    }
    edit(undefined);
    warn("");
  }
  async function latest(d: Draft) {
    if (!d.before) return;
    try {
      const before = await call("detail", { key: d.before.key }, scope);
      openEditor({ ...d, before }, d);
    } catch (e) {
      warn(message(e));
    }
  }
  const showSource = (source?: Source) =>
    source?.session ? (
      <button className="i-source" onClick={() => origin(source)}>
        <MessageSquare />
        Source session
      </button>
    ) : null;
  const canPublish = !!scope && !locked;
  const [drawer, setDrawer] = useState(false);
  const source = editing?.proposal.source;
  return (
    <>
      {active && (
        <div className="ds-surface i-workspace">
          <div className="i-top">
            <button onClick={toggle} aria-label="Toggle sidebar">
              <PanelLeft />
            </button>
            <button
              onClick={() => activate(false)}
              aria-label={
                backLabel
                  ? "Back to " + backLabel
                  : fromHome
                    ? "Back to Home"
                    : "Return to session"
              }
            >
              <ArrowLeft />
            </button>
            <button
              className="i-switch"
              onClick={() => choose(true)}
              disabled={locked}
            >
              <span>
                {scope?.project.title
                  ? scope.project.title + " · " + scope.project.name
                  : (scope?.project.name ?? "Choose project")}
              </span>
              <ChevronDown />
            </button>
            <div className="spacer" />
            {active &&
              scope &&
              tab === "Inbox" &&
              backlog(scope, selectedIssues)}
            <Button
              onMouseDown={(e) => e.preventDefault()}
              onClick={newIssue}
              disabled={locked}
            >
              <Plus />
              New issue
            </Button>
          </div>
          <div className="i-nav">
            {(["Inbox", "Drafts", "Activity"] as Tab[]).map((t, i) => {
              const Icon = [Inbox, ClipboardList, CircleDot][i];
              return (
                <button
                  key={t}
                  className={tab === t ? "chosen" : ""}
                  onClick={() => {
                    report("");
                    navigate(t);
                  }}
                  disabled={locked}
                >
                  <Icon />
                  {t}
                  {t === "Drafts" && !!queued.length && (
                    <em>{queued.length}</em>
                  )}
                </button>
              );
            })}
            <div className="spacer" />
            <small>{scope && info?.name + " · @" + scope.user.name}</small>
          </div>
          {!editing && !confirmation && banner}
          {unsaved && (
            <div className="i-line i-resume">
              Unsaved changes ·{" "}
              {unsaved.proposal.fields.title ?? actionLabel(unsaved.proposal)}
              <div className="spacer" />
              <button
                onClick={() => {
                  edit(unsaved);
                  restore(undefined);
                }}
              >
                Resume
              </button>
              <button
                title="Discard unsaved changes"
                onClick={() => restore(undefined)}
              >
                <X />
              </button>
            </div>
          )}
          {summary && (
            <div className="i-summary">
              <Sparkles />
              <Rich text={summary} />
              <button aria-label="Dismiss summary" onClick={() => report("")}>
                <X />
              </button>
            </div>
          )}
          {!scope ? (
            <div className="i-empty">
              <Inbox />
              <h2>Where’s the work?</h2>
              <Button onClick={() => choose(true)}>Choose project</Button>
            </div>
          ) : checkingAccess && tab !== "Inbox" ? (
            <div className="i-empty" role="status">
              Checking project access…
            </div>
          ) : (
            <div className="i-columns">
              <div className="i-list">
                {tab === "Inbox" ? (
                  <InboxList
                    query={query}
                    setQuery={setQuery}
                    working={working}
                    locked={locked}
                    loading={loading}
                    refreshNow={() => refreshNow((n) => n + 1)}
                    page={page}
                    issue={issue}
                    inspect={(id) => {
                      if (issue?.id !== id) discussion([]);
                      inspect(id);
                      pick([]);
                      report("");
                    }}
                    picked={picked}
                    pick={(ids) => {
                      report("");
                      pick(ids);
                    }}
                    changePick={changePick}
                    more={more}
                  />
                ) : (
                  <DraftList
                    tab={tab}
                    records={records}
                    item={item}
                    selected={selected}
                    check={check}
                    changeCheck={changeCheck}
                    view={(id) => {
                      view(id);
                      resolveKey("");
                    }}
                    locked={locked}
                    review={review}
                  />
                )}
              </div>
              <Resize
                pane="issues"
                label="Issue list width"
                min={252}
                max={540}
                initial={350}
              />
              <div className="i-right">
                {tab === "Inbox" ? (
                  <>
                    <div
                      key={picked.length ? "batch" : issue?.id}
                      className="i-scroll"
                    >
                      {picked.length ? (
                        <div className="i-detail">
                          <h2>
                            Triage {picked.length}{" "}
                            {picked.length === 1 ? "issue" : "issues"}
                          </h2>
                          <p>
                            The agent will see these issues and can propose
                            changes for you to review.
                          </p>
                          {selectedIssues.map((i) => (
                            <button
                              key={i.id}
                              className="i-picked"
                              onClick={() => changePick(i.id)}
                            >
                              <IssueIcon issue={i} />
                              <small>{i.display}</small>
                              <span>{i.title}</span>
                              <X />
                            </button>
                          ))}
                        </div>
                      ) : issue ? (
                        <IssueDetail
                          key={issue.id + issue.version}
                          scope={scope}
                          issue={issue}
                          external={external}
                          edit={openEditor}
                          discussion={discussion}
                          taskLinks={taskLinks(scope, issue)}
                        />
                      ) : (
                        <div className="i-empty">
                          {loading ? (
                            <LoaderCircle className="spin" />
                          ) : (
                            <>
                              <CircleDot />
                              <h2>
                                {query.text
                                  ? "Try a different search"
                                  : "Start a conversation"}
                              </h2>
                              <p>
                                Describe a problem below to turn it into an
                                issue.
                              </p>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                    {context?.excerpt && (
                      <div className="i-excerpt">
                        <span>{context.excerpt}</span>
                        <button onClick={() => contextFrom(undefined)}>
                          <X />
                        </button>
                      </div>
                    )}
                    {bar(
                      (agent?.name ?? "Agent") +
                        " · " +
                        (picked.length
                          ? picked.length + " selected"
                          : (issue?.display ?? "New work")) +
                        (context?.excerpt ? " + excerpt" : ""),
                      picked.length
                        ? "Group duplicates and suggest next steps…"
                        : issue
                          ? "Ask about this issue or suggest changes…"
                          : "Describe issues to draft…",
                      prompt,
                      picked.length > 1
                        ? [
                            [
                              "Find duplicates",
                              "Group likely duplicates. Explain the evidence, without proposing changes yet.",
                            ],
                            [
                              "Draft replies",
                              "Draft a short comment asking for missing information on each issue that needs clarification.",
                            ],
                            [
                              "Suggest labels",
                              "Suggest existing labels for these issues. Keep their current labels too.",
                            ],
                          ]
                        : undefined,
                    )}
                  </>
                ) : item ? (
                  <>
                    <div className="i-scroll" key={item.id}>
                      <div className="i-detail">
                        <Destination scope={item.scope} />
                        {item.note && <Note>{item.note}</Note>}
                        {item.reason && (
                          <div className="i-why">
                            <Sparkles />
                            {item.reason}
                          </div>
                        )}
                        <Preview draft={item} />
                        <div className="i-line i-wrap">
                          {showSource(item.source)}
                          {item.source?.issue && (
                            <button
                              onClick={() => external(item.source!.issue!.url)}
                            >
                              From {item.source.issue.display}
                            </button>
                          )}
                          {item.result && (
                            <button onClick={() => external(item.result!.url)}>
                              <ExternalLink />
                              {item.result.display}
                            </button>
                          )}
                        </div>
                        {item.status === "uncertain" && (
                          <div className="i-line i-wrap i-resolve">
                            <input
                              placeholder="Existing issue key"
                              aria-label="Existing issue key"
                              value={uncertainKey}
                              onChange={(e) => resolveKey(e.target.value)}
                            />
                            <button
                              onClick={() =>
                                call(
                                  "detail",
                                  { key: uncertainKey.replace(/^#/, "") },
                                  scope,
                                )
                                  .then(linkTo)
                                  .catch((e) => warn(message(e)))
                              }
                            >
                              Verify link
                            </button>
                            <button onClick={() => retry(true)}>
                              Restore draft
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                    {editable(item) && (
                      <div className="i-bottom i-line">
                        <button
                          title="Discard draft"
                          onClick={() => setDrawer(true)}
                        >
                          <Trash2 />
                        </button>
                        {item.status === "conflict" ? (
                          <button onClick={() => latest(item)}>
                            Compare with latest
                          </button>
                        ) : (
                          <button onClick={() => openEditor(item, item)}>
                            Edit draft
                          </button>
                        )}
                        <div className="spacer" />
                        <Button
                          disabled={!ready(item)}
                          onClick={() => review([item])}
                        >
                          Review change
                        </Button>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="i-empty">
                    <ClipboardList />
                    <h2>
                      {tab === "Drafts"
                        ? "No drafts yet"
                        : "No account activity yet"}
                    </h2>
                    <p>
                      {tab === "Drafts"
                        ? "Changes you and your agent prepare will appear here."
                        : "Published changes and linked issues will appear here."}
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
      {picker && (
        <ProjectPicker
          providers={state.providers}
          configured={(next) => {
            invalidate();
            trigger(next);
          }}
          scope={scope}
          close={() => {
            choose(false);
            defer(undefined);
            if (!scope) edit(undefined);
          }}
          connect={connect}
        />
      )}
      {editing && scope && !picker && !suspended && (
        <Modal
          title={actionLabel(editing.proposal)}
          close={!locked ? pauseEditor : undefined}
        >
          <div className="i-scroll i-editor">
            <button
              className="i-switch"
              disabled={locked || !!editing.draft || !!editing.proposal.before}
              onClick={() => choose(true)}
            >
              <Destination scope={scope} />
              {!editing.draft && !editing.proposal.before && <ChevronDown />}
            </button>
            {editing.proposal.before && (
              <h3>{editing.proposal.before.title}</h3>
            )}
            {source?.issue && (
              <div className="i-line i-excerpt">
                <span>
                  From {source.issue.display} · {source.issue.title}
                </span>
                <button
                  aria-label="Remove source issue"
                  onClick={() =>
                    edit({
                      ...editing,
                      proposal: {
                        ...editing.proposal,
                        source: { ...source, issue: undefined },
                      },
                    })
                  }
                >
                  <X />
                </button>
              </div>
            )}
            {source?.excerpt && (
              <details className="i-context">
                <summary>
                  Selected context · shared with the agent on request
                </summary>
                <div>{source.excerpt}</div>
              </details>
            )}
            {banner}
            {editing.proposal.reason && (
              <div className="i-why">
                <Sparkles />
                <span>{editing.proposal.reason}</span>
                {undo && (
                  <button
                    onClick={() => {
                      edit({ ...editing, proposal: undo });
                      undoable(undefined);
                    }}
                  >
                    Undo
                  </button>
                )}
              </div>
            )}
            <fieldset disabled={locked}>
              <EditorFields
                singleAssignee={info?.singleAssignee}
                proposal={editing.proposal}
                change={(proposal) => edit({ ...editing, proposal })}
                catalog={catalog}
              />
            </fieldset>
            {!!words.length && (
              <button
                className="i-find"
                onClick={remoteMatches}
                disabled={matching || locked}
                title={"Search terms: " + words.join(" ")}
              >
                <Search />
                {matching
                  ? "Checking…"
                  : searched && !matches.length
                    ? "No similar titles found · Retry"
                    : "Check " + info?.name + " for duplicates"}
              </button>
            )}
            <Matches items={matches} link={linkTo} external={external} />
          </div>
          {bar(
            (agent?.name ?? "Agent") +
              " · " +
              (source?.excerpt || source?.issue
                ? "Draft + selected context"
                : "Draft assistant"),
            source?.excerpt
              ? "Turn the selection into a concise issue…"
              : "Describe what to draft or refine…",
            editing.seed ??
              (source?.excerpt
                ? "Draft an issue from the selected context."
                : source?.issue
                  ? "Draft a focused follow-up issue."
                  : ""),
          )}
          <div className="i-line i-bottom">
            <button disabled={locked} onClick={() => store(false)}>
              Save draft
            </button>
            <div className="spacer" />
            <Button
              disabled={!canPublish}

              onClick={() => store(true)}
            >
              Review change
              <ArrowRight />
            </Button>
          </div>
        </Modal>
      )}
      {confirmation && scope && (
        <Modal
          title="Review changes"
          close={
            !publishing
              ? () => {
                  review(undefined);
                  warn("");
                }
              : undefined
          }
        >
          <div className="i-scroll i-editor">
            <Destination scope={scope} />
            <p className="i-muted">
              Only the fields below will be published. Check them for private
              details.
            </p>
            {banner}
            {confirmation.map((d) => (
              <Preview key={d.id} draft={d} />
            ))}
          </div>
          <div className="i-line i-bottom">
            <button
              disabled={publishing}
              onClick={() => {
                review(undefined);
                if (confirmation.length === 1)
                  openEditor(confirmation[0], confirmation[0]);
                else navigate("Drafts");
              }}
            >
              Back to drafts
            </button>
            <div className="spacer" />
            <Button disabled={publishing} onClick={send}>
              {publishing ? (
                <>
                  <LoaderCircle className="spin" />
                  Publishing…
                </>
              ) : (
                "Publish " + confirmation.length + " to " + info?.name
              )}
            </Button>
          </div>
        </Modal>
      )}
      {confirmLink && (
        <Modal
          title="Link existing issue"
          narrow
          close={() => linkTo(undefined)}
        >
          <div className="i-pad">
            <h3>
              {confirmLink.display} {confirmLink.title}
            </h3>
            <p>
              This will replace the local draft with a link. Nothing will be
              published.
            </p>
            {banner}
            <Button disabled={locked} onClick={() => link(confirmLink)}>
              <Link2 />
              Link issue
            </Button>
          </div>
        </Modal>
      )}
      {drawer && item && (
        <Modal
          title="Discard this draft?"
          narrow
          close={() => setDrawer(false)}
        >
          <div className="i-pad">
            <p>{title(item)}</p>
            <Button
              kind="danger"
              onClick={() =>
                call("discard", ref(item), scope)
                  .then(() => sync())
                  .then(() => setDrawer(false))
                  .catch((e) => warn(message(e)))
              }
            >
              Discard draft
            </Button>
          </div>
        </Modal>
      )}
      {verifyRetry && item && (
        <Modal
          narrow
          title="Restore unconfirmed draft?"
          close={() => retry(false)}
        >
          <div className="i-pad">
            <p>
              Check the issue in {info?.name} first. If it already went through,
              link the existing issue instead. Restoring this draft does not
              send it again.
            </p>
            <Button
              onClick={async () => {
                try {
                  await call("restore", ref(item), scope);
                  await sync();
                  retry(false);
                } catch (e) {
                  warn(message(e));
                }
              }}
            >
              I verified it wasn’t published
            </Button>
          </div>
        </Modal>
      )}
      {toast && (
        <Toast
          tone={toast === "Draft paused" ? "attention" : "success"}
          clear={() => tell("")}
          action={
            <Button
              onClick={() => {
                if (toast === "Draft paused" && unsaved) {
                  edit(unsaved);
                  restore(undefined);
                } else
                  navigate(toast === "Saved in Drafts" ? "Drafts" : "Activity");
                tell("");
              }}
            >
              {toast === "Draft paused" ? "Resume" : "View"}
            </Button>
          }
        >
          {toast}
        </Toast>
      )}
    </>
  );
}
