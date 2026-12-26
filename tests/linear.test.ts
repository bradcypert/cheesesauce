import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Linear } from "../src/issues/linear";
import { IssueDesk, type LocalState } from "../src/issues/desk";
import { RateLimited, Rejected } from "../src/issues/tracker";
import { operations } from "../src/issues/linear-queries";

const conn = <T>(nodes: T[], endCursor?: string) => ({
  nodes,
  pageInfo: { hasNextPage: !!endCursor, endCursor },
});
const team = {
  id: "team-a",
  name: "Engineering",
  key: "ENG",
  visibility: "public",
  organization: { urlKey: "sample" },
};
const row = {
  id: "uuid-42",
  team: { id: team.id },
  identifier: "ENG-42",
  title: "A bug",
  description: "Details",
  url: "https://linear.app/sample/issue/ENG-42/a-bug",
  state: { type: "started", name: "In progress" },
  creator: { displayName: "Alex" },
  assignee: { displayName: "Sam" },
  labels: conn([{ name: "Bug" }]),
  updatedAt: "yesterday",
  comments: conn([{ id: "c" }], "more"),
};
function fixture() {
  const key = randomUUID();
  let stored: string | undefined = key;
  const calls: { query: string; variables: Record<string, unknown> }[] = [];
  const replies: Record<string, unknown> = {
    [operations.viewer]: {
      viewer: {
        id: "me",
        displayName: "Alex",
        organization: { id: "org-a", name: "Sample" },
      },
    },
    [operations.teams]: { teams: conn([team], "teams-2") },
    [operations.search]: { team: { issues: conn([row], "next") } },
    [operations.issue]: { issue: row },
    [operations.comments]: {
      issue: {
        team: row.team,
        comments: conn(
          [{ body: "hello", createdAt: "now", user: row.creator }],
          "comments-2",
        ),
      },
    },
    [operations.labels]: {
      rows: conn([
        { id: "bug", name: "Bug" },
        { id: "group", name: "Area", isGroup: true },
      ]),
    },
    [operations.members]: {
      team: { rows: conn([{ id: "sam", name: "Sam" }]) },
    },
    [operations.states]: {
      team: {
        defaultIssueState: { id: "todo", type: "unstarted" },
        states: { nodes: [{ id: "closed", type: "completed", position: 1 }] },
      },
    },
    [operations.create]: { result: { success: true, issue: row } },
    [operations.update]: { result: { success: true, issue: row } },
    [operations.comment]: {
      result: { success: true, comment: { url: row.url + "#comment-123" } },
    },
  };
  const tracker = new Linear(
    {
      persistent: false,
      read: () => stored,
      write: (k) => {
        stored = k ?? undefined;
      },
    },
    async (url, init) => {
      assert.equal(url, "https://api.linear.app/graphql");
      assert.equal(init?.redirect, "error");
      const req = JSON.parse(String(init?.body));
      calls.push(req);
      if (new Headers(init?.headers).get("Authorization") !== key)
        return Response.json({ error: key }, { status: 401 });
      const data = replies[req.query];
      if (data instanceof Error) throw data;
      if (data instanceof Response) return data;
      return Response.json({ data });
    },
  );
  let state: LocalState = { drafts: [] };
  const desk = new IssueDesk(
    [tracker],
    {
      read: () => structuredClone(state),
      write: (d) => {
        state = structuredClone(d);
      },
    },
    [],
    async () => {},
  );
  const connect = async () =>
    (await desk.handle("connect", { provider: "linear", project: "ENG" }))
      .scope!;
  return { key, tracker, calls, replies, desk, connect, state: () => state };
}
test("Linear scopes teams and pagination, normalizes workflow, and keeps links inside the workspace", async () => {
  const { tracker, calls, replies } = fixture();
  const {
    items: [p],
    next,
  } = await tracker.projects("first");
  assert.equal(next, "teams-2");
  assert.equal(p.visibility, "Workspace");
  assert.equal(calls.at(-1)?.variables.after, "first");
  const result = await tracker.search(p, {
    text: "a bug",
    state: "open",
    mine: true,
    cursor: "cursor",
  });
  assert.equal(result.next, "next");
  assert.equal(result.items[0].key, "ENG-42");
  assert.equal(result.items[0].statusName, "In progress");
  assert.equal(result.items[0].moreComments, true);
  assert.equal(calls.at(-1)?.variables.after, "cursor");
  assert.match(
    JSON.stringify(calls.at(-1)?.variables.filter),
    /isMe.*containsIgnoreCase/,
  );
  assert.equal((await tracker.comments(p, "ENG-42")).next, "comments-2");
  assert.equal((await tracker.get(p, row.url)).id, row.id);
  await assert.rejects(
    tracker.get(p, row.url.replace("sample", "different")),
    /workspaces/,
  );
  assert.equal(
    tracker.validUrl("https://linear.app.evil.test/sample/issue/ENG-42"),
    false,
  );
  replies[operations.issue] = { issue: { ...row, team: { id: "other" } } };
  await assert.rejects(tracker.get(p, "ENG-42"), /teams/);
  replies[operations.issue] = {
    issue: { ...row, state: { type: "canceled", name: "Canceled" } },
  };
  assert.equal((await tracker.get(p, "eng-42")).state, "closed");
});
test("approved Linear mutations target stable IDs, translate workflow and preserve unrelated fields", async () => {
  const { tracker, calls, desk, connect } = fixture();
  const scope = await connect(),
    p = scope.project;
  const before = await tracker.get(p, "ENG-42");
  assert.deepEqual(await tracker.catalog(p), {
    labels: ["Bug"],
    assignees: ["Sam"],
  });
  const drafts = await desk.handle(
    "save",
    {
      items: [
        {
          proposal: {
            kind: "create",
            fields: {
              title: "Investigate",
              body: "Details",
              labels: ["Bug"],
              assignees: ["Sam"],
            },
          },
        },
        {
          proposal: {
            kind: "update",
            before,
            fields: { state: "closed", assignees: [], labels: [] },
          },
        },
        { proposal: { kind: "comment", before, fields: { body: "Fixed" } } },
      ],
    },
    scope,
  );
  const writes = () =>
    calls.filter((c) => c.query.startsWith("mutation")).map((c) => c.variables);
  assert.deepEqual(writes(), []);
  const result = await desk.handle("publish", drafts, scope);
  assert.ok(result.every((d) => d.status === "published"));
  assert.deepEqual(writes(), [
    {
      input: {
        teamId: p.id,
        title: "Investigate",
        description: "Details",
        labelIds: ["bug"],
        assigneeId: "sam",
      },
    },
    {
      id: row.id,
      input: { stateId: "closed", assigneeId: null, labelIds: [] },
    },
    { input: { issueId: row.id, body: "Fixed" } },
  ]);
  await tracker.publish(p, {
    kind: "update",
    before,
    fields: { state: "open" },
  });
  assert.deepEqual(writes().at(-1), { id: row.id, input: { stateId: "todo" } });
  await tracker.publish(p, {
    kind: "update",
    before,
    fields: { title: "New title" },
  });
  assert.deepEqual(writes().at(-1), {
    id: row.id,
    input: { title: "New title" },
  });
});
test("duplicate member names, expired keys and unavailable services cannot silently publish", async () => {
  const { tracker, calls, desk, connect, replies, key, state } = fixture();
  const scope = await connect();
  replies[operations.members] = {
    team: {
      rows: conn([
        { id: "a", name: "Sam" },
        { id: "b", name: "Sam" },
      ]),
    },
  };
  await assert.rejects(
    tracker.publish(scope.project, {
      kind: "create",
      fields: { title: "Check", assignees: ["Sam"] },
    }),
    Rejected,
  );
  assert.ok(!calls.some((c) => c.query.startsWith("mutation")));
  await assert.rejects(tracker.configure(randomUUID()), /API key/);
  assert.equal((await tracker.identity()).id, "org-a/me");
  replies[operations.search] = Error(key);
  await assert.rejects(
    tracker.search(scope.project, { state: "open", mine: false, text: "" }),
    /connection/,
  );
  replies[operations.viewer] = Response.json({
    errors: [{ message: key, extensions: { code: "UNAUTHENTICATED" } }],
  });
  await assert.rejects(tracker.identity(), /API key/);
  assert.ok(
    !JSON.stringify([
      state(),
      await desk.handle("state", undefined),
      calls,
    ]).includes(key),
  );
});
test("reconnecting a different workspace with identical issue keys hides earlier drafts and blocks stale approvals", async () => {
  const { desk, connect, replies, key } = fixture();
  const scope = await connect();
  const drafts = await desk.handle(
    "save",
    { items: [{ proposal: { kind: "create", fields: { title: "Private" } } }] },
    scope,
  );
  const cleared = await desk.handle("configure", {
    provider: "linear",
    key: null,
  });
  assert.equal(cleared.scope, undefined);
  assert.equal(cleared.providers[0].apiKey?.configured, false);
  await assert.rejects(connect(), /API key/);
  replies[operations.viewer] = {
    viewer: {
      id: "me",
      displayName: "Alex",
      organization: { id: "org-b", name: "Other" },
    },
  };
  await desk.handle("configure", { provider: "linear", key });
  await connect();
  assert.deepEqual((await desk.handle("state", undefined)).drafts, []);
  await assert.rejects(desk.handle("publish", drafts, scope), /project again/);
});
test("partial GraphQL success and lost mutation responses require reconciliation", async () => {
  const { desk, connect, replies } = fixture();
  const scope = await connect();
  const drafts = await desk.handle(
    "save",
    {
      items: [
        { proposal: { kind: "create", fields: { title: "Investigate" } } },
      ],
    },
    scope,
  );
  replies[operations.create] = Response.json({
    data: { result: { success: true } },
    errors: [{ message: "missing URL" }],
  });
  const [result] = await desk.handle("publish", drafts, scope);
  assert.equal(result.status, "uncertain");
  await assert.rejects(desk.handle("publish", [result], scope), /Review/);
});

test("Linear preserves valid rows and cursors after reassignment or oversized label lists", async () => {
  const { tracker, replies, connect } = fixture();
  const { user, project } = await connect();
  replies[operations.assigned] = {
    issues: conn(
      [
        { ...row, team, assignee: { id: "me" } },
        { ...row, team, id: "moved", assignee: null },
        { ...row, team, id: "bad-url", url: "invalid", assignee: { id: "me" } },
      ],
      "after",
    ),
  };
  const page = await tracker.incoming("assignments", user);
  assert.deepEqual(
    page.items.map((r) => r.issue?.id),
    [row.id],
  );
  assert.equal(page.removed?.length, 1);
  assert.equal(page.partial, true);
  assert.equal(page.next, "after");
  const oversized = { ...row, id: "oversized", labels: conn([], "more") };
  replies[operations.search] = {
    team: { issues: conn([oversized, row], "continue") },
  };
  const results = await tracker.search(project, {
    state: "open",
    mine: false,
    text: "",
  });
  assert.deepEqual(
    results.items.map((r) => r.id),
    [row.id],
  );
  assert.equal(results.partial, true);
  assert.equal(results.next, "continue");
  replies[operations.issue] = { issue: oversized };
  await assert.rejects(tracker.get(project, "ENG-42"), /Too many labels/);
  replies[operations.assigned] = Response.json({}, { status: 429 });
  await assert.rejects(tracker.incoming("assignments", user), RateLimited);
});
test("workspace discovery uses viewer assignments and explicit Linear review notifications only", async () => {
  const { tracker, replies, calls } = fixture();
  const user = await tracker.identity();
  replies[operations.assigned] = {
    issues: conn([{ ...row, team, assignee: { id: "me" } }], "next"),
  };
  const assigned = await tracker.incoming("assignments", user);
  assert.equal(assigned.next, "next");
  assert.equal(assigned.items[0].scope?.project.id, team.id);
  const event = {
    __typename: "PullRequestNotification",
    id: "notification",
    type: "pullRequestReviewRerequested",
    pullRequestId: "opaque",
    createdAt: "2026-01-01",
    user: { id: "me" },
  };
  replies[operations.reviews] = {
    viewer: { id: "me", organization: { id: "org-a", urlKey: "sample" } },
    notifications: conn([
      event,
      { ...event, user: { id: "other" } },
      { ...event, type: "mention" },
      { ...event, snoozedUntilAt: "2099-01-01" },
    ]),
  };
  const requests = await tracker.incoming("reviews", user);
  assert.equal(requests.items.length, 1);
  assert.equal(requests.items[0].kind, "notification");
  assert.equal(requests.items[0].url, "https://linear.app/sample/inbox");
  assert.ok(calls.every((c) => c.query.startsWith("query ")));
});

test("discussion drafts verify Linear team access, stay local and reopen without changing the destination during save", async () => {
  const { desk, state, calls, replies } = fixture();
  const scope = await desk.handle("destination", {
    provider: "linear",
    project: "ENG",
  });
  const id = randomUUID(),
    source = { session: randomUUID(), message: 3 };
  const save = () =>
    desk.saveFromSession(
      id,
      scope,
      { title: "Exercise startup", body: "Check a restart" },
      source,
    );
  await save();
  await save();
  assert.equal(state().drafts.length, 1);
  assert.equal(state().scope, undefined);
  assert.equal(
    (await desk.handle("locate", { id, session: source.session })).drafts[0]
      .fields.title,
    "Exercise startup",
  );
  replies[operations.teams] = {
    teams: conn([{ ...team, visibility: "private" }]),
  };
  await assert.rejects(save(), /destination/);
  await assert.rejects(
    desk.handle("locate", { id, session: source.session }),
    /project/,
  );
  assert.ok(
    calls.every((c) =>
      [operations.viewer, operations.teams].some((query) => query === c.query),
    ),
  );
});

test("Linear sharing verifies workflow states and keeps parent and blocker directions distinct", async () => {
  const { tracker, connect, replies, calls } = fixture();
  const { project } = await connect(),
    child = await tracker.get(project, row.identifier),
    other = { ...child, id: "other" };
  const source = {
    ...row,
    parent: null,
    relations: conn([]),
    inverseRelations: conn([]),
  };
  replies[operations.relations] = { issue: source };
  replies[operations.block] = { result: { success: true } };
  await tracker.relate(project, child, "parent", other);
  assert.deepEqual(calls.at(-1)?.variables, {
    id: child.id,
    input: { parentId: other.id },
  });
  await tracker.relate(project, child, "blocked", other);
  assert.deepEqual(calls.at(-1)?.variables, {
    input: { type: "blocks", issueId: other.id, relatedIssueId: child.id },
  });
  replies[operations.relations] = {
    issue: {
      ...source,
      parent: { id: "existing" },
      inverseRelations: conn([{ type: "blocks", issue: other }]),
    },
  };
  await assert.rejects(
    tracker.relate(project, child, "parent", other),
    Rejected,
  );
  assert.equal(
    await tracker.relation(project, child, "blocked", other),
    "present",
  );
  replies[operations.states] = {
    team: {
      states: conn([
        { id: "x", name: "Canceled", type: "canceled", position: 1 },
        { id: "y", name: "Doing", type: "started", position: 2 },
      ]),
    },
  };
  const flows = await tracker.workflows(project);
  assert.deepEqual(flows, [{ id: "y", name: "Doing", kind: "started" }]);
  const result = await tracker.publish(
    project,
    { kind: "update", fields: {}, before: child },
    flows[0],
  );
  assert.equal(result.identity?.id, child.id);
  assert.deepEqual(calls.at(-1)?.variables, {
    id: child.id,
    input: { stateId: "y" },
  });
});
