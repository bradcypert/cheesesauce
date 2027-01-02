import { StorageButton, StorageProvider } from "./archive/Storage";
import { SavedReview } from "./archive/Review";
import { taskItem as archivedItem } from "./workspace/model";
import { ScheduleProvider } from "./schedules/view";
import {
  MemoryProvider,
  MemoryPicker,
  MemoryNotice,
  useGuidance,
} from "./memory/view";
import {
  DesktopSettings,
  useDisplay,
  type DesktopPanel,
} from "./design/Desktop";
import { ChatContext, LiveChat } from "./design/ContextPreview";
import { Gallery } from "./design/Gallery";
import { AgentIdentity, AgentText } from "./design/Agent";
import { Button, Note } from "./design/Controls";
import { Ideas, type Start as IdeaStart } from "./ideas/view";
import { Modal } from "./design/Controls";
import { ScreenContext, useScreens } from "./workspace/Screen";
import { AgentContext } from "./tasks/AgentPicker";
import { ProjectContext, CurrentProject } from "./projects/view";
import { BacklogButton } from "./backlog/view";
import { useFeatures } from "./features/view";
import type { Task } from "./tasks/types";
import { Combine } from "./combine/view";
import { RepositoryBar, Sources } from "./explore/view";
import { activity, ActivityButton, ActivityPanel } from "./workspace/Activity";
import {
  reviewKey,
  withComment,
  type ReviewDestination,
} from "./workspace/model";
import { ProjectRail, useCatalog, sectionPage } from "./workspace/ProjectRail";
import { useNavigation } from "./workspace/navigation";
import {
  projectIndex,
  savedLocation,
  sections,
  taskPull,
  type Section,
} from "./workspace/projects";
import { matches, type Project, type Link } from "./projects/model";
import { Jump } from "./workspace/Jump";
import { Home } from "./workspace/view";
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
  ArrowUp,
  ArrowUpRight,
  ChevronDown,
  ChevronsUpDown,
  Check,
  Clipboard,
  CodeXml,
  FileText,
  LockKeyhole,
  LogOut,
  MessageSquare,
  PanelLeft,
  Paperclip,
  Settings2,
  Square,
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

import { Related } from "./delivery/lifecycle";
import { IssueWorkspace, type Intent } from "./issues/workspace";
import { sameScope, pending, type Draft, type Source } from "./issues/types";

import { Mascot } from "./art";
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
  const display = useDisplay();
  const [desktop, showDesktop] = useState<DesktopPanel>();
  const screens = useScreens();
  const nav = useNavigation();
  const { place, home, issues, pull, previousActivity, returnTo } = nav;
  const [intent, request] = useState<Intent>();
  const [trackerChoice, setTrackerChoice] = useState<Intent>();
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

  const [panel, toggle] = useState(true);
  const [gallery, showGallery] = useState(false);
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
  function visitActivity(i: Pick<Item, "view" | "destination">) {
    if (!screens.stack.leave()) return;
    displayActivity(false);
    const id = i.view?.id;
    if (!id) return;
    if (id !== tasks.id) {
      previousActivity.current = {
        task: tasks.id,
        place,
        returnTo: returnTo.current,
      };
      openTask(id, i.destination, true);
    } else setDestination(i.destination);
  }
  const task = tasks.task;
  const [pullFocus, focusPull] = useState<AuthorTarget>();
  const [fixThread, focusFixThread] = useState<string>();
  const [destination, setDestination] = useState<ReviewDestination>();
  const owner = useMemo(
    () => ({ provider: provider?.id ?? "", account: active?.id ?? "" }),
    [provider?.id, active?.id],
  );
  const catalog = useCatalog(owner);
  const projects = catalog?.projects ?? [];
  const project = projects.find((p) => p.id === place.project);
  const ws = useWorkspace(
    owner,
    home && !pull && !task,
    state,
    tasks.list,
    project?.id,
  );
  const { book } = ws;
  const [idea, openIdea] = useState<
    IdeaStart & { account: string; provider: string }
  >();
  const startWork = () =>
    active && model ? openIdea({ ...owner, work: true }) : show(true);
  const visitIdeas = (id?: string) =>
    active && model
      ? openIdea({
          ...owner,
          id,
          session:
            !id &&
            place.kind === "session" &&
            selectedSession?.account === owner.account &&
            selectedSession.provider === owner.provider
              ? selectedSession
              : undefined,
        })
      : show(true);
  const features = useFeatures({
    activityOpen,
    acceptances: tasks.acceptances,
    idea: visitIdeas,
    homeVisible: home && !pull && !task,
    book,
    tasks: tasks.list,
    act: tasks.act,
    owner,
    capacity: tasks.capacity,
    open: openTask,
    followUp: (followUp) => tasks.prepare({ followUp }),
  });
  const sessionProjects = { ...catalog?.sessions };
  for (const session of state.sessions)
    if (
      !session.context &&
      session.provider === owner.provider &&
      session.account === owner.account
    )
      sessionProjects[session.id] =
        session.memoryProject ?? book.get("chat-project:" + session.id, "");
  const index = projectIndex(
    owner,
    projects,
    sessionProjects,
    tasks.list,
    features.records,
  );
  useLayoutEffect(() => {
    if (project && project.id === place.project)
      book.put("recent-project:" + project.id, Date.now());
  }, [book, project?.id]);
  const priorOwner = useRef(owner);
  const [restored, restore] = useState<typeof book>();
  const navigation = useRef(0);
  const follow = useRef(true);
  const composeKey =
    selected ??
    (place.kind === "session" && place.project
      ? "project:" + place.project
      : "");
  const [association, associate] = useState<{
    session: string;
    project: string;
  }>();
  const unbound =
    selectedSession &&
    !selectedSession.context &&
    !selectedSession.memoryProject;
  const associated =
    unbound && association?.session === selectedSession.id
      ? association.project
      : undefined;
  const chatProject = selectedSession
    ? projects.find(
        (p) =>
          p.id ===
          (selectedSession.context
            ? catalog?.sessions[selectedSession.id]
            : (selectedSession.memoryProject ?? associated)),
      )
    : place.kind === "session"
      ? project
      : undefined;
  const chatMemory = useGuidance(
    owner,
    chatProject,
    draft,
    [...(selectedSession?.context?.edits ?? []), ...files.map((f) => f.name)],
    composeKey + ":" + selectedSession?.messages.length,
  );
  function clearNavigation() {
    navigation.current++;
    previousActivity.current = undefined;
    focusFixThread(undefined);
    focusPull(undefined);
    tasks.select("");
    setDestination(undefined);
    ws.find(undefined);
    ws.inspect(undefined);
    returnTo.current = undefined;
  }
  function showHome() {
    if (!screens.stack.leave()) return;
    clearNavigation();
    nav.set(nav.board());
  }
  function board(section: Section, p = project) {
    if (!screens.stack.leave()) return;
    clearNavigation();
    nav.set(nav.board(section, p));
  }
  function backToList() {
    const to = returnTo.current;
    clearNavigation();
    if (!to) {
      nav.set(nav.board(place.section, project));
      return;
    }
    const { parent, ...target } = to;
    returnTo.current = parent;
    if (target.kind === "task" && target.id) tasks.select(target.id);
    nav.set(target);
  }
  function openPull(key: PullKey, focus?: AuthorTarget, p?: Project) {
    const previous = task
      ? nav.origin()
      : home && !pull
        ? place
        : nav.board("Pull requests", p);
    clearNavigation();
    returnTo.current = previous;
    focusPull(focus);
    nav.set({
      ...nav.board(p ? "Pull requests" : place.section, p),
      pull: key,
    });
  }
  function openFixPR() {
    if (!task) return;
    const key = taskPull(task);
    if (!key) return;
    const thread = task.fix?.items
      .find((i) => i.id.startsWith("thread-"))
      ?.id.slice(7);
    openPull(
      key,
      task.delivery?.ci?.failed?.length || !thread ? "Checks" : "Threads",
      project,
    );
    focusFixThread(thread);
  }
  function openTask(
    id: string,
    target?: ReviewDestination,
    fromActivity = false,
  ) {
    if (!fromActivity) previousActivity.current = undefined;
    navigation.current++;
    returnTo.current = home || issues ? nav.origin() : undefined;
    const p = index.member({ view: { kind: "task", id } }, project);
    nav.set({ kind: "task", id, project: p?.id });
    tasks.select(id);
    setDestination(target);
  }
  function switchProject(p?: Project) {
    if (!p) {
      showHome();
      return;
    }
    if (!screens.stack.leave()) return;
    const { feature, ...v } = savedLocation(
      book,
      p,
      index,
      state.sessions.map((s) => s.id),
    );
    clearNavigation();
    if (feature && index.member({ feature }, p) === p) features.resume(feature);
    if (v.kind === "issues" && v.link) {
      nav.set(nav.board("Issues", p));
      void openTracker(v.link, p);
    } else if (v.kind === "session") {
      go(v.id, p, false);
    } else {
      if (v.kind === "task") tasks.select(v.id!);
      nav.set({ ...v, project: p.id });
      if (v.kind === "task" || v.pull)
        returnTo.current = nav.board(v.pull ? "Pull requests" : "Tasks", p);
    }
  }
  async function openTracker(
    link: Link,
    p: Project,
    type: Intent["type"] = "inbox",
    source?: Intent,
  ) {
    const token = ++navigation.current;
    try {
      const destination = await window.desktop.issues("connect", {
        provider: link.provider,
        project: link.name,
        link,
      });
      if (token !== navigation.current) return;
      if (!destination.scope || !matches(link, destination.scope))
        throw Error("Tracker identity changed.");
      request({ ...source, type, destination, resume: true });
    } catch (e) {
      if (token !== navigation.current) return;
      board("Issues", p);
      ws.warn(
        e instanceof Error ? e.message : "Could not reopen the linked tracker.",
      );
    }
  }
  function visit(section: Section) {
    if (section === "Issues" && !project) {
      capture("inbox");
      return;
    }
    board(section);
  }
  useLayoutEffect(() => {
    navigation.current++;
    const carry =
      !!active && !priorOwner.current.account && !book.getItem("view");
    priorOwner.current = owner;
    combine(undefined);
    previousActivity.current = undefined;
    displayActivity(false);
    request(undefined);
    mark(undefined);
    track([]);
    saved.current.clear();

    if (!carry) attach([]);
    pick("");
    setDestination(undefined);
    returnTo.current = undefined;
    setTrackerChoice(undefined);
    const view = book.get<View>(
      "view",
      active && !draft && !files.length
        ? { kind: "workspace", section: "Overview" }
        : { kind: "session" },
    );
    if (view.kind === "workspace" && !sections.includes(view.section!))
      view.section = "Overview";
    const previous = book.get<string | undefined>("conversation", undefined);
    const id =
      view.kind === "session"
        ? view.id
        : state.sessions.some((s) => s.id === previous)
          ? previous
          : undefined;
    select(id);
    if (!carry)
      write(
        book.get(
          "compose:" +
            (id ??
              (view.kind === "session" && view.project
                ? "project:" + view.project
                : "")),
          "",
        ),
      );
    nav.set(view);
    if (view.pull) returnTo.current = { ...view, pull: undefined };
    if (view.kind === "task" && view.project)
      returnTo.current = {
        kind: "workspace",
        section: "Tasks",
        project: view.project,
      };
    tasks.select(view.kind === "task" ? (view.id ?? "") : "");
    restore(book);
  }, [book]);
  useLayoutEffect(() => {
    if (!task || restored !== book) return;
    if (place.kind !== "task" || place.id !== task.id) {
      returnTo.current = home || issues ? nav.origin() : undefined;
      const p = index.member({ view: { kind: "task", id: task.id } }, project);
      nav.set({ kind: "task", id: task.id, project: p?.id });
    }
  }, [task?.id, restored, book]);
  useLayoutEffect(() => {
    if (
      restored !== book ||
      !provider ||
      !tasks.ready ||
      provider.welcome ||
      (active && !catalog)
    )
      return;
    if (place.project && !project) {
      showHome();
      ws.warn(
        "The saved project is unavailable. Your work is still listed here.",
      );
      return;
    }
    if ((tasks.id && !task) || (selected && !selectedSession)) {
      select(undefined);
      write("");
      showHome();
      ws.warn(
        "The previous item is unavailable for this account. Find another item below.",
      );
      return;
    }
    if (task && place.kind !== "task") return;
    const view: View =
      place.kind === "session" ? { ...place, id: selected } : place;
    if (
      project &&
      ((view.kind === "workspace" && !view.pull) ||
        (view.kind === "issues" && view.link) ||
        (view.kind === "session" && !view.id) ||
        index.includes(project, view))
    )
      book.put(
        "place:" + project.id,
        features.current &&
          index.member({ feature: features.current }, project) === project
          ? { ...view, feature: features.current }
          : view,
      );

    book.put("view", view);
    book.put("conversation", selected);
    if (view.id) book.put("visit:" + view.kind + ":" + view.id, Date.now());
  }, [
    restored,
    features.current,
    place,
    catalog,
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
    if (restored === book && active && place.kind === "session") {
      book.put("compose:" + composeKey, draft || null);
      saved.current.set(composeKey, { draft, files });
    }
  }, [book, restored, draft, files, composeKey, place.kind, active?.id]);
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
    const key = {
      host: item.scope.provider,
      account: item.account,
      repository: item.scope.project.name,
      repositoryId: item.scope.project.id,
      number: Number(item.display.split("#").at(-1)),
    };
    openPull(key, focus, index.member({ source: item, pull: key }, project));
  }
  async function openItem(item: Item) {
    if (!screens.stack.leave()) return;
    ws.find(undefined);
    ws.warn("");
    ws.inspect(undefined);
    if (item.pull) {
      openPull(item.pull, undefined, index.member(item, project));
      return;
    }
    if (item.feature) {
      if (place.section === "Features") features.resume(item.feature);
      else features.openFeature(item.feature);
      return;
    }
    const v = item.view,
      r = item.source;
    if (v?.kind === "task" && v.id) {
      openTask(v.id, item.destination);
      return;
    }
    if (v?.kind === "session") {
      go(v.id, index.member(item, project), true);
      return;
    }
    if (!r) return;
    if (r.authored) return reviewPull(r);
    if (!home || pull) showHome();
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
      tasks.select(restore.task);
      nav.set(restore.place);
      focusPull(undefined);
      returnTo.current = restore.returnTo;
      setDestination(undefined);
      return;
    }
    if (returnTo.current) {
      backToList();
      return;
    }
    tasks.select("");
    nav.set({ kind: task?.local ? "session" : "issues" });
  }
  const running = !!state.running;
  const locked = running || !!busy;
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
    if (type !== "create" && !screens.stack.leave()) return;
    const standalone = screens.stack.active();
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
    const chat = !standalone && place.kind === "session" && !task;
    if (chat && selectedText && highlight) message = highlight.message;
    const source: Intent = {
      type,
      standalone,
      source:
        !standalone && task
          ? {
              issue: task.local ? undefined : task.issue,
              excerpt: text ?? selectedText,
            }
          : chat
            ? { session: selectedSession?.id, message, excerpt }
            : { excerpt },
      text:
        text ??
        (chat && type === "create" && message === undefined && !excerpt
          ? draft || undefined
          : undefined),
    };
    if (project && (!issues || standalone)) {
      if (!project.links.length) request({ ...source, pickTracker: true });
      else if (project.links.length === 1)
        void openTracker(project.links[0], project, type, source);
      else setTrackerChoice(source);
    } else request(source);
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
      nav.set({ kind: "session" });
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
        chatMemory.reset();
        book.removeItem("compose:" + composeKey);
        const next = r.state.running ?? r.state.sessions[0]?.id;
        if (next) {
          ws.worked("session:" + next);
          if (chatProject) book.put("chat-project:" + next, chatProject.id);
          associate(undefined);
        }
        saved.current.delete(composeKey);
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
  function go(id?: string, p: Project | undefined = project, remember = true) {
    if (busy || !screens.stack.leave()) return;
    if (id) p = index.member({ view: { kind: "session", id } }, project);
    clearNavigation();
    if (remember && home) returnTo.current = place;
    if (place.kind === "session")
      saved.current.set(composeKey, { draft, files });
    const key = id ?? (p ? "project:" + p.id : "");
    const existing = saved.current.get(key);
    nav.set({ kind: "session", project: p?.id, id });
    follow.current = true;
    select(id);
    attach(existing?.files ?? []);
    write(existing?.draft ?? book.get("compose:" + key, ""));
    pick("");
    warn("");

    box.current?.focus();
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      if (
        !document.querySelector('dialog[open],[role="dialog"]') &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        (e.key === "F1" ||
          (e.key === "?" &&
            !(e.target as HTMLElement)?.closest?.(
              "input,textarea,select,[contenteditable]",
            )))
      ) {
        e.preventDefault();
        showDesktop("Keyboard shortcuts");
        return;
      }
      if (document.querySelector('dialog[open],[role="dialog"]') && !settings)
        return;
      if ((e.ctrlKey || e.metaKey) && !settings && !provider?.welcome) {
        if (e.shiftKey && e.key.toLowerCase() === "n") {
          e.preventDefault();
          startWork();
          return;
        }
        if (e.shiftKey && e.key.toLowerCase() === "p" && active) {
          e.preventDefault();
          ws.find("Projects");
          return;
        }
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
          ws.find("Work");
          return;
        }
      }
      if (e.key === "Escape") {
        if (settings) show(false);
        else if (screens.stack.back()) e.preventDefault();
        else if (task) leaveTask();
        else if (returnTo.current || pull) backToList();
        else if (issues) nav.set({ kind: "session" });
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
    if (
      !chatMemory.blocked &&
      !locked &&
      !settings &&
      !provider.welcome &&
      model &&
      draft.trim()
    )
      void act({
        type: "send",
        session: selectedSession?.id,
        associate: !!associated,
        memory: chatMemory.selection,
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
    <div className="error">
      <Note clearLabel="Dismiss" tone="danger" clear={() => warn("")}>
        {error}
      </Note>
    </div>
  );
  const activityControl = active && (
    <ActivityButton
      decisions={features.decisions}
      compact={!panel}
      entries={entries}
      open={() => displayActivity(true)}
    />
  );
  const create = {
    work: startWork,
    idea: () => visitIdeas(),
    session: () => go(),
    issue: () => capture("create"),
    drafts: () => capture("drafts"),
    task: () => {
      if (screens.stack.leave())
        active && model ? tasks.prepare("local") : show(true);
    },
    review: () => {
      if (screens.stack.leave())
        active && model ? showImport(true) : show(true);
    },
  };
  const overview = features.home(ws.items);
  const section = place.section;
  const page = sectionPage(
    section,
    project,
    create,
    features.list,
    openTracker,
    () => capture("inbox"),
  );
  const related = task && (
    <>
      {task.sourceSession?.session && (
        <button onClick={() => origin(task.sourceSession!)}>
          <MessageSquare />
          Source session
        </button>
      )}
      {taskPull(task) && (
        <button onClick={openFixPR}>Review PR #{taskPull(task)!.number}</button>
      )}
      {task.sourceSession?.idea && (
        <button onClick={() => visitIdeas(task.sourceSession?.idea)}>
          Source idea
        </button>
      )}
      {features.back(task)}
      <Related tasks={tasks} />
    </>
  );
  const shell = (
    <div
      className={active ? "shell has-activity" : "shell"}
      onChange={(e) => {
        if (
          task &&
          !task.archived &&
          !(e.target as HTMLElement).closest("dialog")
        )
          ws.worked("task:" + task.id);
      }}
    >
      <div ref={screens.ref} className="screen-outlet" />
      {panel && (
        <ProjectRail
          help={() => showDesktop("Keyboard shortcuts")}
          project={project}
          change={() => ws.find("Projects")}
          current={features.active ? "Features" : task ? "Tasks" : nav.current}
          visit={visit}
          home={showHome}
          search={() => ws.find("Work")}
          activity={activityControl}
          drafts={
            records.filter(
              (d) =>
                pending(d) &&
                (!project || project.links.some((l) => matches(l, d.scope))),
            ).length
          }
          create={create}
          account={active?.label}
          provider={provider.name}
          settings={() => show(true)}
          locked={locked}
        />
      )}
      {trackerChoice && project && (
        <Modal
          title="Choose tracker"
          narrow
          close={() => setTrackerChoice(undefined)}
        >
          <div className="i-pad">
            {project.links.map((link) => (
              <button
                key={JSON.stringify(link)}
                onClick={() => {
                  setTrackerChoice(undefined);
                  void openTracker(
                    link,
                    project,
                    trackerChoice.type,
                    trackerChoice,
                  );
                }}
              >
                {link.provider} · {link.name}
              </button>
            ))}
          </div>
        </Modal>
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
                        <AgentIdentity>{provider.name}</AgentIdentity>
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
                      {chatProject && (
                        <MemoryNotice
                          choice={chatMemory}
                          source={selectedSession.id}
                          message={i}
                        />
                      )}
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
                <LiveChat
                  key={selectedSession.id}
                  progress={selectedSession.progress}
                  name={provider.name}
                />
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
                  handoff={{
                    act: tasks.act,
                    project: chatProject,
                    brief: (picked, seed) =>
                      openIdea({
                        ...owner,
                        session: selectedSession,
                        picked,
                        seed,
                      }),
                  }}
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
                      book.removeItem("compose:" + composeKey);
                      saved.current.delete(composeKey);
                    }
                    select(id);
                    window.dispatchEvent(new Event("projects-updated"));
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
              {!issueIntent && unbound && projects.length > 0 && (
                <select
                  className="mem-associate"
                  aria-label="Associate chat with project on send"
                  value={associated ?? ""}
                  onChange={(e) =>
                    associate({
                      session: selectedSession.id,
                      project: e.target.value,
                    })
                  }
                >
                  <option value="">No project memory</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      Link on send · {p.name} · {p.root}
                    </option>
                  ))}
                </select>
              )}
              {!issueIntent && chatProject && (
                <MemoryPicker
                  choice={chatMemory}
                  agent={provider.name + " · " + active?.label}
                />
              )}
              <AgentText
                submit={send}
                ref={box}
                aria-label="Message"
                value={draft}
                maxLength={32000}
                onChange={(e) => {
                  write(e.target.value);
                  if (selected) ws.worked("session:" + selected);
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
                {model && active && !issueIntent && (
                  <ChatContext
                    memory={chatMemory.items}
                    session={selectedSession}
                    files={files}
                    message={draft}
                    agent={provider.name + " · " + model.label}
                  />
                )}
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
                  <Button
                    kind="secondary"
                    disabled={!provider.capabilities.interrupt}
                    className="send"
                    aria-label="Stop response"
                    onClick={() => act({ type: "stop" })}
                  >
                    <Square fill="currentColor" />
                  </Button>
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
                  <Button
                    kind="agent"
                    className="send"
                    aria-label="Send message"
                    disabled={
                      !draft.trim() ||
                      locked ||
                      (!issueIntent && chatMemory.blocked)
                    }
                    onClick={send}
                  >
                    <ArrowUp />
                  </Button>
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
          back={backToList}
          backLabel={
            returnTo.current?.kind === "task"
              ? "task"
              : returnTo.current?.section
          }
          capture={(text) => capture("create", undefined, text)}
          toggle={() => toggle(!panel)}
        />
      )}
      {home && !task && !pull && (
        <Home
          records={{
            owner,
            projectName: project?.name,
            tasks: tasks.list,
            sessions: state.sessions,
            features: features.records,
          }}
          review={reviewPull}
          openTask={openTask}
          fromUrl={async (url) => {
            const id = ++navigation.current;
            const { resolvedKey } = await window.desktop.reading(owner, {
              type: "resolvePull",
              url,
            });
            if (id === navigation.current && resolvedKey) {
              openPull(
                resolvedKey,
                undefined,
                index.member({ pull: resolvedKey }, project),
              );
            }
          }}
          archived={tasks.list
            .filter(
              (t) =>
                t.archived &&
                (!project ||
                  index.includes(project, { kind: "task", id: t.id })),
            )
            .map(archivedItem)
            .map(index.locate)}
          page={page}
          key={(page?.key ?? "home") + JSON.stringify(owner)}
          {...ws.props}
          refresh={() => {
            features.refreshTargets();
            void ws.props.refresh();
          }}
          error={ws.props.error || catalog?.error || ""}
          items={
            section
              ? index.rows(section, project, ws.items, overview)
              : overview.map(index.locate)
          }
          open={openItem}
          toggle={() => toggle(!panel)}
          quick={
            <>
              <button onClick={startWork}>Start new work</button>
              <button onClick={create.session}>Start a conversation</button>
              <button onClick={() => capture("create")}>New issue</button>
              <button
                onClick={() =>
                  active && model ? tasks.prepare("local") : show(true)
                }
              >
                Create a local task
              </button>
              <button
                onClick={() =>
                  active && model ? showImport(true) : show(true)
                }
              >
                Review a local diff
              </button>
            </>
          }
        />
      )}
      {active && features.modal}
      {active &&
        model &&
        idea &&
        idea.account === owner.account &&
        idea.provider === owner.provider && (
          <Ideas
            owner={owner}
            model={model.id}
            projects={projects}
            project={project?.id}
            start={idea}
            task={(title, body, project) => {
              if (!screens.stack.leave()) return;
              openIdea(undefined);
              tasks.prepare({ followUp: { title, body, project } });
            }}
            close={() => openIdea(undefined)}
            feature={async (id, batch) => {
              await features.fromBacklog(id, batch);
              openIdea(undefined);
            }}
          />
        )}
      {groupSeed && active && (
        <Combine
          seed={groupSeed.task}
          tasks={tasks.list.filter((t) => !t.archived)}
          act={tasks.act}
          capacity={tasks.capacity}
          book={book}
          close={() => combine(undefined)}
          open={(id) => openTask(id)}
        />
      )}
      {activityOpen && active && (
        <ActivityPanel
          decisions={features.decisions}
          entries={entries.map(({ task, item }) => ({
            task,
            item: withComment(item, book),
          }))}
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
      {desktop && (
        <DesktopSettings tab={desktop} show={showDesktop} display={display} />
      )}
      {gallery && <Gallery close={() => showGallery(false)} />}
      {ws.search && (
        <Jump
          preferences={showDesktop}
          gallery={() => showGallery(true)}
          mode={ws.search}
          modeTo={ws.find}
          book={book}
          locked={locked}
          create={create}
          home={showHome}
          activity={active ? () => displayActivity(true) : undefined}
          projects={projects}
          project={project}
          change={switchProject}
          archived={tasks.list
            .filter((t) => t.archived)
            .map(archivedItem)
            .map(index.locate)}
          items={[...features.items, ...ws.items].map(index.locate)}
          open={openItem}
          close={() => ws.find(undefined)}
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
      {task?.archived ? (
        <SavedReview
          key={task.id}
          task={task}
          act={tasks.act}
          book={book}
          back={leaveTask}
          toggle={() => toggle(!panel)}
          capture={() => capture("create")}
          related={related}
          fromHome={nav.fromBoard}
          backLabel={returnTo.current?.section}
        />
      ) : task?.phase === "review" && task.revision ? (
        <Review
          combine={() => combine({ task })}
          source={(id) => visitActivity({ view: { kind: "task", id } })}
          openPR={openFixPR}
          followUp={(body) =>
            tasks.prepare({
              followUp: {
                title: ("Follow up · " + task.issue.title).slice(0, 256),
                body,
              },
            })
          }
          related={related}
          book={book}
          destination={destination}
          onOpened={setDestination}
          reviewTarget={features.reviewTarget(task)}
          featureDelivery={features.destination(task)}
          key={reviewKey(task)}
          task={task}
          act={tasks.act}
          fromActivity={!!previousActivity.current}
          fromHome={nav.fromBoard}
          backLabel={returnTo.current?.section}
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
            related={related}
            key={task.id}
            task={task}
            book={book}
            act={tasks.act}
            fromActivity={!!previousActivity.current}
            fromHome={nav.fromBoard}
            backLabel={returnTo.current?.section}
            back={leaveTask}
            toggle={() => toggle(!panel)}
            capture={() => capture("create")}
          />
        )
      )}
      <IssueWorkspace
        draftRefresh={draftRefresh}
        fromHome={nav.fromBoard}
        backLabel={returnTo.current?.section}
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
            open={openTask}
            plan={() => tasks.prepare({ scope, issue })}
          />
        )}
        active={issues && !task && !home}
        intent={intent}
        activate={(v, scope) => {
          if (v) {
            returnTo.current = home ? place : undefined;
            tasks.select("");
            const candidates = projects.filter(
              (p) => scope && p.links.some((l) => matches(l, scope)),
            );
            const dest =
              candidates.find((p) => p === project) ??
              (candidates.length === 1 ? candidates[0] : undefined);
            const link = dest?.links.find((l) => scope && matches(l, scope));
            nav.set({ kind: "issues", project: dest?.id, link });
          } else if (returnTo.current) backToList();
          else nav.set({ kind: "session" });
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
                <Button
                  kind="primary"
                  className="confirm"
                  onClick={() =>
                    act({ type: "welcome", provider: provider.id })
                  }
                >
                  Got it
                </Button>
              </>
            ) : (
              <>
                <div className="row">
                  <h2>Connection settings</h2>
                  {active && <StorageButton close={() => show(false)} />}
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
                  <Note>
                    No secure keychain available. Sign in again after quitting.
                  </Note>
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
          <MemoryProvider
            key={JSON.stringify(owner)}
            owner={owner}
            projects={projects}
            link={(source) => {
              if (source.pull) {
                const key = source.pull;
                return {
                  label: key.repository + "#" + key.number,
                  go: () => openPull(key),
                };
              }
              if (source.kind === "chat") {
                const session = state.sessions.find(
                  (s) =>
                    s.id === source.id &&
                    s.account === owner.account &&
                    s.provider === owner.provider,
                );
                if (session)
                  return { label: session.title, go: () => go(session.id) };
              }
              if (source.kind === "review" || source.kind === "task") {
                const task = tasks.list.find((t) => t.id === source.id);
                if (task)
                  return {
                    label: task.issue.title,
                    go: () => openTask(task.id),
                  };
              }
            }}
          >
            <StorageProvider tasks={tasks.list} act={tasks.act} open={openTask}>
              <ScheduleProvider
                model={model?.id ?? ""}
                tasks={tasks.list}
                routines={tasks.routines}
                act={tasks.act}
                open={(id) => {
                  displayActivity(false);
                  openTask(id);
                }}
              >
                <CurrentProject.Provider value={project}>
                  {!panel && activityControl}
                  <ScreenContext.Provider value={screens}>
                    {shell}
                  </ScreenContext.Provider>
                </CurrentProject.Provider>
              </ScheduleProvider>
            </StorageProvider>
          </MemoryProvider>
        </ProjectContext.Provider>
      </AgentContext.Provider>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
