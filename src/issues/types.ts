export type Status = "open" | "closed";
export type Fields = {
  title: string;
  body: string;
  labels: string[];
  assignees: string[];
  state: Status;
};
export type Issue = Fields & {
  id: string;
  key: string;
  display: string;
  url: string;
  author: string;
  updated: string;
  version: string;
  comments: number;
  moreComments?: boolean;
  statusName?: string;
  statusType?: string;
};
export type Comment = { author: string; text: string; created: string };
export type Project = {
  id: string;
  name: string;
  private: boolean;
  title?: string;
  workspace?: string;
  visibility?: string;
};
export type Identity = { id: string; name: string };
export type Scope = { provider: string; user: Identity; project: Project };
export type Query = {
  text: string;
  state: Status | "all";
  mine: boolean;
  cursor?: string;
};
export type Page<T> = { items: T[]; next?: string; partial?: boolean };
export type Catalog = { labels: string[]; assignees: string[] };
export type Operation = "create" | "update" | "comment";
export type Change = {
  kind: Operation;
  fields: Partial<Fields>;
  before?: Issue;
};
export type Source = {
  pull?: string;
  session?: string;
  message?: number;
  excerpt?: string;
  issue?: Issue;
};
export type Proposal = Change & { reason?: string; source?: Source };
export type Draft = Proposal & {
  scope: Scope;
  id: string;
  revision: number;
  status:
    | "draft"
    | "publishing"
    | "conflict"
    | "failed"
    | "uncertain"
    | "published"
    | "linked";
  note?: string;
  result?: { display: string; url: string };
  updated: number;
};
export type Reference = Pick<Draft, "id" | "revision">;
export type TrackerInfo = {
  id: string;
  name: string;
  projectLabel: string;
  capabilities: Operation[];
  setup: string;
  apiKey?: { configured: boolean; persistent: boolean };
  singleAssignee?: boolean;
};
export type AgentRequest = {
  provider: string;
  model: string;
  instruction: string;
  previousSummary?: string;
  issues: Issue[];
  source?: Source;
  draft?: Proposal;
  comments?: Comment[];
  catalog: Catalog;
};
export type Suggestion = { summary: string; proposals: Proposal[] };
export type DeskState = {
  providers: TrackerInfo[];
  scope?: Scope;
  drafts: Draft[];
};
export type Requests = {
  state: [undefined, DeskState];
  locate: [{ session: string; id: string }, DeskState];
  destination: [{ provider: string; project: string }, Scope];
  configure: [{ provider: string; key: string | null }, DeskState];
  projects: [
    { provider: string; cursor?: string },
    { user: Identity; projects: Page<Project> },
  ];
  connect: [
    {
      provider: string;
      project: string;
      link?: import("../projects/model").Link;
      issue?: { key: string; id: string };
    },
    DeskState,
  ];
  search: [Query, Page<Issue>];
  detail: [{ key: string }, Issue];
  comments: [{ key: string; cursor?: string }, Page<Comment>];
  catalog: [undefined, Catalog];
  suggest: [AgentRequest, Suggestion];
  stop: [undefined, void];
  save: [{ items: { proposal: Proposal; ref?: Reference }[] }, Draft[]];
  publish: [Reference[], Draft[]];
  discard: [Reference, void];
  restore: [Reference, void];
  link: [{ ref: Reference; key: string }, Draft];
  open: [string, void];
};
export type RequestName = keyof Requests;
export type TrackerBridge = <K extends RequestName>(
  name: K,
  args: Requests[K][0],
  scope?: Scope,
) => Promise<Requests[K][1]>;
export function sameScope(a?: Scope, b?: Scope) {
  return (
    !!a &&
    !!b &&
    a.provider === b.provider &&
    a.user.id === b.user.id &&
    a.project.id === b.project.id &&
    a.project.name === b.project.name
  );
}
export function fieldDiff(
  issue: Issue,
  fields: Partial<Fields>,
): Partial<Fields> {
  return Object.fromEntries(
    Object.entries(fields).filter(
      ([key, value]) =>
        JSON.stringify(issue[key as keyof Fields]) !== JSON.stringify(value),
    ),
  );
}
export const editable = (d: Draft) =>
  d.status === "draft" || d.status === "failed" || d.status === "conflict";
export const pending = (d: Draft) =>
  d.status !== "published" && d.status !== "linked";
