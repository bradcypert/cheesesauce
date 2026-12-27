import { outline } from "../backlog/model";
import { combinedFor, progress, type Feature } from "./model";
import { matchesPull } from "../delivery/status";
import type { Issue, Scope, Fields } from "../issues/types";
import type { Task } from "../tasks/types";
import type { Relationship, Workflow } from "../issues/tracker";

export type Target = Pick<Issue, "key" | "id" | "display" | "url">;
export type Copy = { title: string; body: string };
export type Entry = Copy & {
  key: string;
  include: boolean;
  target?: Target;
  marker: string;
};
export type Plan = {
  scope: Scope;
  format: "checklist" | "linked" | "backlog";
  rows: Entry[];
};
export type Link = {
  key: string;
  issue: Issue;
  shared: Copy;
  local: Copy;
  status: string;
  previousStatus?: string;
  coverage?: import("../backlog/model").Coverage;
  comments?: import("../issues/types").Comment[];
  verifiedComments?: import("../issues/types").Comment[];
  commentsChanged?: boolean;
  shape?: string;
  references?: string[];
};
export type Action = {
  key: string;
  label: string;
  fields: Partial<Fields>;
  before?: Issue;
  relation?: { kind: Relationship; target: Issue };
  workflow?: Workflow;
  reasons: string[];
  done: string[];
  updatesCopy?: boolean;
  references?: string[];
  targets?: Issue[];
};
export type RecordData = {
  planning?: { guidance: string; questions: string[] };
  plan: Plan;
  links: Link[];
  completed: string[];
  dismissed: string[];
  pending?: Action;
  failure?: string;
  checked?: number;
  results: string[];
};
export type Suggestion = {
  id: string;
  key: string;
  target: string;
  reason: string;
  title: string;
  kind:
    | "check"
    | "copy"
    | "close"
    | "start"
    | "reference"
    | "parent"
    | "blocked"
    | "notice"
    | "repair"
    | "coverage";
  body?: string;
  issueTitle?: string;
  other?: string;
  workflow?: Workflow;
  native?: boolean;
};
export type Choice = {
  id: string;
  body?: string;
  issueTitle?: string;
  native?: boolean;
};
export type Preview = { token: string; actions: Action[] };
export type Snapshot = {
  data?: RecordData;
  suggestions: Suggestion[];
  preview?: Preview;
  error?: string;
};
export type Summary = {
  shared: boolean;
  attention: boolean;
  checked?: number;
  offline?: boolean;
};
export type ShareRequest =
  | { type: "read" | "summary" }
  | { type: "search"; scope: Scope; text: string }
  | { type: "draft"; keys: string[] }
  | { type: "save" | "preview"; plan: Plan; version: number }
  | { type: "approve"; token: string }
  | { type: "batch"; choices: Choice[]; version: number }
  | {
      type: "coverage";
      coverage: import("../backlog/model").Coverage;
      version: number;
      before: Issue;
      comments?: import("../issues/types").Comment[];
    }
  | { type: "dismiss"; id: string }
  | { type: "recover"; target?: Target; absent?: boolean }
  | { type: "open"; key: string };
export type ShareResult = Snapshot & {
  summary?: Summary;
  matches?: Issue[];
  copy?: Copy[];
};
export type ShareBridge = (
  id: string,
  request: ShareRequest,
) => Promise<ShareResult>;

export const parentKey = "@feature";
export function localCopy(f: Feature, key: string): Copy {
  const s = f.steps.find((s) => s.key === key);
  return s
    ? {
        title: s.title,
        body: s.goal + "\n\n## Acceptance criteria\n" + s.criteria,
      }
    : { title: f.title, body: f.outcome };
}
export function initialRows(f: Feature): Entry[] {
  return [parentKey, ...f.steps.map((s) => s.key)].map((key) => ({
    key,
    include: true,
    marker: crypto.randomUUID().slice(0, 8),
    ...localCopy(f, key),
  }));
}
export const append = (body: string, part: string) =>
  body + (body ? "\n\n" : "") + part;
export function checklistRow(row: Entry) {
  const ref = row.target ? " · " + row.target.url : "";
  return "- [ ] " + row.title + ref + " · `cs-" + row.marker + "`";
}
export function checklist(
  plan: Pick<Plan, "rows">,
  existing?: Pick<Issue, "body">,
) {
  const [root, ...rows] = plan.rows;
  return append(
    existing?.body ?? root.body,
    "## Tasks\n" +
      rows
        .filter((r) => r.include)
        .map(checklistRow)
        .join("\n"),
  );
}
// A visible token survives Markdown round trips. Never infer identity from position or title.
export function mapped(body: string, r: Entry) {
  const token = "`cs-" + r.marker + "`";
  if (body.split(token).length !== 2) return;
  const line = body.split(/\r?\n/).find((l) => l.includes(token))!;
  const m = /^\s*[-*] \[([ xX])\] (.+)$/.exec(line);
  if (!m || m[2] !== checklistRow(r).slice(6)) return;
  return { line, checked: m[1] !== " " };
}
export function evidence(f: Feature, tasks: Task[]) {
  const group = f.mode === "one" ? combinedFor(f, tasks) : undefined;
  return progress(f, tasks).map(({ s, task, ok, stale, branch, status }) => {
    const t =
      f.mode === "one"
        ? s.project
          ? combinedFor(f, tasks, s.project)
          : group
        : branch;
    const d = t?.delivery,
      l = d?.lifecycle;
    const verified = ok && !stale && !!t && matchesPull(t) && !!d?.pull;
    return {
      key: s.key,
      task: task?.id,
      tree: task?.revision?.tree,
      head: l?.head,
      stage: l?.stage,
      status,
      started: !!task && task.phase !== "draft" && !stale,
      merged: verified && l?.stage === "merged",
      url:
        verified &&
        l?.stage !== "closed" &&
        (!f.projects || d?.destination?.visibility.toLowerCase() === "public")
          ? d?.pull?.url
          : undefined,
    };
  });
}
export const status = (i: Issue) => i.statusName ?? i.state;
export function edges(f: Feature, p: Pick<Plan, "rows">) {
  const keys = new Set(p.rows.filter((r) => r.include).map((r) => r.key));
  return f.steps
    .filter((s) => keys.has(s.key))
    .flatMap((s) => [
      { key: s.key, kind: "parent" as const, other: parentKey },
      ...s.needs
        .filter((n) => keys.has(n.key))
        .map((n) => ({ key: s.key, kind: "blocked" as const, other: n.key })),
    ]);
}
export const liveRows = (f: Feature, data: RecordData) =>
  data.plan.rows.filter(
    (r) =>
      r.include &&
      (r.key === parentKey || f.steps.some((s) => s.key === r.key)),
  );
export function missing(f: Feature, d: RecordData) {
  return liveRows(f, d).filter(
    (r) =>
      (r.key === parentKey || d.plan.format === "linked") &&
      !d.links.some((l) => l.key === r.key),
  );
}
// Scope comparisons to public copy. Appended references and checklist rows
// have separate identities and are preserved when the copy changes.
export function description(
  body: string,
  format: Plan["format"],
  references: string[] = [],
) {
  if (format === "checklist") {
    const sections = [...body.matchAll(/(?:^|(?:\r?\n){2})## Tasks\r?\n/g)];
    return body.slice(0, sections.at(-1)?.index ?? body.length);
  }
  for (const ref of references) body = body.replace("\n\n" + ref, "");
  return body;
}
export function proposals(
  f: Feature,
  tasks: Task[],
  d: RecordData,
  states: Workflow[],
  native: Relationship[],
) {
  const result: Suggestion[] = [];
  const proof = evidence(f, tasks),
    all = proof.every((e) => e.merged);
  if (d.plan.format === "backlog") return backlogProposals(f, proof, d, states);
  const linked = d.plan.format === "linked";
  const find = (key: string) => d.links.find((l) => l.key === key);
  const root = find(parentKey);
  if (!root) return result;
  function add(s: Omit<Suggestion, "id">, identity: unknown = []) {
    const id = JSON.stringify([
      s.key,
      s.kind,
      s.other,
      s.body,
      s.issueTitle,
      identity,
    ]);
    if (!d.dismissed.includes(id) && !d.completed.includes(id))
      result.push({ ...s, id });
  }
  for (const r of liveRows(f, d)) {
    const key = r.key,
      parent = key === parentKey,
      l = find(key);
    const e = proof.find((x) => x.key === key);
    const merged = parent ? all : e?.merged;
    if (!linked && !parent) {
      const row = mapped(root.issue.body, r);
      const base = { key, target: parentKey, title: r.title };
      if (!row)
        add(
          {
            ...base,
            kind: "repair",
            reason:
              "Row changed or missing. Restore its exact text or match a row before syncing.",
          },
          root.issue.body,
        );
      else if (merged && !row.checked)
        add(
          { ...base, kind: "check", reason: "Verified merge · check this row" },
          e?.head,
        );
      else if (!merged && row.checked)
        add(
          {
            ...base,
            kind: "notice",
            reason: "Checked on the tracker · delivery unconfirmed",
          },
          row.line,
        );
    }
    if (!l) continue;
    const i = l.issue,
      base = { key, target: key, title: r.title };
    const local = localCopy(f, key);
    const original = description(i.body, d.plan.format, l.references);
    const previous = description(l.shared.body, d.plan.format, l.references);
    const localEdit =
      local.body !== l.local.body || local.title !== l.local.title;
    const remoteEdit = previous !== original || i.title !== l.shared.title;
    if (
      (localEdit || remoteEdit) &&
      (local.title !== i.title || local.body !== original)
    )
      add(
        {
          ...base,
          kind: "copy",
          reason:
            localEdit && remoteEdit
              ? "Both descriptions changed"
              : remoteEdit
                ? "Tracker description changed"
                : "Local plan changed",
          body:
            local.body === l.local.body && original === previous
              ? original
              : local.body,
          issueTitle:
            local.title === l.local.title && i.title === l.shared.title
              ? i.title
              : local.title,
        },
        [original, i.title],
      );
    const canceled = ["canceled", "duplicate"].includes(i.statusType ?? "");
    if (canceled || (!merged && (i.state === "closed" || !!l.previousStatus)))
      add(
        {
          ...base,
          kind: "notice",
          reason:
            "Tracker status · " +
            (l.previousStatus ? l.previousStatus + " → " : "") +
            status(i) +
            (merged ? " · merge verified" : " · delivery unconfirmed"),
        },
        [status(i), l.previousStatus],
      );
    if (i.state === "open" && merged) {
      const done = states.find((s) => s.kind === "completed");
      if (done)
        add(
          {
            ...base,
            kind: "close",
            workflow: done,
            reason:
              (parent ? "All tasks merged" : "Verified merge") +
              " · " +
              status(i) +
              " → " +
              done.name,
          },
          [l.previousStatus, status(i), e?.head],
        );
    } else if (
      i.state === "open" &&
      (parent ? proof.some((x) => x.started) : e?.started) &&
      i.statusType &&
      ["backlog", "unstarted"].includes(i.statusType)
    ) {
      const start = states.find((s) => s.kind === "started");
      if (start)
        add(
          {
            ...base,
            kind: "start",
            workflow: start,
            reason: "Work started · " + status(i) + " → " + start.name,
          },
          status(i),
        );
    }
    const urls = new Set(
      (parent
        ? proof.filter((x) =>
            d.plan.rows.some((r) => r.key === x.key && r.include),
          )
        : [e]
      ).map((x) => x?.url),
    );
    for (const url of urls)
      if (url && !i.body.includes(url))
        add(
          {
            ...base,
            kind: "reference",
            reason: "Add PR reference",
            body: "Pull request · " + url,
          },
          url,
        );
  }
  if (linked)
    for (const edge of edges(f, d.plan)) {
      const l = find(edge.key),
        other = find(edge.other);
      if (!l || !other) continue;
      const label = edge.kind === "parent" ? "Part of" : "Blocked by";
      const body = label + " · " + other.issue.url;
      if (!l.issue.body.includes(body))
        add(
          {
            ...edge,
            target: edge.key,
            title: l.issue.display + " · " + l.issue.title,
            reason: label + " " + other.issue.display,
            body,
            native: native.includes(edge.kind),
          },
          other.issue.id,
        );
    }
  return result;
}

// Backlog issues have no synthetic parent. Evaluate delivery once per source
// from the current contribution trees, independently of tracker hierarchy.
function backlogProposals(
  f: Feature,
  proof: ReturnType<typeof evidence>,
  d: RecordData,
  states: Workflow[],
) {
  const result: Suggestion[] = [];
  for (const l of d.links) {
    const c = l.coverage,
      i = l.issue;
    if (!c) continue;
    const rows = proof.filter((e) => c.steps.includes(e.key));
    const complete =
      c.kind === "full" &&
      rows.length > 0 &&
      rows.length === c.steps.length &&
      rows.every((e) => e.merged);
    function add(
      kind: Suggestion["kind"],
      reason: string,
      extra: Partial<Suggestion> = {},
    ) {
      const id = JSON.stringify([
        l.key,
        kind,
        extra.body,
        kind === "reference"
          ? null
          : [i.title, i.body, status(i), l.shape, rows.map((x) => x.head)],
      ]);
      if (!d.dismissed.includes(id) && !d.completed.includes(id))
        result.push({
          id,
          key: l.key,
          target: l.key,
          kind,
          reason,
          title: i.title,
          ...extra,
        });
    }
    if (
      l.commentsChanged ||
      i.title !== l.shared.title ||
      i.body !== l.shared.body ||
      l.shape !== outline(f, c.steps)
    ) {
      add(
        "coverage",
        "Requirements or mapped tasks changed. Review coverage before updating this issue.",
      );
      continue;
    }
    if (c.kind === "deferred" || c.kind === "context") continue;
    if (i.state === "closed") {
      if (!complete || ["canceled", "duplicate"].includes(i.statusType ?? ""))
        add("notice", "Tracker · " + status(i) + " · local work is unchanged");
      continue;
    }
    const done = states.find((w) => w.kind === "completed"),
      start = states.find((w) => w.kind === "started");
    if (complete && done)
      add(
        "close",
        "All mapped tasks merged · " + status(i) + " → " + done.name,
        { workflow: done },
      );
    else if (
      !complete &&
      start &&
      rows.some((e) => e.started) &&
      ["unstarted", "backlog"].includes(i.statusType ?? "")
    )
      add("start", "Work started · " + status(i) + " → " + start.name, {
        workflow: start,
      });
    else if (l.previousStatus && !complete)
      add(
        "notice",
        l.previousStatus + " → " + status(i) + " · delivery unconfirmed",
      );
    for (const url of new Set(rows.map((e) => e.url)))
      if (url && !i.body.includes(url))
        add("reference", "Add PR reference", { body: "Pull request · " + url });
  }
  return result;
}
