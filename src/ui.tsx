import { AgentContext } from "./tasks/AgentPicker";
import { ProjectContext, ProjectsButton } from "./projects/view";
import { BacklogButton } from "./backlog/view";
import { useFeatures } from "./features/view";
import type { Task } from "./tasks/types";
import { Combine } from "./combine/view";
import { RepositoryBar, Sources } from "./explore/view";
import { activity, ActivityButton, ActivityPanel } from "./workspace/Activity";
import { reviewKey } from "./workspace/model";
import { PhoneControl } from "./phone/view";
import { Home, Switcher, WorkspaceNav } from "./workspace/view";
import { useWorkspace } from "./workspace/use-workspace";
import { PullReview } from "./reading/PullReview";
import type { PullKey, AuthorTarget } from "./reading/types";
import type { View, Item } from "./workspace/model";
import { useEffect, useRef, useState, useLayoutEffect, useMemo } from "react";
import { createRoot } from "react-dom/client";
import Markdown from "react-markdown";
import {
  CircleDot,
  CirclePlus,
  ClipboardList,
  Plus,
  ArrowUp,
  ArrowUpRight,
  ChevronDown,
  ChevronsUpDown,
  Check,
  Clipboard,
  CodeXml,
  FileText,
  History,
  KeyRound,
  LockKeyhole,
  LogOut,
  MessageSquare,
  PanelLeft,
  Paperclip,
  Search,
  Settings2,
  Square,
  SquarePen,
  UserRound,
  X,
  ListChecks,
  GitPullRequest,
  LoaderCircle,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import type { Action, Snapshot, Attachment } from "./shared";

import { TaskLinks } from "./tasks/links";
import { Setup, TaskView, useTasks } from "./tasks/view";
import { ImportReview } from "./review/import";
import { Review } from "./review/view";
import { taskStatus } from "./delivery/status";
import { Related } from "./delivery/lifecycle";
import { IssueWorkspace, type Intent } from "./issues/workspace";
import { sameScope, pending, type Draft, type Source } from "./issues/types";
import { Logo, Mascot } from "./art";
const ideas = [
  {
    icon: ListChecks,
    label: "Plan a change",
    text: "Help me plan this change. Ask about unclear requirements before proposing steps and tests.\n\n",
  },
  {
    icon: CodeXml,
    label: "Explain code",
    text: "Explain how this code works and highlight the important design choices.\n\n",
  },
  {
    icon: GitPullRequest,
    label: "Review a diff",
    text: "Review this diff for regressions and missing tests. Include file and line references.\n\n",
  },
];
function App() {
  const [state, set] = useState<Snapshot>({ providers: [], sessions: [] });
  const [issues, activate] = useState(false);
  const [intent, request] = useState<Intent>();
  const [highlight, mark] = useState<Source>();
  const [draftRefresh, refreshDrafts] = useState(0);
  const [records, track] = useState<Draft[]>([]);
  const saved = useRef(
    new Map<string, { draft: string; files: Attachment[] }>(),
  );
  const [selected, select] = useState<string>();
  const [providerId, choose] = useState("");
  const [draft, write] = useState("");
  const [files, attach] = useState<Attachment[]>([]);
  const [choice, pick] = useState("");
  const [search, filter] = useState("");
  const [panel, toggle] = useState(true);
  const [settings, show] = useState(false);
  const [busy, wait] = useState("");
  const [error, warn] = useState("");
  const [copied, copy] = useState(-1);
  const box = useRef<HTMLTextAreaElement>(null);
  const history = useRef<HTMLDivElement>(null);
  const selectedSession = state.sessions.find((s) => s.id === selected);
  const provider =
    state.providers.find(
      (p) => p.id === (selectedSession?.provider || providerId),
    ) ?? state.providers[0];
  const active = provider?.accounts.find((a) => a.id === provider.active);
  const model =
    provider?.models.find((m) => m.id === choice) ??
    provider?.models.find((m) => m.id === selectedSession?.model) ??
    provider?.models[0];
  const tasks = useTasks(active?.id, provider?.id);
  const [groupSeed, combine] = useState<{ task?: Task }>();
  const [activityOpen, displayActivity] = useState(false);
  const entries = useMemo(() => activity(tasks.list), [tasks.list]);
  const previousActivity = useRef<(() => void) | undefined>(undefined);
  function visitActivity(i: Pick<Item, "view">) {
    displayActivity(false);
    const id = i.view?.id;
    if (!id) return;
    if (id !== tasks.id) {
      const returning = returnHome.current;
      previousActivity.current = () => {
        tasks.select(tasks.id);
        setHome(home);
        setPull(pull);
        focusPull(undefined);
        activate(issues);
        returnHome.current = returning;
        setReport(report);
      };
      openTask(id, i.view?.report, true);
    } else if (i.view?.report) setReport(true);
  }
  const task = tasks.task;
  const [pull, setPull] = useState<PullKey>();
  const [pullFocus, focusPull] = useState<AuthorTarget>();
  const [fixThread, focusFixThread] = useState<string>();
  const [home, setHome] = useState(false),
    [report, setReport] = useState(false);
  const owner = useMemo(
    () => ({ provider: provider?.id ?? "", account: active?.id ?? "" }),
    [provider?.id, active?.id],
  );
  const ws = useWorkspace(owner, home && !pull, state, tasks.list);
  const { book } = ws;
  const features = useFeatures({
    homeVisible: home && !pull && !task,
    book,
    tasks: tasks.list,
    act: tasks.act,
    owner,
    capacity: tasks.capacity,
    open: openTask,
    followUp: (followUp) => tasks.prepare({ followUp }),
  });
  const priorOwner = useRef(owner);
  const [restored, restore] = useState<typeof book>();
  const returnHome = useRef(false),
    navigation = useRef(0);
  const follow = useRef(true);
  function showHome() {
    previousActivity.current = undefined;
    focusFixThread(undefined);
    setPull(undefined);
    navigation.current++;
    tasks.select("");
    activate(false);
    setHome(true);
    setReport(false);
    ws.find(false);
    ws.inspect(undefined);
    returnHome.current = false;
  }
  function openFixPR() {
    if (!task?.fix) return;
    showHome();
    const thread = task.fix.items
      .find((item) => item.id.startsWith("thread-"))
      ?.id.slice(7);
    focusFixThread(thread);
    focusPull(
      task.delivery?.ci?.failed?.length || !thread ? "Checks" : "Threads",
    );
    setPull(task.fix.key);
  }
  function openTask(id: string, showReport = false, fromActivity = false) {
    if (!fromActivity) previousActivity.current = undefined;
    navigation.current++;
    if (home) returnHome.current = true;
    setHome(false);
    activate(false);
    tasks.select(id);
    setReport(showReport);
  }
  useLayoutEffect(() => {
    navigation.current++;
    const carry =
      !!active && !priorOwner.current.account && !book.getItem("view");
    priorOwner.current = owner;
    combine(undefined);
    previousActivity.current = undefined;
    displayActivity(false);
    setPull(undefined);
    request(undefined);
    mark(undefined);
    track([]);
    saved.current.clear();
    filter("");
    if (!carry) attach([]);
    pick("");
    setReport(false);
    returnHome.current = false;
    const view = book.get<View>("view", { kind: "session" });
    const previous = book.get<string | undefined>("conversation", undefined);
    const id =
      view.kind === "session"
        ? view.id
        : state.sessions.some((s) => s.id === previous)
          ? previous
          : undefined;
    select(id);
    if (!carry) write(book.get("compose:" + (id ?? ""), ""));
    setHome(view.kind === "home");
    if (view.kind === "home") {
      setPull(view.pull);
      focusPull(undefined);
    }
    activate(view.kind === "issues");
    tasks.select(view.kind === "task" ? (view.id ?? "") : "");
    restore(book);
  }, [book]);
  useLayoutEffect(() => {
    if (task && home) {
      returnHome.current = true;
      setHome(false);
    }
  }, [task?.id]);
  useLayoutEffect(() => {
    if (restored !== book || !provider || !tasks.ready || provider.welcome)
      return;
    if ((tasks.id && !task) || (selected && !selectedSession)) {
      select(undefined);
      write("");
      showHome();
      ws.warn(
        "The previous item is unavailable for this account. Find another item below.",
      );
      return;
    }
    const view: View = task
      ? { kind: "task", id: task.id }
      : home
        ? { kind: "home", pull }
        : issues
          ? { kind: "issues" }
          : { kind: "session", id: selected };
    book.put("view", view);
    book.put("conversation", selected);
    if (view.id) book.put("visit:" + view.kind + ":" + view.id, Date.now());
  }, [
    restored,
    book,
    tasks.ready,
    tasks.id,
    task?.id,
    pull,
    home,
    issues,
    selected,
    selectedSession?.id,
    provider?.welcome,
  ]);
  useEffect(() => {
    if (restored === book && active)
      book.put("compose:" + (selected ?? ""), draft || null);
  }, [book, restored, draft, selected, active?.id]);
  useLayoutEffect(() => {
    if (
      restored !== book ||
      !selected ||
      home ||
      issues ||
      task ||
      !history.current
    )
      return;
    const y = book.get<number | null>("position:" + selected, null);
    follow.current = y === null;
    history.current.scrollTop = y ?? history.current.scrollHeight;
  }, [book, restored, selected, home, issues, task?.id]);
  function reviewPull(item: NonNullable<Item["source"]>, focus?: AuthorTarget) {
    if (!item.scope) return;
    showHome();
    focusPull(focus);
    setPull({
      host: item.scope.provider,
      account: item.account,
      repository: item.scope.project.name,
      repositoryId: item.scope.project.id,
      number: Number(item.display.split("#").at(-1)),
    });
  }
  async function openItem(item: Item) {
    setPull(undefined);
    ws.find(false);
    ws.warn("");
    ws.inspect(undefined);
    if (item.feature) {
      features.openFeature(item.feature);
      return;
    }
    const v = item.view,
      r = item.source;
    if (v?.kind === "task" && v.id) {
      openTask(v.id, v.report);
      return;
    }
    if (v?.kind === "session") {
      go(v.id);
      return;
    }
    if (!r) return;
    if (r.authored) return reviewPull(r);
    if (!home) showHome();
    if (!r.scope || r.kind === "review") {
      ws.inspect(item.id);
      return;
    }
    const token = ++navigation.current;
    try {
      const destination = await window.desktop.issues(
        "connect",
        {
          provider: r.scope.provider,
          project: r.scope.project.name,
          issue: r.issue,
        },
        r.scope,
      );
      if (token !== navigation.current) return;
      if (!sameScope(r.scope, destination.scope)) throw Error();
      const draftId = r.kind === "draft" ? r.draftId : undefined;
      if (
        draftId &&
        !destination.drafts.some((d) => d.id === draftId && pending(d))
      )
        throw Error();
      request({
        type: draftId ? "drafts" : "inbox",
        draftId,
        key: r.issue ? r.display : undefined,
        destination,
      });
      book.put("visit:" + item.id, Date.now());
    } catch {
      if (token === navigation.current)
        ws.warn(
          "That item is unavailable. Refresh Home or reconnect the project in Issues.",
        );
    }
  }
  const [importing, showImport] = useState(false);
  function leaveTask() {
    if (previousActivity.current) {
      const restore = previousActivity.current;
      previousActivity.current = undefined;
      restore();
      return;
    }
    if (returnHome.current) {
      showHome();
      return;
    }
    tasks.select("");
    activate(!task?.local);
  }
  const running = !!state.running;
  const locked = running || !!busy;
  const visible = state.sessions.filter((s) =>
    s.title.toLowerCase().includes(search.toLowerCase()),
  );
  const issueIntent =
    /\b(create|open|file|draft|write|raise|submit)\s+(?:an? |new |github |linear |follow.up )*(issue|ticket|bug)\b/i.test(
      draft,
    )
      ? "create"
      : /\b(triage|close|reopen|assign|label|comment|update|edit|manage|list|prioritize)\b.*(issues?\b|#\d+|\b[a-z][a-z0-9]*-\d+\b)/i.test(
            draft,
          )
        ? "ask"
        : undefined;
  const shortcut = navigator.platform.includes("Mac") ? "⌘" : "Ctrl";
  function capture(type: Intent["type"], message?: number, text?: string) {
    navigation.current++;
    const el = document.activeElement;
    const selectedText = (
      el instanceof HTMLTextAreaElement
        ? el.value.slice(el.selectionStart, el.selectionEnd)
        : window.getSelection()?.toString()
    )?.trim();
    const excerpt =
      selectedText ||
      (message !== undefined
        ? selectedSession?.messages[message]?.text
        : undefined);
    if (selectedText && highlight) message = highlight.message;
    if (task && type === "create") {
      request({
        type,
        source: {
          issue: task.local ? undefined : task.issue,
          excerpt: text ?? selectedText,
        },
      });
      return;
    }
    if (type !== "create") tasks.select("");
    request({
      type,
      source:
        issues || home
          ? { excerpt }
          : { session: selectedSession?.id, message, excerpt },
      text:
        text ??
        (!home &&
        !issues &&
        type === "create" &&
        message === undefined &&
        !excerpt
          ? draft || undefined
          : undefined),
    });
  }
  function origin(source: Source) {
    if (
      !source.session ||
      !state.sessions.some((s) => s.id === source.session) ||
      locked
    ) {
      warn(
        "Open the original agent account and finish the active turn to return to this session.",
      );
      activate(false);
      return;
    }
    go(source.session);
    if (source.message !== undefined)
      requestAnimationFrame(() => {
        follow.current = false;
        history.current
          ?.querySelectorAll("article")
          [source.message!]?.scrollIntoView({ block: "center" });
      });
  }
  async function act(action: Action) {
    warn("");
    if (action.type !== "cancelLogin") wait(action.type);
    try {
      const r = await window.desktop.invoke(action);
      set(r.state);
      if (r.error) {
        warn(r.error);
        return;
      }
      if (r.files) {
        const all = [...files, ...r.files];
        if (
          all.length > 6 ||
          all.reduce(
            (n, f) => n + new TextEncoder().encode(f.text).byteLength,
            0,
          ) >
            128 * 1024
        )
          warn("Choose up to six files totaling at most 128 KB.");
        else attach(all);
      }
      if (
        (action.type === "login" || action.type === "logout") &&
        r.state.taskProviders?.some((p) => p.id === action.provider)
      )
        return r.state;
      if (action.type === "login") {
        if (
          active &&
          r.state.providers.find((p) => p.id === provider.id)?.active !==
            active.id
        ) {
          saved.current.clear();
          select(undefined);
          write("");
          attach([]);
          pick("");
        }
        show(false);
      }
      if (action.type === "logout") {
        saved.current.clear();
        select(undefined);
        show(false);
        write("");
        attach([]);
      }
      if (action.type === "send") {
        book.removeItem("compose:" + (selected ?? ""));
        const next = r.state.running ?? r.state.sessions[0]?.id;
        if (next) ws.worked("session:" + next);
        saved.current.delete(selected ?? "");
        follow.current = true;
        select(r.state.running ?? r.state.sessions[0]?.id);
        write("");
        attach([]);
      }
      return r.state;
    } catch {
      warn("Could not reach the desktop service. Reopen the app to retry.");
    } finally {
      if (action.type !== "cancelLogin") wait("");
    }
  }
  useEffect(() => {
    void act({ type: "get" }).then((s) => {
      const p = s?.providers.find((p) => p.active);
      if (p) choose(p.id);
      for (const entry of s?.providers ?? [])
        if (entry.active && !entry.models.length)
          void act({ type: "models", provider: entry.id });
    });
    return window.desktop.subscribe(set);
  }, []);
  useEffect(() => {
    const selection = () => {
      const sel = window.getSelection();
      const article = sel?.anchorNode?.parentElement?.closest("article");
      const text = sel?.toString().trim();
      if (article && text && history.current?.contains(article) && !issues)
        mark({
          session: selectedSession?.id,
          message: [...history.current.querySelectorAll("article")].indexOf(
            article,
          ),
          excerpt: text,
        });
      else mark(undefined);
    };
    document.addEventListener("selectionchange", selection);
    return () => document.removeEventListener("selectionchange", selection);
  }, [selected, issues]);

  useEffect(() => {
    const el = history.current;
    if (el && !home && !issues && !task && follow.current)
      el.scrollTop = el.scrollHeight;
  }, [selected, state]);
  function go(id?: string) {
    setPull(undefined);
    if (busy) return;
    previousActivity.current = undefined;
    navigation.current++;
    returnHome.current = home;
    setHome(false);
    tasks.select("");
    activate(false);
    saved.current.set(selected ?? "", { draft, files });
    const existing = saved.current.get(id ?? "");
    follow.current = true;
    select(id);
    attach(existing?.files ?? []);
    write(existing?.draft ?? book.get("compose:" + (id ?? ""), ""));
    pick("");
    warn("");
    filter("");
    box.current?.focus();
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open],[role="dialog"]') && !settings)
        return;
      if ((e.ctrlKey || e.metaKey) && !settings && !provider?.welcome) {
        if (e.shiftKey && e.key.toLowerCase() === "a" && active) {
          e.preventDefault();
          displayActivity(true);
          return;
        }
        if (e.shiftKey && e.key.toLowerCase() === "h") {
          e.preventDefault();
          showHome();
          return;
        }
        if (!e.shiftKey && e.key.toLowerCase() === "k") {
          e.preventDefault();
          ws.find(true);
          return;
        }
      }
      if (e.key === "Escape") {
        if (settings) show(false);
        else if (task) leaveTask();
        else if (pull && !issues) showHome();
        else if (returnHome.current) showHome();
        else if (issues) activate(false);
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === "i" &&
        !settings &&
        !provider?.welcome
      ) {
        e.preventDefault();
        capture(e.shiftKey ? "inbox" : "create");
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "n" && !settings) {
        e.preventDefault();
        go();
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  });
  function send() {
    const command = draft.trim().match(/^\/(issue|issues)(?:\s+([\s\S]*))?$/i);
    if (command) {
      capture(
        command[1].toLowerCase() === "issue" ? "create" : "ask",
        undefined,
        command[2],
      );
      return;
    }
    if (!locked && !settings && !provider.welcome && model && draft.trim())
      void act({
        type: "send",
        session: selectedSession?.id,
        provider: provider.id,
        model: model.id,
        text: draft.trim(),
        files,
      });
  }
  if (!provider)
    return <div className="splash">{error || "Opening Cheesesauce…"}</div>;
  const login = (id?: string) =>
    act({ type: "login", provider: provider.id, account: id });
  const loginControl =
    busy === "login" ? (
      <button className="connect" onClick={() => act({ type: "cancelLogin" })}>
        <LoaderCircle className="spin" />
        Cancel sign-in
      </button>
    ) : (
      <button
        disabled={locked}
        className="connect"
        onClick={() => (provider.accounts.length ? show(true) : login())}
      >
        {provider.loginLabel}
        <ArrowUpRight />
      </button>
    );
  const usage = (
    <button
      className="link"
      onClick={() => act({ type: "usage", provider: provider.id })}
    >
      Manage usage <ArrowUpRight size={13} />
    </button>
  );
  const banner = error && (
    <div className="error" role="alert">
      {error}
      <button aria-label="Dismiss" onClick={() => warn("")}>
        <X />
      </button>
    </div>
  );
  const activityControl = active && (
    <ActivityButton
      compact={!panel}
      entries={entries}
      open={() => displayActivity(true)}
    />
  );
  const shell = (
    <div
      className={active ? "shell has-activity" : "shell"}
      onChange={(e) => {
        if (task && !(e.target as HTMLElement).closest("dialog"))
          ws.worked("task:" + task.id);
      }}
    >
      {panel && (
        <aside>
          <div className="brand">
            <Logo />
            Cheesesauce
          </div>
          {activityControl}
          <WorkspaceNav
            home={showHome}
            search={() => ws.find(true)}
            active={home}
            count={ws.count}
          />
          <button className="new" disabled={locked} onClick={() => go()}>
            <SquarePen />
            New session
            <kbd>{navigator.platform.includes("Mac") ? "⌘" : "Ctrl"} N</kbd>
          </button>
          {features.nav}
          {active && <ProjectsButton key={JSON.stringify(owner)} />}
          <div className="i-rail">
            <button
              className={issues && !task ? "chosen" : ""}
              onClick={() => capture("inbox")}
            >
              <CircleDot />
              Issues
            </button>
            <button
              onMouseDown={(e) => e.preventDefault()}
              title={"New issue (" + shortcut + " I)"}
              aria-label="Quick issue"
              onClick={() => capture("create")}
            >
              <Plus />
            </button>
          </div>
          <button
            className="i-draftlink"
            onClick={() =>
              active && model ? tasks.prepare("local") : show(true)
            }
          >
            <ListChecks /> New local task
          </button>
          <button
            className="i-draftlink"
            onClick={() => (active && model ? showImport(true) : show(true))}
          >
            <GitPullRequest />
            Review local diff
          </button>
          {records.some(pending) && (
            <button className="i-draftlink" onClick={() => capture("drafts")}>
              <ClipboardList />
              Drafts<em>{records.filter(pending).length}</em>
            </button>
          )}
          {!!tasks.list.length && (
            <div className="t-rail">
              <div className="railTitle">
                <ListChecks />
                Tasks
              </div>
              {tasks.list.map((item) => (
                <button
                  key={item.id}
                  className={task?.id === item.id ? "current" : ""}
                  onClick={() => openTask(item.id)}
                  title={item.fix?.title ?? item.issue.title}
                >
                  <span>
                    {item.local ? item.links?.[0]?.display : item.issue.display}{" "}
                    {item.fix?.title ?? item.issue.title}
                  </span>
                  <small>
                    {item.local && "Local · "}
                    {taskStatus(item)}
                  </small>
                </button>
              ))}
            </div>
          )}
          <div className="railTitle">
            <History />
            Recent sessions
          </div>
          {!!state.sessions.length && (
            <label className="search">
              <Search />
              <input
                aria-label="Search sessions"
                placeholder="Search sessions"
                value={search}
                onChange={(e) => filter(e.target.value)}
              />
            </label>
          )}
          <div className="recents">
            {visible.map((s) => (
              <button
                key={s.id}
                disabled={locked}
                className={
                  !home && !issues && !task && selected === s.id
                    ? "current"
                    : ""
                }
                title={s.title}
                onClick={() => go(s.id)}
              >
                <MessageSquare />
                <span>{s.title}</span>
              </button>
            ))}
            {!visible.length && (
              <p>
                {search
                  ? "No matching sessions"
                  : "Your conversations will appear here."}
              </p>
            )}
          </div>
          <PhoneControl />
          <button className="profile" onClick={() => show(true)}>
            <span className="avatar">
              <UserRound />
            </span>
            <span>
              <strong>{active?.label ?? "Account"}</strong>
              <small>{active ? provider.name : "Signed out"}</small>
            </span>
            <Settings2 />
          </button>
        </aside>
      )}
      <main className={home || issues || task ? "i-hidden" : ""}>
        <header>
          <button
            className="icon"
            aria-label="Toggle sidebar"
            onClick={() => toggle(!panel)}
          >
            <PanelLeft />
          </button>
          <span className="title">
            {selectedSession?.title ?? "New session"}
          </span>
          <span
            className="secure"
            title={
              selectedSession?.context
                ? "The agent can request eligible text from your selected snapshot."
                : "Only text and files you send are provided as context."
            }
          >
            <LockKeyhole />
            Read-only files
          </span>
          {!panel && (
            <button onClick={() => capture("inbox")}>
              <CircleDot />
              Issues
            </button>
          )}
          <button
            className="i-header"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => capture("create")}
            title={"New issue from selection (" + shortcut + " I)"}
          >
            <CirclePlus /> New issue
          </button>
          <button
            className="icon"
            aria-label="Connection settings"
            onClick={() => show(true)}
          >
            <Settings2 />
          </button>
        </header>
        {selectedSession && (
          <div
            ref={history}
            className="history"
            onScroll={(e) => {
              const el = e.currentTarget;
              follow.current =
                el.scrollHeight - el.scrollTop - el.clientHeight < 80;
              if (!home && !issues && !task && selected)
                book.put(
                  "position:" + selected,
                  follow.current ? null : el.scrollTop,
                );
            }}
          >
            <section>
              {selectedSession.messages.map((m, i) => (
                <article className={m.role} key={i}>
                  {m.role === "assistant" ? (
                    <>
                      <div className="by">
                        <Logo />
                        {provider.name}
                        <button
                          className="i-capture"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => capture("create", i)}
                          title="Create issue from this response"
                        >
                          <CirclePlus />
                          New issue
                        </button>
                        <button
                          title="Copy response"
                          onClick={async () => {
                            await navigator.clipboard.writeText(m.text);
                            copy(i);
                            setTimeout(() => copy(-1), 1600);
                          }}
                        >
                          {copied === i ? <Check /> : <Clipboard />}
                        </button>
                      </div>
                      <Markdown
                        components={{
                          img: () => null,
                          a: ({ children }) => <span>{children}</span>,
                        }}
                      >
                        {m.text}
                      </Markdown>
                      {m.evidence && <Sources evidence={m.evidence} />}
                    </>
                  ) : (
                    <>
                      {m.files?.map((name, j) => (
                        <div className="file" key={j}>
                          <FileText />
                          {name}
                        </div>
                      ))}
                      {m.text}
                    </>
                  )}
                  {tasks.list
                    .filter(
                      (t) =>
                        t.sourceSession?.session === selectedSession.id &&
                        t.sourceSession.message === i,
                    )
                    .map((t) => (
                      <button
                        className="x-task"
                        key={t.id}
                        onClick={() => openTask(t.id)}
                      >
                        <ListChecks />
                        {t.issue.title}
                        <ArrowUpRight />
                      </button>
                    ))}
                  <div className="i-links">
                    {m.role === "user" && (
                      <button
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => capture("create", i)}
                      >
                        <CirclePlus />
                        New issue
                      </button>
                    )}
                    {records
                      .filter(
                        (d) =>
                          d.source?.session === selectedSession.id &&
                          d.source.message === i,
                      )
                      .map((d) => (
                        <button
                          key={d.id}
                          onClick={() =>
                            d.result
                              ? window.desktop
                                  .issues("open", d.result.url, d.scope)
                                  .catch((e) => warn(e.message))
                              : request({ type: "drafts", draftId: d.id })
                          }
                        >
                          <CircleDot />
                          {d.result?.display ?? "Draft"}{" "}
                          {d.fields.title ?? d.before?.title}
                        </button>
                      ))}
                  </div>
                </article>
              ))}
              {state.running === selectedSession.id && (
                <div className="thinking">
                  <LoaderCircle className="spin" />{" "}
                  {selectedSession.progress ?? provider.name + " is working…"}
                </div>
              )}
            </section>
          </div>
        )}
        <div className={selectedSession ? "dock" : "welcome"}>
          <section>
            {!selectedSession && (
              <div className="intro">
                <Mascot />
                <h1>What are we working on?</h1>
              </div>
            )}
            {banner}
            {highlight && (
              <div className="i-selection">
                <span>Selected text</span>
                <button
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => request({ type: "create", source: highlight })}
                >
                  <CirclePlus />
                  Draft issue
                </button>
                <button
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => request({ type: "ask", source: highlight })}
                >
                  Ask about issues
                </button>
              </div>
            )}
            <div className="composer">
              {active && model && (
                <RepositoryBar
                  planFeature={features.begin}
                  key={JSON.stringify([owner, selected])}
                  owner={{
                    ...owner,
                    session: selectedSession?.id,
                    model: model.id,
                  }}
                  session={selectedSession}
                  locked={locked}
                  bound={async (id) => {
                    const result = await window.desktop.invoke({
                      type: "get",
                    });
                    if (!result.state.sessions.some((s) => s.id === id))
                      throw Error("The session is unavailable.");
                    set(result.state);
                    if (!selected) {
                      book.removeItem("compose:");
                      saved.current.delete("");
                    }
                    select(id);
                    ws.worked("session:" + id);
                    requestAnimationFrame(() => box.current?.focus());
                  }}
                  refresh={async (drafts) => {
                    if (drafts) refreshDrafts((n) => n + 1);
                    set((await window.desktop.invoke({ type: "get" })).state);
                    await tasks.act({ type: "list" });
                    ws.invalidate();
                  }}
                  openTask={openTask}
                  openDraft={async (id) => {
                    const dest = await window.desktop.issues("locate", {
                      session: selectedSession!.id,
                      id,
                    });
                    request({
                      type: "drafts",
                      draftId: id,
                      destination: dest,
                    });
                  }}
                />
              )}
              {!!files.length && (
                <div className="files">
                  {files.map((f, i) => (
                    <button
                      className="file"
                      key={i}
                      onClick={() => attach(files.filter((_, j) => i !== j))}
                      title="Remove attachment"
                    >
                      <FileText />
                      {f.name}
                      <X />
                    </button>
                  ))}
                </div>
              )}
              <textarea
                ref={box}
                aria-label="Message"
                value={draft}
                maxLength={32000}
                onChange={(e) => {
                  write(e.target.value);
                  if (selected) ws.worked("session:" + selected);
                }}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !e.shiftKey &&
                    !e.nativeEvent.isComposing
                  ) {
                    e.preventDefault();
                    send();
                  }
                }}
                placeholder={
                  selectedSession?.context && !selectedSession.messages.length
                    ? "Ask how this repository works…"
                    : selectedSession
                      ? "Ask a follow-up…"
                      : "Ask a question, paste code, or attach a file…"
                }
                rows={selectedSession ? 2 : 3}
              />
              <div className="tools">
                <button
                  className="icon"
                  title="Attach text files"
                  aria-label="Attach files"
                  disabled={locked}
                  onClick={() => act({ type: "attach" })}
                >
                  <Paperclip />
                </button>
                <button
                  className="icon"
                  title="Ask about issues"
                  aria-label="Ask about issues"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => capture("ask", undefined, draft || undefined)}
                >
                  <CircleDot />
                </button>
                <div className="divider" />
                {model ? (
                  <label className="picker">
                    <Terminal />
                    {model.label}
                    <ChevronDown />
                    <select
                      aria-label="Model"
                      disabled={locked}
                      value={model.id}
                      onChange={(e) => pick(e.target.value)}
                    >
                      {provider.models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <button className="provider" onClick={() => show(true)}>
                    <Terminal />
                    {provider.name}
                    <ChevronDown />
                  </button>
                )}
                <div className="spacer" />
                {issueIntent && active && (
                  <button
                    className="i-intent"
                    onClick={() => capture(issueIntent, undefined, draft)}
                  >
                    <CircleDot />
                    {issueIntent === "create"
                      ? "Draft issue"
                      : "Open in Issues"}
                  </button>
                )}
                {running ? (
                  <button
                    disabled={!provider.capabilities.interrupt}
                    className="send"
                    aria-label="Stop response"
                    onClick={() => act({ type: "stop" })}
                  >
                    <Square fill="currentColor" />
                  </button>
                ) : !active ? (
                  loginControl
                ) : !model ? (
                  <button
                    disabled={locked}
                    onClick={() =>
                      act({ type: "models", provider: provider.id })
                    }
                  >
                    {busy ? "Connecting…" : "Retry models"}
                  </button>
                ) : (
                  <button
                    className="send"
                    aria-label="Send message"
                    disabled={!draft.trim() || locked}
                    onClick={send}
                  >
                    <ArrowUp />
                  </button>
                )}
              </div>
            </div>
            {!selectedSession && (
              <div className="ideas">
                <button
                  onClick={() =>
                    capture(
                      "ask",
                      undefined,
                      "Triage these issues. Group related reports and suggest next steps.",
                    )
                  }
                >
                  <CircleDot />
                  Triage issues
                </button>
                {ideas.map((idea) => (
                  <button
                    key={idea.label}
                    onClick={() => {
                      write(idea.text + draft);
                      box.current?.focus();
                    }}
                  >
                    <idea.icon />
                    {idea.label}
                  </button>
                ))}
              </div>
            )}
            <div className="foot">
              {active ? (
                <>
                  {provider.planLabel} · {usage}
                </>
              ) : busy === "login" ? (
                "Finish signing in through your browser."
              ) : (
                provider.loginHint
              )}
            </div>
          </section>
        </div>
      </main>
      {home && !task && pull && restored === book && (
        <PullReview
          start={async (id) => {
            await tasks.act({ type: "list" });
            setPull(undefined);
            openTask(id);
          }}
          agent={
            active && provider && model
              ? { name: provider.name, model: model.id }
              : undefined
          }
          owner={owner}
          item={pull}
          initialFocus={pullFocus}
          initialThread={fixThread}
          back={showHome}
          capture={(text) => capture("create", undefined, text)}
          toggle={() => toggle(!panel)}
        />
      )}
      {home && !task && !pull && (
        <Home
          review={reviewPull}
          openTask={openTask}
          fromUrl={async (url) => {
            const id = ++navigation.current;
            const { resolvedKey } = await window.desktop.reading(owner, {
              type: "resolvePull",
              url,
            });
            if (id === navigation.current && resolvedKey) {
              focusPull(undefined);
              setPull(resolvedKey);
            }
          }}
          key={"home:" + JSON.stringify(owner)}
          {...ws.props}
          refresh={() => {
            features.refreshTargets();
            void ws.props.refresh();
          }}
          items={features.home(ws.items)}
          open={openItem}
          toggle={() => toggle(!panel)}
          quick={
            <>
              <button onClick={() => go()}>New session</button>
              <button onClick={() => capture("create")}>New issue</button>
              <button
                onClick={() =>
                  active && model ? tasks.prepare("local") : show(true)
                }
              >
                New local task
              </button>
              <button
                onClick={() =>
                  active && model ? showImport(true) : show(true)
                }
              >
                Review local diff
              </button>
            </>
          }
        />
      )}
      {active && features.modal}
      {groupSeed && active && (
        <Combine
          seed={groupSeed.task}
          tasks={tasks.list}
          act={tasks.act}
          capacity={tasks.capacity}
          book={book}
          close={() => combine(undefined)}
          open={(id) => openTask(id)}
        />
      )}
      {activityOpen && active && (
        <ActivityPanel
          entries={entries}
          combine={() => {
            displayActivity(false);
            combine({});
          }}
          limit={tasks.limit}
          act={tasks.act}
          close={() => displayActivity(false)}
          open={visitActivity}
        />
      )}
      {ws.search && (
        <Switcher
          items={[...features.items, ...ws.items]}
          open={openItem}
          close={() => ws.find(false)}
        />
      )}
      {tasks.setup && (
        <Setup
          source={tasks.setup}
          act={tasks.act}
          close={() => tasks.prepare(undefined)}
          configure={() => {
            tasks.prepare(undefined);
            show(true);
          }}
          agent={
            active && model
              ? {
                  provider: provider.id,
                  account: active.id,
                  model: model.id,
                  name: provider.name,
                }
              : undefined
          }
        />
      )}
      {importing && model && (
        <ImportReview
          act={tasks.act}
          model={model.id}
          account={owner.account}
          provider={provider.id}
          close={() => showImport(false)}
        />
      )}
      {task?.phase === "review" && task.revision ? (
        <Review
          combine={() => combine({ task })}
          source={(id) => visitActivity({ view: { kind: "task", id } })}
          openPR={openFixPR}
          related={
            <>
              {task.sourceSession?.session && (
                <button onClick={() => origin(task.sourceSession!)}>
                  <MessageSquare />
                  Source session
                </button>
              )}
              {task.fix && (
                <button onClick={openFixPR}>
                  Review PR #{task.fix.key.number}
                </button>
              )}
              {features.back(task)}
              <Related tasks={tasks} />
            </>
          }
          book={book}
          report={report}
          onReportOpened={() => setReport(false)}
          reviewTarget={features.reviewTarget(task)}
          featureDelivery={features.destination(task)}
          key={reviewKey(task)}
          task={task}
          act={tasks.act}
          fromActivity={!!previousActivity.current}
          fromHome={returnHome.current}
          back={leaveTask}
          toggle={() => toggle(!panel)}
          capture={(text) => capture("create", undefined, text)}
          update={async () => {
            const pull = task.delivery!.pull!.url;
            const desk = await window.desktop.issues("state", undefined);
            if (!sameScope(desk.scope, task.scope))
              throw Error(
                "Select " +
                  task.scope.project.name +
                  " in Issues with the original account first.",
              );
            if (
              desk.drafts.some(
                (d) =>
                  d.source?.pull === pull && d.before?.id === task.issue.id,
              )
            )
              throw Error("This update is already in Drafts or Activity.");
            const before = await window.desktop.issues(
              "detail",
              { key: task.issue.key },
              task.scope,
            );
            if (before.id !== task.issue.id)
              throw Error("The original issue changed. Check the tracker.");
            request({
              type: "create",
              update: {
                scope: task.scope,
                proposal: {
                  kind: "comment",
                  before,
                  source: { pull },
                  fields: {
                    body:
                      "I opened a draft pull request for this issue. " + pull,
                  },
                },
              },
            });
          }}
        />
      ) : (
        task && (
          <TaskView
            capacity={tasks.capacity}
            related={
              <>
                {task.sourceSession?.session && (
                  <button onClick={() => origin(task.sourceSession!)}>
                    <MessageSquare />
                    Source session
                  </button>
                )}
                {task.fix && (
                  <button onClick={openFixPR}>
                    Review PR #{task.fix.key.number}
                  </button>
                )}
                {features.back(task)}
                <Related tasks={tasks} />
              </>
            }
            key={task.id}
            task={task}
            book={book}
            act={tasks.act}
            fromActivity={!!previousActivity.current}
            fromHome={returnHome.current}
            back={leaveTask}
            toggle={() => toggle(!panel)}
            capture={() => capture("create")}
          />
        )
      )}
      <IssueWorkspace
        draftRefresh={draftRefresh}
        fromHome={returnHome.current}
        unavailable={() => {
          showHome();
          ws.warn(
            "The previous tracker project could not be verified. Reconnect through Issues.",
          );
        }}
        invalidate={ws.invalidate}
        book={book}
        key={JSON.stringify(owner)}
        backlog={(scope, selected) =>
          active &&
          model && (
            <BacklogButton
              key={JSON.stringify([owner, scope])}
              owner={{ ...owner, model: model.id }}
              tasks={tasks.list}
              scope={scope}
              selected={selected}
              open={features.fromBacklog}
              single={(issue) => tasks.prepare({ scope, issue })}
            />
          )
        }
        taskLinks={(scope, issue) => (
          <TaskLinks
            scope={scope}
            issue={issue}
            tasks={tasks.list}
            act={tasks.act}
            open={tasks.select}
          />
        )}
        plan={(scope, issue) => tasks.prepare({ scope, issue })}
        active={issues && !task && !home}
        intent={intent}
        activate={(v) => {
          if (v) {
            if (home) returnHome.current = true;
            setHome(false);
            tasks.select("");
          } else if (returnHome.current) {
            showHome();
            return;
          }
          activate(v);
        }}
        toggle={() => toggle(!panel)}
        agent={
          active && model
            ? {
                provider: provider.id,
                model: model.id,
                name: provider.name,
                plan: provider.planLabel,
              }
            : undefined
        }
        configure={() => show(true)}
        status={track}
        origin={origin}
        suspended={settings || provider.welcome}
      />
      {(settings || provider.welcome) && (
        <dialog
          ref={(node) => {
            if (node && !node.open) node.showModal();
          }}
          aria-label={
            provider.welcome ? provider.welcomeTitle : "Connection settings"
          }
          onCancel={(e) => {
            e.preventDefault();
            show(false);
          }}
          className="scrim"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) show(false);
          }}
        >
          <div className="modal">
            {provider.welcome ? (
              <>
                <ShieldCheck />
                <h2>{provider.welcomeTitle}</h2>
                <p>{provider.welcomeDetail}</p>
                {usage}
                <button
                  className="confirm"
                  onClick={() =>
                    act({ type: "welcome", provider: provider.id })
                  }
                >
                  Got it
                </button>
              </>
            ) : (
              <>
                <div className="row">
                  <h2>Connection settings</h2>
                  <button aria-label="Close" onClick={() => show(false)}>
                    <X />
                  </button>
                </div>
                <div className="row">
                  <strong>Agent</strong>
                  <label className="picker">
                    {provider.name}
                    {state.providers.length > 1 && <ChevronsUpDown />}
                    <select
                      aria-label="Agent"
                      disabled={
                        locked ||
                        !!selectedSession ||
                        state.providers.length < 2
                      }
                      value={provider.id}
                      onChange={(e) => {
                        choose(e.target.value);
                        pick("");
                      }}
                    >
                      {state.providers.map((p) => (
                        <option value={p.id} key={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <p>
                  Use your plan to ask questions about code. Prompts and
                  attached text go to the provider. Session history stays on
                  this computer.
                </p>
                {!provider.persistent && (
                  <p className="warning">
                    <KeyRound />
                    No secure keychain available. Sign in again after quitting.
                  </p>
                )}
                {provider.accounts.map((a) => (
                  <div className="row" key={a.id}>
                    <span>
                      {a.label} <small>· {a.id.slice(0, 5)}</small>
                    </span>
                    {a.id === active?.id ? (
                      <button
                        disabled={locked}
                        onClick={() =>
                          act({ type: "logout", provider: provider.id })
                        }
                      >
                        <LogOut />
                        Sign out
                      </button>
                    ) : (
                      <button disabled={locked} onClick={() => login(a.id)}>
                        {a.connected ? "Switch" : "Sign in"}
                      </button>
                    )}
                  </div>
                ))}
                {state.taskProviders?.map((p) => (
                  <section key={p.id} className="agent-connection">
                    <div className="row">
                      <strong>{p.name}</strong>
                      <small>
                        {p.active
                          ? "Verified for tasks and reviews"
                          : "Tasks and reviews"}
                      </small>
                    </div>
                    <p>
                      {p.active
                        ? [
                            p.accounts.find((a) => a.id === p.active)?.label,
                            p.planLabel,
                            p.models[0]?.label,
                          ].join(" · ")
                        : p.loginHint}
                    </p>
                    <button
                      className="connect"
                      disabled={locked}
                      onClick={() =>
                        act({
                          type: p.active ? "logout" : "login",
                          provider: p.id,
                        })
                      }
                    >
                      {p.active ? "Disconnect from Cheesesauce" : p.loginLabel}
                    </button>
                  </section>
                ))}
                {banner}
                <div className="row">
                  {busy === "login" ? (
                    loginControl
                  ) : (
                    <button
                      disabled={locked}
                      className="connect"
                      onClick={() => login()}
                    >
                      {provider.accounts.length
                        ? "Add account"
                        : provider.loginLabel}
                      <ArrowUpRight />
                    </button>
                  )}
                  {usage}
                </div>
              </>
            )}
          </div>
        </dialog>
      )}
    </div>
  );
  return (
    <>
      <AgentContext.Provider
        value={{
          providers: [provider, ...(state.taskProviders ?? [])],
          settings: () => show(true),
        }}
      >
        <ProjectContext.Provider value={owner}>
          {!panel && activityControl}
          {shell}
        </ProjectContext.Provider>
      </AgentContext.Provider>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
