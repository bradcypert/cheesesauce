import { matches, type Project } from "../projects/model";
import type { Task, TaskLink } from "../tasks/types";
import type { Feature } from "../features/model";
import type { Scope } from "../issues/types";
import type { PullKey } from "../reading/types";
import { accountId } from "../delivery/types";
import {
  taskItem,
  scopeId,
  type Item,
  type Incoming,
  type Audience,
  type View,
} from "./model";
import type { Memory } from "./memory";

export const sections = [
  "Overview",
  "Conversations",
  "Issues",
  "Tasks",
  "Pull requests",
  "Features",
] as const;
export type Section = (typeof sections)[number];

export function issueTasks(tasks: Task[], scope: Scope, id: string) {
  const same = (s: Scope) =>
    s.provider === scope.provider &&
    s.user.id === scope.user.id &&
    s.project.id === scope.project.id;
  return tasks.filter(
    (t) =>
      (!t.local && same(t.scope) && t.issue.id === id) ||
      t.links?.some((l) => same(l.scope) && l.id === id),
  );
}

export function taskPull(t: Task): PullKey | undefined {
  const d = t.delivery,
    repo = d?.destination;
  if (!repo || !d.pull) return t.fix?.key;
  return {
    host: "github",
    account: accountId(repo.account),
    repository: repo.repository,
    repositoryId: repo.repositoryId,
    number: d.pull.number,
  };
}

function pullId(k: PullKey) {
  return JSON.stringify([k.host, k.account, k.repositoryId, k.number]);
}
export function belongsTo(p: Project, t: Task) {
  if (t.project && t.project.id !== p.id) return false;
  const identity = t.checkoutIdentity ?? t.sourceSession?.identity;
  if (identity) return p.root === t.root && p.identity === identity;
  return (
    t.project?.id === p.id && p.root === t.root && t.project.origin === p.origin
  );
}

// A project is a grouping of existing work, never an authorization to read it.
// Only build this index from the current account's verified records.
export function projectIndex(
  owner: Audience,
  projects: Project[],
  sessions: Record<string, string>,
  tasks: Task[],
  features: Feature[],
) {
  const mine = (x: Audience) =>
    x.provider === owner.provider && x.account === owner.account;
  const local = new Map(tasks.filter(mine).map((t) => [t.id, t]));
  const plans = new Map(features.filter(mine).map((f) => [f.id, f]));
  const deliveries = new Map<string, Task[]>();
  for (const t of local.values()) {
    const key = taskPull(t);
    if (!key) continue;
    const id = pullId(key);
    deliveries.set(id, [...(deliveries.get(id) ?? []), t]);
  }
  function includes(p: Project, v: View) {
    if (v.kind === "task") {
      const t = local.get(v.id!);
      return !!t && belongsTo(p, t);
    }
    if (v.kind === "session") return !!v.id && sessions[v.id] === p.id;
    if (v.pull) {
      const k = v.pull;
      return (
        p.links.some(
          (l) =>
            l.provider === k.host &&
            l.user === k.account &&
            l.project === k.repositoryId,
        ) || !!deliveries.get(pullId(k))?.some((t) => belongsTo(p, t))
      );
    }
    return false;
  }
  type Target = Pick<Item, "view" | "pull" | "source" | "feature">;
  function contains(p: Project, item: Target): boolean {
    if (item.feature) {
      const f = plans.get(item.feature);
      return (
        !!f &&
        (f.bindings?.some(
          (b) =>
            b.setup.id === p.id &&
            b.identity === p.identity &&
            b.root === p.root,
        ) ??
          (f.root === p.root && f.source.identity === p.identity))
      );
    }
    if (item.view) return includes(p, item.view);
    const r = item.source;
    if (r?.task && includes(p, { kind: "task", id: r.task })) return true;
    if (
      r?.scope &&
      r.account === r.scope.user.id &&
      p.links.some((l) => matches(l, r.scope!))
    )
      return true;
    return !!item.pull && includes(p, { kind: "home", pull: item.pull });
  }
  function member(item: Target, current?: Project) {
    if (current && contains(current, item)) return current;
    const candidates = projects.filter((p) => contains(p, item));
    return candidates.length === 1 ? candidates[0] : undefined;
  }
  function rows(
    section: Section,
    p: Project | undefined,
    items: Item[],
    overview: Item[],
  ) {
    const filter = (i: Item) => !p || contains(p, i);
    if (section === "Overview") return overview.filter(filter);
    if (section === "Tasks") {
      const byTask = new Map(
        items
          .filter((i) => i.view?.kind === "task")
          .map((i) => [i.view!.id, i]),
      );
      return [...local.values()]
        .filter((t) => !t.archived)
        .map((t) => byTask.get(t.id) ?? taskItem(t))
        .filter(filter);
    }
    if (section === "Features")
      return overview.filter((i) => i.feature && filter(i));
    if (section === "Conversations")
      return items.filter((i) => i.view?.kind === "session" && filter(i));
    const result = new Map<string, Item>();
    for (const i of items) {
      for (const r of [i.source, ...(i.linked ?? [])]) {
        if (!r) continue;
        const isPR =
          !!r.authored || r.kind === "review" || r.kind === "notification";
        if ((section === "Pull requests") !== isPR) continue;
        if (!isPR && !["assignment", "draft"].includes(r.kind)) continue;
        const pull =
          r.scope?.provider === "github" && isPR
            ? {
                host: "github",
                account: r.account,
                repository: r.scope.project.name,
                repositoryId: r.scope.project.id,
                number: Number(r.display.split("#").at(-1)),
              }
            : undefined;
        const row: Item =
          i.source === r
            ? { ...i, pull }
            : {
                ...i,
                feature: undefined,
                linked: undefined,
                view: undefined,
                agent: undefined,
                started: undefined,
                latest: undefined,
                source: r,
                pull,
                id: r.id,
                title: r.title,
                reason: r.reason ?? r.display,
                group: r.authored ? "My PRs" : "Incoming",
                project: r.project,
                icon: isPR ? "pull" : "issue",
                action: isPR ? "Open PR" : "View issue",
              };
        if (
          filter(row) ||
          (r.kind === "assignment" && i.view?.kind === "task" && filter(i))
        )
          result.set(pull ? pullId(pull) : r.id, row);
      }
    }
    if (section === "Issues") {
      const linked = new Set(
        [...result.values()].flatMap((i) =>
          i.source?.issue && i.source.scope
            ? [JSON.stringify([scopeId(i.source.scope), i.source.issue.id])]
            : [],
        ),
      );
      for (const t of local.values()) {
        if (p && !belongsTo(p, t)) continue;
        const issues: (TaskLink & { version?: string })[] = [
          ...(t.links ?? []),
        ];
        if (
          !t.local &&
          !t.fix &&
          !t.combined &&
          ["github", "linear"].includes(t.scope.provider)
        )
          issues.push({ ...t.issue, scope: t.scope });
        for (const issue of issues) {
          const { scope, display, title } = issue;
          const id = JSON.stringify([scopeId(scope), issue.id]);
          if (linked.has(id)) continue;
          linked.add(id);
          // Older manual links only stored the tracker display key. Opening a
          // row still verifies both the current account and exact issue ID.
          const key =
            issue.key ??
            (scope.provider === "github" ? display.replace(/^#/, "") : display);
          const source: Incoming = {
            id: "origin:" + id,
            scope,
            provider: scope.provider,
            account: scope.user.id,
            project: scope.project.name,
            kind: "origin",
            issue: { id: issue.id, key },
            title,
            updated: t.updated,
            display,
            version: issue.version ?? issue.id,
          };
          result.set(id, {
            id: source.id,
            title,
            project: source.project,
            projectId: scopeId(scope),
            group: "Recent",
            icon: "issue",
            source,
            action: "Open issue",
            reason: display + " · Linked task",
            updated: t.updated,
            priority: 5,
            keywords: [scope.project.name, display, t.issue.title].join(" "),
          });
        }
      }
    }
    if (section === "Pull requests")
      for (const t of local.values()) {
        const k = taskPull(t);
        if (!k || result.has(pullId(k)) || (p && !belongsTo(p, t))) continue;
        const i = taskItem(t);
        result.set(pullId(k), {
          ...i,
          id: "pull:" + pullId(k),
          view: undefined,
          pull: k,
          icon: "pull",
          group: "My PRs",
          action: "Open PR",
          reason: "PR #" + k.number + " · " + i.reason,
          project: k.repository,
        });
      }
    return [...result.values()];
  }
  function locate(i: Item): Item {
    const related = projects.filter((p) => contains(p, i));
    if (!related.length) return i;
    const names = related.map((p) => ({
      id: "saved:" + p.id,
      name: projects.some((q) => q !== p && q.name === p.name)
        ? p.name + " · " + p.root
        : p.name,
    }));
    return {
      ...i,
      project: names.map((p) => p.name).join(" + "),
      projectId: names[0].id,
      relatedProjects: names,
      keywords: i.keywords + " " + i.project,
    };
  }
  return { includes, member, rows, locate };
}

export function savedLocation(
  book: Memory,
  p: Project,
  index: ReturnType<typeof projectIndex>,
  sessionIds: string[],
): View {
  const fallback: View = { kind: "workspace", section: "Overview" };
  const v = book.get<View>("place:" + p.id, fallback);
  if (!v) return fallback;
  if (v.kind === "workspace" && !v.pull && sections.includes(v.section!))
    return v;
  if (
    v.kind === "issues" &&
    v.link &&
    p.links.some(
      (l) =>
        l.provider === v.link!.provider &&
        l.project === v.link!.project &&
        l.user === v.link!.user,
    )
  )
    return v;
  if (v.kind === "session" && !v.id) return { kind: "session" };
  if (v.kind === "session" && !sessionIds.includes(v.id!)) return fallback;
  return index.includes(p, v) ? v : fallback;
}
