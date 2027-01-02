import { useLibrary } from "../memory/view";
import { BookOpen } from "lucide-react";
import { useRowMenu, type DesktopPanel } from "../design/Desktop";
import { Keyboard, SlidersHorizontal } from "lucide-react";
import { ProjectMark } from "./Horizon";
import { Modal } from "../design/Controls";
import { useRef, useState, useLayoutEffect } from "react";
import {
  Plus,
  Check,
  CornerDownLeft,
  FolderGit2,
  House,
  PanelsTopLeft,
  Search,
  SquarePen,
  CircleDot,
  ListChecks,
  GitPullRequest,
  Activity,
  type LucideIcon,
} from "lucide-react";

import type { Project } from "../projects/model";
import type { Item } from "./model";
import { find, symbols } from "./view";
import type { Memory } from "./memory";
import type { Creation } from "./ProjectRail";

type Mode = "Work" | "Projects" | "Actions" | "Archived";
type Choice = {
  id: string;
  title: string;
  note: string;
  icon: LucideIcon;
  run: () => void;
  current?: boolean;
  mark?: string;
  shortcut?: string;
};
export function Jump({
  archived = [],
  items,
  open,
  close,
  projects,
  project,
  change,
  mode,
  modeTo,
  book,
  create,
  home,
  preferences,
  gallery,
  activity,
  locked,
}: {
  archived?: Item[];
  items: Item[];
  open: (i: Item) => void;
  close: () => void;
  projects: Project[];
  project?: Project;
  change: (p?: Project) => void;
  mode: Mode;
  modeTo: (mode: Mode) => void;
  book: Memory;
  create: Creation;
  home: () => void;
  preferences: (p: DesktopPanel) => void;
  gallery: () => void;
  activity?: () => void;
  locked: boolean;
}) {
  const rows = useRowMenu();
  const [q, search] = useState(""),
    [cursor, move] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const choices: Choice[] = [];
  const mod = navigator.platform.includes("Mac") ? "⌘" : "Ctrl";
  const context = project?.name ?? "All work";
  const modes: Mode[] = ["Work", "Projects", "Actions", "Archived"];
  if (mode === "Work" || mode === "Archived") {
    for (const i of find(mode === "Archived" ? archived : items, q))
      choices.push({
        id: i.id,
        title: i.title,
        note: i.project + " · " + i.reason,
        icon: symbols[i.icon],
        run: () => open(i),
      });
  } else if (mode === "Projects") {
    const recent = (p: Project) => book.get("recent-project:" + p.id, 0);
    for (const p of [...projects].sort(
      (a, b) => recent(b) - recent(a) || a.name.localeCompare(b.name),
    )) {
      const sameName = projects.some(
        (other) => p !== other && p.name === other.name,
      );
      choices.push({
        id: p.id,
        mark: p.id,
        title: p.name,
        note: (sameName ? p.root : (p.remote ?? p.root)) + " · " + p.branch,
        icon: FolderGit2,
        run: () => change(p),
        current: p.id === project?.id,
      });
    }
    choices.push({
      id: "home",
      title: "All work",
      note: "Across all projects",
      icon: House,
      run: home,
      current: !project,
    });
  } else {
    if (!locked)
      choices.push({
        id: "chat",
        title: "New conversation",
        note: context,
        icon: SquarePen,
        run: create.session,
        shortcut: mod + " N",
      });
    choices.push(
      {
        id: "new-work",
        title: "Start new work",
        note: "Describe a goal with or without projects",
        icon: Plus,
        run: create.work,
        shortcut: mod + " ⇧ N",
      },
      {
        id: "task",
        title: "Plan a local task",
        note: context,
        icon: ListChecks,
        run: create.task,
      },
      {
        id: "issue",
        title: "Draft an issue",
        note: context,
        icon: CircleDot,
        run: create.issue,
        shortcut: mod + " I",
      },
      {
        id: "diff",
        title: "Review a local diff",
        note: context,
        icon: GitPullRequest,
        run: create.review,
      },
      {
        id: "home",
        title: "Open Home",
        note: "Across all projects",
        icon: House,
        run: home,
        shortcut: mod + " ⇧ H",
      },
    );
    choices.push({
      id: "gallery",
      title: "Component gallery",
      note: "Local examples",
      icon: PanelsTopLeft,
      run: gallery,
    });
    choices.push(
      {
        id: "shortcuts",
        icon: Keyboard,
        title: "Keyboard shortcuts",
        note: "Desktop and review",
        shortcut: "?",
        run: () => preferences("Keyboard shortcuts"),
      },
      {
        id: "appearance",
        icon: SlidersHorizontal,
        title: "Appearance",
        note: "Density and ambient motion",
        run: () => preferences("Appearance"),
      },
    );
    if (activity)
      choices.push({
        id: "activity",
        title: "Task activity",
        note: "Running and queued work",
        icon: Activity,
        run: activity,
        shortcut: mod + " ⇧ A",
      });
  }
  const library = useLibrary();
  if (
    project &&
    (mode === "Actions" ||
      (mode === "Work" &&
        q.trim() &&
        "project memory".includes(q.toLowerCase().trim())))
  )
    choices.push({
      id: "memory",
      title: "Project memory",
      note: context,
      icon: BookOpen,
      run: () => library.open(project.id),
    });
  const terms = q.toLowerCase().trim().split(/\s+/);
  const results =
    mode === "Work" || mode === "Archived"
      ? choices
      : choices.filter((c) =>
          terms.every((word) =>
            (c.title + " " + c.note).toLowerCase().includes(word),
          ),
        );
  const at = Math.max(
    0,
    results.findIndex((c) => c.id === cursor),
  );
  const target = results[at];
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => input.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [mode]);
  useLayoutEffect(() => {
    document.getElementById("jump-" + at)?.scrollIntoView({ block: "nearest" });
  }, [at, mode, q]);
  function tab(next: Mode) {
    modeTo(next);
    move(undefined);
    search("");
    input.current?.focus();
  }
  function choose(c: Choice) {
    close();
    if (!c.current || c.id === "home") c.run();
  }
  const label =
    mode === "Projects"
      ? "Switch project"
      : mode === "Work" || mode === "Archived"
        ? "Find work"
        : "Find action";
  return (
    <Modal title={label} close={close} narrow>
      <div
        className="jump"
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (results.length)
              move(
                results[
                  (at + (e.key === "ArrowUp" ? -1 : 1) + results.length) %
                    results.length
                ].id,
              );
            input.current?.focus();
          } else if (
            (e.metaKey || e.ctrlKey) &&
            (e.key === "ArrowLeft" || e.key === "ArrowRight")
          ) {
            e.preventDefault();
            tab(
              modes[
                (modes.indexOf(mode) +
                  (e.key === "ArrowLeft" ? modes.length - 1 : 1)) %
                  modes.length
              ],
            );
          }
        }}
      >
        <div className="jump-tabs">
          {modes.map((m) => (
            <button key={m} aria-pressed={mode === m} onClick={() => tab(m)}>
              {m}
            </button>
          ))}
        </div>
        <label>
          <Search />
          <input
            ref={input}
            aria-label={label}
            placeholder={
              {
                Work: "Title, project, issue or PR",
                Archived: "Archived task, issue or PR",
                Projects: "Project, repository or branch",
                Actions: "What would you like to do?",
              }[mode]
            }
            value={q}
            onChange={(e) => {
              search(e.target.value);
              move(undefined);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && target && !e.nativeEvent.isComposing) {
                e.preventDefault();
                choose(target);
              }
            }}
          />
        </label>
        {rows.menu}
        <div className="jump-list">
          {results.map(({ icon: Icon, ...c }, n) => (
            <button
              key={c.id}
              {...(c.mark
                ? rows.handlers([
                    { name: "Switch project", run: () => choose(results[n]) },
                    {
                      name: "Copy project name",
                      run: () => void navigator.clipboard.writeText(c.title),
                    },
                  ])
                : {})}
              id={"jump-" + n}
              className={at === n ? "selected" : ""}
              onFocus={() => move(c.id)}
              onClick={() => choose(results[n])}
            >
              {c.mark ? <ProjectMark id={c.mark} /> : <Icon />}
              <span>
                <strong>{c.title}</strong>
                <small title={c.note}>{c.note}</small>
              </span>
              {c.current ? (
                <Check />
              ) : c.shortcut ? (
                <kbd>{c.shortcut}</kbd>
              ) : n === at ? (
                <CornerDownLeft />
              ) : null}
            </button>
          ))}
          {!results.length && (
            <p>
              {q
                ? "No matches. Try a shorter search."
                : "No work yet. Choose Actions to get started."}
            </p>
          )}
        </div>
        <footer>
          <span aria-live="polite">
            {target
              ? at + 1 + " of " + results.length + " · " + target.title
              : "No matches"}
          </span>
          <kbd>↑</kbd>
          <kbd>↓</kbd> Move <kbd>Enter</kbd> Open
        </footer>
      </div>
    </Modal>
  );
}
