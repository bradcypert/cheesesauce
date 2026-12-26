import {
  incomingId,
  type Feed,
  type IncomingPage,
} from "../workspace/discovery";
import type { Incoming } from "../workspace/model";
import type { Identity } from "./types";
import { operations as op } from "./linear-queries";
import {
  NotFound,
  RateLimited,
  readRows,
  Rejected,
  type Tracker,
  type Workflow,
  type Relationship,
  type RelationState,
} from "./tracker";
import type { Change, Issue, Page, Project, Query, TrackerInfo } from "./types";

type Secret = {
  persistent: boolean;
  read(): string | undefined;
  write(value: string | null): void;
};
type Connection<T> = {
  nodes: T[];
  pageInfo: { hasNextPage: boolean; endCursor?: string };
};
type Team = {
  id: string;
  name: string;
  key: string;
  visibility: string;
  organization: { urlKey: string };
};
type Person = { displayName: string };
type Named = { id: string; name: string; isGroup?: boolean };
type State = { id: string; name: string; type: string; position: number };
type Row = {
  id: string;
  identifier: string;
  title: string;
  description?: string;
  url: string;
  updatedAt: string;
  team: { id: string };
  creator?: Person;
  assignee?: Person;
  state: { type: string; name: string };
  labels: Connection<Named>;
  comments: Connection<{ id: string }>;
};
const closed = ["completed", "canceled", "duplicate"];
const setup =
  "Create a personal API key in Linear under Settings → Security & access. Grant access only to the teams and actions you need.";
const authError =
  "Check your Linear API key and team access in the tracker picker.";
const link =
  /^https:\/\/linear\.app\/([\w-]+)\/issue\/([a-z][a-z0-9]*-\d+)(?:\/[\w%.-]*)?(?:#comment-[\w-]+)?$/i;
function cursor<T>(connection: Connection<T>) {
  const { hasNextPage, endCursor } = connection.pageInfo;
  if (hasNextPage && !endCursor)
    throw Error("Linear returned an incomplete page.");
  return hasNextPage ? endCursor : undefined;
}
function page<T, U>(connection: Connection<T>, map: (row: T) => U) {
  return {
    items: connection.nodes.map(map),
    next: cursor(connection),
  };
}
function project(row: Team): Project {
  return {
    id: row.id,
    name: row.key,
    title: row.name,
    workspace: row.organization.urlKey,
    private: row.visibility !== "public",
    visibility:
      row.visibility === "public"
        ? "Workspace"
        : row.visibility === "private"
          ? "Private"
          : "Restricted",
  };
}
function checkTeam(p: Project, row: { team: { id: string } }) {
  if (row.team.id !== p.id)
    throw new Rejected("Switch teams to open this issue.");
}
function issue(p: Project, r: Row): Issue {
  checkTeam(p, r);
  if (r.labels.pageInfo.hasNextPage)
    throw new Rejected("Too many labels to safely edit this issue.");
  return {
    id: r.id,
    key: r.identifier,
    display: r.identifier,
    url: r.url,
    title: r.title,
    body: r.description ?? "",
    author: r.creator?.displayName ?? "Unknown",
    labels: r.labels.nodes.map((l) => l.name),
    assignees: r.assignee ? [r.assignee.displayName] : [],
    state: closed.includes(r.state.type) ? "closed" : "open",
    statusName: r.state.name,
    statusType: r.state.type,
    updated: r.updatedAt,
    version: r.updatedAt,
    comments: r.comments.nodes.length,
    moreComments: r.comments.pageInfo.hasNextPage,
  };
}
function resolve(items: Named[], name: string) {
  const matches = items.filter(
    (i) => i.name.toLowerCase() === name.toLowerCase(),
  );
  if (matches.length !== 1)
    throw new Rejected(
      "Choose an unambiguous Linear label or team member. Check the spelling and team.",
    );
  return matches[0].id;
}

export class Linear implements Tracker {
  constructor(
    private secret: Secret,
    private send: typeof fetch = (...args) => fetch(...args),
  ) {}
  get info(): TrackerInfo {
    return {
      id: "linear",
      name: "Linear",
      projectLabel: "Team",
      setup,
      capabilities: ["create", "update", "comment"],
      singleAssignee: true,
      apiKey: {
        configured: !!this.secret.read(),
        persistent: this.secret.persistent,
      },
    };
  }
  validUrl(url: string) {
    return link.test(url);
  }
  private async request<T>(
    query: string,
    variables: object = {},
    key = this.secret.read(),
  ): Promise<T> {
    if (!key) throw new Rejected(authError);
    let response: Response;
    try {
      response = await this.send("https://api.linear.app/graphql", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(30000),
        headers: { Authorization: key, "Content-Type": "application/json" },
        body: JSON.stringify({ query, variables }),
      });
    } catch {
      throw Error("Linear did not confirm the request. Check your connection.");
    }
    if ([401, 403].includes(response.status)) throw new Rejected(authError);
    if (response.status === 429)
      throw new RateLimited("Linear rate limit reached. Try again later.");
    const result = (await response.json().catch(() => null)) as {
      data?: T;
      errors?: { extensions?: { code?: string } }[];
    } | null;
    const code = result?.errors?.[0]?.extensions?.code;
    if (!result?.data && code === "RATELIMITED")
      throw new RateLimited("Linear rate limit reached. Try again later.");
    if (query === op.issue && code === "ENTITY_NOT_FOUND")
      throw new NotFound(
        "Linear issue unavailable. Check the team and your access.",
      );
    if (!response.ok || !result?.data || result.errors?.length) {
      if (
        !result?.data &&
        ["AUTHENTICATION_ERROR", "UNAUTHENTICATED", "FORBIDDEN"].includes(
          code ?? "",
        )
      )
        throw new Rejected(authError);
      if (
        !result?.data &&
        (response.status === 400 ||
          code === "BAD_USER_INPUT" ||
          code === "GRAPHQL_VALIDATION_FAILED")
      )
        throw new Rejected(
          "Linear rejected the request. Check the team and issue fields.",
        );
      throw Error(
        "Linear did not return a complete result. Check access and try refreshing.",
      );
    }
    return result.data;
  }
  async configure(key: string | null) {
    if (key !== null) {
      if (typeof key !== "string" || !/^[!-~]{8,512}$/.test(key))
        throw new Rejected("Enter a valid Linear API key.");
      await this.identity(key);
    }
    this.secret.write(key);
  }
  async identity(key?: string) {
    const { viewer } = await this.request<{
      viewer: Person & { id: string; organization: Named };
    }>(op.viewer, {}, key);
    return {
      id: viewer.organization.id + "/" + viewer.id,
      name: viewer.displayName + " · " + viewer.organization.name,
    };
  }
  async incoming(
    feed: Feed,
    user: Identity,
    after?: string,
  ): Promise<IncomingPage> {
    const provider = "Linear",
      account = user.id;
    if (feed === "assignments") {
      const { issues } = await this.request<{
        issues: Connection<
          Pick<Row, "id" | "identifier" | "updatedAt" | "title" | "url"> & {
            team: Team;
            assignee: { id: string };
          }
        >;
      }>(op.assigned, { after });
      const removed: string[] = [];
      const assigned = issues.nodes.filter((row) => {
        if (row?.assignee?.id && account.endsWith("/" + row.assignee.id))
          return true;
        if (row?.id)
          removed.push(incomingId("linear", account, "assignment", row.id));
        return false;
      });
      const result = readRows(assigned, (row): Incoming => {
        const p = project(row.team);
        if (!this.validUrl(row.url)) throw Error("Invalid issue link.");
        return {
          id: incomingId("linear", account, "assignment", row.id),
          account,
          provider,
          kind: "assignment",
          title: row.title,
          project: p.title ?? p.name,
          scope: { provider: "linear", user, project: p },
          display: row.identifier,
          issue: { id: row.id, key: row.identifier },
          updated: Date.parse(row.updatedAt),
          version: row.updatedAt,
          url: row.url,
        };
      });
      return { ...result, removed, next: cursor(issues) };
    }
    type Notification = {
      __typename: string;
      id: string;
      type: string;
      pullRequestId: string;
      createdAt: string;
      user: { id: string };
      actor?: Person;
      snoozedUntilAt?: string;
    };
    const { viewer, notifications } = await this.request<{
      viewer: { id: string; organization: { id: string; urlKey: string } };
      notifications: Connection<Notification>;
    }>(op.reviews, { after });
    const workspace = viewer.organization.urlKey;
    if (
      viewer.organization.id + "/" + viewer.id !== account ||
      !/^([\w-]+)$/.test(workspace)
    )
      throw new Rejected("Viewer changed.");
    // Linear exposes an opaque PR identifier. Do not infer a GitHub URL or
    // outstanding review state from historical notification text.
    const result = page(notifications, (n) => n);
    const items: Incoming[] = [];
    for (const n of result.items) {
      if (
        n.__typename !== "PullRequestNotification" ||
        n.user.id !== viewer.id ||
        ![
          "pullRequestReviewRequested",
          "pullRequestReviewRerequested",
        ].includes(n.type) ||
        Date.parse(n.snoozedUntilAt ?? "") > Date.now()
      )
        continue;
      items.push({
        id: incomingId("linear", account, "notification", n.pullRequestId),
        provider,
        account,
        project: workspace,
        title:
          "Review requested" + (n.actor ? " by " + n.actor.displayName : ""),
        kind: "notification",
        display: "Review notification",
        reason: "Linear · Review notification",
        version: n.id,
        updated: Date.parse(n.createdAt),
        url: "https://linear.app/" + workspace + "/inbox",
      });
    }
    return { items, next: result.next };
  }
  async projects(after?: string) {
    return page(
      (await this.request<{ teams: Connection<Team> }>(op.teams, { after }))
        .teams,
      project,
    );
  }
  async project(name: string) {
    const key = name.trim().toUpperCase();
    const { teams } = await this.request<{ teams: Connection<Team> }>(
      op.teams,
      { filter: { key: { eq: key } } },
    );
    if (teams.nodes.length !== 1 || teams.nodes[0].key !== key)
      throw new Rejected("Choose an available team or enter its key.");
    return project(teams.nodes[0]);
  }
  async search(p: Project, q: Query): Promise<Page<Issue>> {
    const text = q.text.trim();
    if (/^[a-z][a-z0-9]*-\d+$/i.test(text) || /^https?:\/\//i.test(text))
      return { items: [await this.get(p, text)] };
    const filter = {
      state:
        q.state === "all"
          ? undefined
          : { type: { [q.state === "open" ? "nin" : "in"]: closed } },
      assignee: q.mine ? { isMe: { eq: true } } : undefined,
      and: text
        ? text
            .split(/\s+/)
            .slice(0, 12)
            .map((containsIgnoreCase) => ({
              or: [
                { title: { containsIgnoreCase } },
                { description: { containsIgnoreCase } },
              ],
            }))
        : undefined,
    };
    const { team } = await this.request<{ team: { issues: Connection<Row> } }>(
      op.search,
      { id: p.id, after: q.cursor, filter },
    );
    return {
      ...readRows(team.issues.nodes, (r) => issue(p, r)),
      next: cursor(team.issues),
    };
  }
  private key(p: Project, value: string) {
    const url = value.match(link);
    if (url && url[1] !== p.workspace)
      throw new Rejected("Switch Linear workspaces to open this issue.");
    const key = (url?.[2] ?? value).toUpperCase();
    if (!/^[A-Z][A-Z0-9]*-\d+$/.test(key) || !key.startsWith(p.name + "-"))
      throw new Rejected("Enter an issue key from the selected team.");
    return key;
  }
  async get(p: Project, key: string) {
    const { issue: row } = await this.request<{ issue: Row | null }>(op.issue, {
      id: this.key(p, key),
    });
    if (row === null)
      throw new NotFound(
        "Linear issue unavailable. Check the team and your access.",
      );
    return issue(p, row);
  }
  async comments(p: Project, key: string, after?: string) {
    type Entry = { body: string; createdAt: string; user?: Person };
    const { issue } = await this.request<{
      issue: { team: { id: string }; comments: Connection<Entry> };
    }>(op.comments, { id: this.key(p, key), after });
    checkTeam(p, issue);
    return page(issue.comments, (c) => ({
      author: c.user?.displayName ?? "Unknown",
      text: c.body,
      created: c.createdAt,
    }));
  }
  private async options(p: Project, query: string) {
    const items: Named[] = [];
    let after: string | undefined;
    do {
      type Rows = { rows: Connection<Named> };
      const data = await this.request<Rows | { team: Rows }>(query, {
        id: p.id,
        after,
      });
      const result = page(
        "team" in data ? data.team.rows : data.rows,
        (x) => x,
      );
      items.push(...result.items.filter((x) => !x.isGroup));
      after = result.next;
    } while (after);
    return items;
  }
  async catalog(p: Project) {
    const [labels, members] = await Promise.all([
      this.options(p, op.labels),
      this.options(p, op.members),
    ]);
    const names = (items: Named[]) =>
      [...new Set(items.map((i) => i.name))].sort();
    return { labels: names(labels), assignees: names(members) };
  }
  private async state(p: Project, status: string) {
    const { team } = await this.request<{
      team: { defaultIssueState?: State; states: { nodes: State[] } };
    }>(op.states, { id: p.id });
    const states = team.states.nodes.sort((a, b) => a.position - b.position);
    const target =
      status === "closed"
        ? states.find((s) => s.type === "completed")
        : [team.defaultIssueState, ...states].find(
            (s) => s && ["unstarted", "backlog"].includes(s.type),
          );
    if (!target)
      throw new Rejected(
        "No matching Linear workflow state. Change the status in Linear.",
      );
    return target.id;
  }
  relationships: Relationship[] = ["parent", "blocked"];
  async relation(
    p: Project,
    source: Issue,
    kind: Relationship,
    target: Issue,
  ): Promise<RelationState> {
    type Ref = { id: string };
    const { issue } = await this.request<{
      issue: {
        id: string;
        team: Ref;
        parent?: Ref;
        relations: Connection<{ type: string; relatedIssue: Ref }>;
        inverseRelations: Connection<{ type: string; issue: Ref }>;
      };
    }>(op.relations, { id: source.id });
    checkTeam(p, issue);
    if (issue.id !== source.id)
      throw new Rejected("Refresh this Linear issue.");
    if (kind === "parent")
      return !issue.parent
        ? "available"
        : issue.parent.id === target.id
          ? "present"
          : "occupied";
    // Linear may replace a conflicting relation between the same two issues.
    const incoming = issue.inverseRelations.nodes.find(
      (r) => r.issue.id === target.id,
    );
    if (incoming?.type === "blocks") return "present";
    if (
      incoming ||
      issue.relations.nodes.some((r) => r.relatedIssue.id === target.id) ||
      issue.relations.pageInfo.hasNextPage ||
      issue.inverseRelations.pageInfo.hasNextPage
    )
      return "occupied";
    return "available";
  }
  async relate(p: Project, source: Issue, kind: Relationship, target: Issue) {
    if ((await this.relation(p, source, kind, target)) !== "available")
      throw new Rejected("Check the existing Linear relationship.");
    const parent = kind === "parent";
    const { result } = await this.request<{
      result: { success: boolean; issue?: { id: string } };
    }>(
      parent ? op.update : op.block,
      parent
        ? { id: source.id, input: { parentId: target.id } }
        : {
            input: {
              type: "blocks",
              issueId: target.id,
              relatedIssueId: source.id,
            },
          },
    );
    if (result?.success === false)
      throw new Rejected("Linear rejected this relationship.");
    if (!result?.success || (parent && result.issue?.id !== source.id))
      throw Error("Linear did not confirm this relationship.");
  }
  async workflows(p: Project): Promise<Workflow[]> {
    const { team } = await this.request<{
      team: { states: { nodes: State[] } };
    }>(op.states, { id: p.id });
    return team.states.nodes
      .sort((a, b) => a.position - b.position)
      .flatMap((s) =>
        s.type === "started" || s.type === "completed"
          ? [{ id: s.id, name: s.name, kind: s.type }]
          : [],
      );
  }
  async publish(
    p: Project,
    { kind, fields, before }: Change,
    workflow?: Workflow,
  ) {
    const input: Record<string, unknown> = {};
    try {
      if (kind === "comment") {
        input.issueId = before!.id;
        input.body = fields.body;
      } else {
        if (kind === "create") input.teamId = p.id;
        if (fields.title !== undefined) input.title = fields.title;
        if (fields.body !== undefined) input.description = fields.body;
        if (fields.assignees) {
          if (fields.assignees.length > 1)
            throw new Rejected("Linear supports one assignee per issue.");
          input.assigneeId = fields.assignees.length
            ? resolve(await this.options(p, op.members), fields.assignees[0])
            : null;
        }
        if (fields.labels) {
          const labels = fields.labels.length
            ? await this.options(p, op.labels)
            : [];
          input.labelIds = fields.labels.map((name) => resolve(labels, name));
        }
        if (workflow) input.stateId = workflow.id;
        else if (fields.state)
          input.stateId = await this.state(p, fields.state);
      }
    } catch (e) {
      if (e instanceof Rejected) throw e;
      throw new Rejected(
        "Could not check Linear fields. Refresh and try again.",
      );
    }
    type Result = {
      success: boolean;
      issue?: { id?: string; identifier: string; url: string };
      comment?: { url: string };
    };
    const { result } = await this.request<{ result: Result }>(op[kind], {
      input,
      id: kind === "update" ? before!.id : undefined,
    });
    if (result?.success === false)
      throw new Rejected(
        "Linear rejected this change. Check your permissions and fields.",
      );
    const url = result?.issue?.url ?? result?.comment?.url;
    const display = result?.issue?.identifier ?? before?.display;
    if (!result?.success || !url || !display || !this.validUrl(url))
      throw Error("Linear did not confirm this change.");
    return {
      display,
      url,
      identity: result.issue?.id
        ? { id: result.issue.id, key: result.issue.identifier }
        : undefined,
    };
  }
}
