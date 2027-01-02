import { Keyboard } from "lucide-react";
import { useRowMenu } from "../design/Desktop";
import { Button } from "../design/Controls";
import { ProjectMark } from "./Horizon";
import { useEffect, useState, type ReactNode } from "react";
import {
  CircleDot,
  ClipboardList,
  FolderGit2,
  ChevronDown,
  ChevronsUpDown,
  GitFork,
  GitPullRequest,
  LayoutDashboard,
  Lightbulb,
  ListChecks,
  MessagesSquare,
  Plus,
  Settings2,
  SquarePen,
  UserRound,
} from "lucide-react";
import { Logo } from "../art";
import { PhoneControl } from "../phone/view";
import { ProjectsButton } from "../projects/view";
import type { Project, Link } from "../projects/model";
import type { Audience } from "./model";
import { sections, type Section } from "./projects";
import { WorkspaceNav } from "./view";

export function useCatalog(owner: Audience) {
  const [result, set] = useState<{
    owner: Audience;
    projects: Project[];
    sessions: Record<string, string>;
    error?: string;
  }>();
  useEffect(() => {
    let generation = 0;
    function refresh() {
      if (!owner.account) return;
      const n = ++generation;
      void window.desktop.projects(owner, { type: "list" }).then(
        (r) => {
          if (n === generation)
            set({
              owner,
              projects: r.projects,
              sessions: r.sessionProjects ?? {},
            });
        },
        () => {
          if (n === generation)
            set({
              owner,
              projects: [],
              sessions: {},
              error:
                "Could not load saved projects. Reopen Projects to check your setup.",
            });
        },
      );
    }
    refresh();
    window.addEventListener("projects-updated", refresh);
    return () => {
      generation++;
      window.removeEventListener("projects-updated", refresh);
    };
  }, [owner]);
  return result?.owner === owner ? result : undefined;
}

const icons = {
  Overview: LayoutDashboard,
  Conversations: MessagesSquare,
  Issues: CircleDot,
  Tasks: ListChecks,
  "Pull requests": GitPullRequest,
  Features: GitFork,
};
export type Creation = {
  work: () => void;
  idea: () => void;
  session: () => void;
  issue: () => void;
  task: () => void;
  review: () => void;
  drafts: () => void;
};

export function ProjectRail({
  help,
  project,
  change,
  current,
  visit,
  home,
  search,
  activity,
  drafts,
  create,
  account,
  provider,
  settings,
  locked,
}: {
  project?: Project;
  change: () => void;
  help: () => void;
  current: Section | "Home";
  visit: (s: Section) => void;
  home: () => void;
  search: () => void;
  activity: ReactNode;
  drafts: number;
  create: Creation;
  account?: string;
  provider: string;
  settings: () => void;
  locked: boolean;
}) {
  const actions = useRowMenu();
  const [menu, expand] = useState(false);
  const commands = {
    Conversations: { name: "New session", fn: create.session },
    Issues: { name: "Quick issue", fn: create.issue },
    Tasks: { name: "New local task", fn: create.task },
    "Pull requests": { name: "Review local diff", fn: create.review },
  };
  return (
    <aside className="project-rail" aria-label="Workspace">
      <div className="brand">
        <Logo />
        Cheesesauce
        <button
          className="desktop-help"
          aria-label="Keyboard shortcuts"
          title="Keyboard shortcuts (?)"
          onClick={help}
        >
          <Keyboard />
        </button>
      </div>
      {account && (
        <div className="project-select">
          {actions.menu}
          <button
            {...actions.handlers([
              { name: "Switch project", run: change },
              ...(project
                ? [
                    {
                      name: "Copy checkout path",
                      run: () =>
                        void navigator.clipboard.writeText(project.root),
                    },
                  ]
                : []),
            ])}
            className="project-trigger"
            aria-label="Switch project"
            aria-haspopup="dialog"
            title={
              (project?.root ?? "Switch project") +
              " (" +
              (navigator.platform.includes("Mac") ? "⌘" : "Ctrl") +
              " ⇧ P)"
            }
            onClick={change}
          >
            {project ? <ProjectMark id={project.id} /> : <FolderGit2 />}
            <span>{project?.name ?? "All work"}</span>
            <ChevronsUpDown />
          </button>
          <ProjectsButton />
        </div>
      )}
      <div
        className="rail-create"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) expand(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape" && menu) {
            e.stopPropagation();
            expand(false);
            e.currentTarget
              .querySelector<HTMLButtonElement>("button[aria-expanded]")
              ?.focus();
          }
        }}
      >
        <Button
          title="Start new work"
          onClick={() => {
            expand(false);
            create.work();
          }}
        >
          <Plus />
          New
        </Button>
        <Button
          aria-label="More ways to start"
          aria-expanded={menu}
          onClick={() => expand(!menu)}
        >
          <ChevronDown />
        </Button>
        {menu && (
          <div className="rail-menu" onClick={() => expand(false)}>
            <button disabled={locked} onClick={create.session}>
              <SquarePen />
              Conversation{" "}
              <kbd>{navigator.platform.includes("Mac") ? "⌘" : "Ctrl"} N</kbd>
            </button>
            <button onClick={create.idea}>
              <Lightbulb />
              Idea
            </button>
            <button onClick={create.issue}>
              <CircleDot />
              Issue
            </button>
            <button onClick={create.task}>
              <ListChecks />
              Local task
            </button>
            <button onClick={create.review}>
              <GitPullRequest />
              Local diff review
            </button>
          </div>
        )}
      </div>
      <nav aria-label="Project">
        {sections.map((s) => {
          const Icon = icons[s],
            add =
              s === "Overview" || s === "Features" ? undefined : commands[s];
          return (
            <div key={s} className="rail-section">
              <button
                aria-current={current === s ? "page" : undefined}
                onClick={() => visit(s)}
              >
                <Icon />
                {s}
              </button>
              {add && (
                <button
                  aria-label={add.name}
                  title={add.name}
                  disabled={s === "Conversations" && locked}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={add.fn}
                >
                  <Plus />
                </button>
              )}
            </div>
          );
        })}
        <div className="rail-section">
          <button onClick={create.idea}>
            <Lightbulb />
            Ideas
          </button>
        </div>
        {!!drafts && (
          <button className="i-draftlink" onClick={create.drafts}>
            <ClipboardList />
            Drafts<em>{drafts}</em>
          </button>
        )}
      </nav>
      <div className="rail-global">
        <WorkspaceNav home={home} search={search} active={current === "Home"} />
        {activity}
        <PhoneControl />
      </div>
      <button className="profile" onClick={settings}>
        <span className="avatar">
          <UserRound />
        </span>
        <span>
          <strong>{account ?? "Account"}</strong>
          <small>{account ? provider : "Signed out"}</small>
        </span>
        <Settings2 />
      </button>
    </aside>
  );
}

export function sectionPage(
  section: Section | undefined,
  project: Project | undefined,
  create: Creation,
  allFeatures: () => void,
  openTracker: (link: Link, p: Project) => void,
  browse: () => void,
) {
  return section
    ? {
        section,
        scoped: !!project,
        projectId: project?.id,
        key: "list:" + (project?.id ?? "all") + ":" + section,
        title: section === "Overview" ? (project?.name ?? "All work") : section,
        subtitle:
          section === "Overview"
            ? project
              ? [project.remote ?? project.root, project.branch].join(" · ")
              : "Choose a project or browse all your work"
            : (project?.name ?? "All projects"),
        hint: {
          Overview: project
            ? "Start a conversation about this checkout or plan a local task."
            : "Set up a checkout in Manage projects or start with a conversation.",
          Conversations:
            "Start a conversation to ask about code or plan a change.",
          Issues: "Browse a tracker to find work or draft an issue here.",
          Tasks: "Plan a local task or start from an issue.",
          "Pull requests":
            "Open your GitHub PR by URL or refresh to check for reviews.",
          Features:
            "Start in Ideas, a repository conversation or a selection of issues.",
        }[section],
        empty: {
          Overview: project ? "No activity yet" : "No work yet",
          Conversations: "No conversations yet",
          Issues: "No incoming issues or drafts",
          Tasks: "No tasks yet",
          "Pull requests": "No recent pull requests",
          Features: "No features yet",
        }[section],
        tools: (
          <div className="project-tools">
            {section === "Overview" && (
              <>
                {!project && <ProjectsButton label="Manage projects" />}
                <button onClick={create.work}>
                  <Plus />
                  Start new work
                </button>
                <button onClick={create.task}>
                  <Plus />
                  Plan task
                </button>
              </>
            )}
            {section === "Conversations" && (
              <button onClick={create.session}>
                <Plus />
                Start conversation
              </button>
            )}
            {section === "Tasks" && (
              <button onClick={create.task}>
                <Plus />
                Plan task
              </button>
            )}
            {section === "Features" && (
              <>
                <button onClick={allFeatures}>All features & drafts</button>
                <button onClick={create.session}>Plan in conversation</button>
              </>
            )}
            {section === "Issues" && (
              <>
                {project?.links.map((l) => (
                  <button
                    key={JSON.stringify(l)}
                    onClick={() => void openTracker(l, project)}
                  >
                    <CircleDot />
                    {l.name}
                  </button>
                ))}
                {!project?.links.length && (
                  <button onClick={() => browse()}>Browse trackers</button>
                )}
                <button onClick={create.issue}>
                  <Plus />
                  Draft issue
                </button>
              </>
            )}
          </div>
        ),
      }
    : undefined;
}
