import { issueContext } from "../src/issues/context";
import { test } from "node:test";
import assert from "node:assert/strict";
import { IssueDesk, type LocalState } from "../src/issues/desk";
import { GitHub } from "../src/issues/github";
import { Rejected, type Tracker } from "../src/issues/tracker";
import { suggestions } from "../src/issues/agent";
import type {
  AgentRequest,
  Change,
  Issue,
  Proposal,
  Scope,
} from "../src/issues/types";

const issue: Issue = {
  id: "uuid-1",
  key: "DEV-17",
  display: "DEV-17",
  version: "v1",
  url: "https://example.org/DEV-17",
  author: "alice",
  comments: 0,
  body: "Investigate",
  title: "First issue",
  labels: ["bug"],
  assignees: [],
  state: "open",
  updated: "today",
};
const scope: Scope = {
  provider: "alternate",
  user: { name: "Alice", id: "u1" },
  project: { id: "p1", name: "Engineering", private: true },
};
const create: Proposal = {
  kind: "create",
  fields: { title: "Example", body: "Only this body" },
  source: { session: "local", excerpt: "private snippet" },
};
const comment: Proposal = {
  kind: "comment",
  fields: { body: "Hello" },
  before: issue,
};
function fixture() {
  let state: LocalState = { scope, drafts: [] };
  const sent: Change[] = [];
  const tracker: Tracker = {
    info: {
      id: "alternate",
      name: "Other",
      capabilities: ["create", "comment", "update"],
      setup: "",
      projectLabel: "Team",
    },
    async identity() {
      return scope.user;
    },
    async project() {
      return scope.project;
    },
    async projects() {
      return { items: [scope.project] };
    },
    async get() {
      return issue;
    },
    async comments() {
      return { items: [] };
    },
    async search() {
      return { items: [issue] };
    },
    async catalog() {
      return { labels: [], assignees: [] };
    },
    async publish(_p, c) {
      sent.push(c);
      return { display: "DEV-42", url: "https://example.org/DEV-42" };
    },
    validUrl() {
      return false;
    },
  };
  const open = () =>
    new IssueDesk(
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
  const desk = open();
  const save = (...proposals: Proposal[]) =>
    desk.handle(
      "save",
      {
        items: proposals.map((proposal) => ({
          proposal: structuredClone(proposal),
        })),
      },
      scope,
    );
  return { open, desk, tracker, save, sent, read: () => state };
}
test("the desk hides saved drafts until identity and project access are verified again", async () => {
  const { open, tracker, save, read } = fixture();
  const [draft] = await save(create);
  const desk = open();
  tracker.identity = async () => ({ ...scope.user, id: "someone-else" });
  assert.deepEqual((await desk.handle("state", undefined)).drafts, []);
  await assert.rejects(desk.handle("discard", draft, scope));
  tracker.identity = async () => scope.user;
  tracker.project = async () => {
    throw new Rejected("offline");
  };
  const hidden = await desk.handle("state", undefined);
  assert.equal(hidden.scope, undefined);
  assert.deepEqual(hidden.drafts, []);
  assert.equal(read().drafts.length, 1);
  tracker.project = async () => scope.project;
  assert.equal((await desk.handle("state", undefined)).drafts[0].id, draft.id);
});

test("a successful GitHub write with an unexpected destination cannot be replayed", async () => {
  const { desk, save, tracker, open } = fixture();
  let posts = 0;
  const github = new GitHub(async () => {
    posts++;
    return { number: 1, html_url: "https://github.com/org/moved/issues/1" };
  });
  tracker.publish = (_, change) =>
    github.publish({ ...scope.project, name: "org/original" }, change);
  const [result] = await desk.handle("publish", await save(create), scope);
  assert.equal(result.status, "uncertain");
  await assert.rejects(open().handle("publish", [result], scope), /latest/);
  assert.equal(posts, 1);
});

test("opaque provider keys, revision-specific approval and local-only links survive restart", async () => {
  const { open, desk, save, sent } = fixture();
  const [d] = await save(create);
  assert.equal(sent.length, 0);
  const ref = { id: d.id, revision: d.revision };
  const [changed] = await desk.handle(
    "save",
    { items: [{ ref, proposal: { ...create, fields: { title: "Revised" } } }] },
    scope,
  );
  await assert.rejects(desk.handle("publish", [ref], scope), /changed/);
  const link = await desk.handle(
    "link",
    { ref: changed, key: issue.key },
    scope,
  );
  assert.equal(link.status, "linked");
  const list = await open().handle("state", undefined);
  assert.equal(list.drafts[0].result?.display, "DEV-17");
  assert.equal(list.drafts[0].source?.excerpt, "private snippet");
  assert.equal(sent.length, 0);
});
test("batch isolates stale, rejected, uncertain and published writes without replay", async () => {
  const { desk, open, save, tracker } = fixture();
  const writes: string[] = [];
  tracker.publish = async (_p, c) => {
    const title = c.fields.title!;
    writes.push(title);
    if (title === "denied") throw new Rejected("Permission denied.");
    if (title === "timeout") throw Error("timed out");
    return { display: "DEV-42", url: issue.url };
  };
  tracker.get = async () => ({ ...issue, body: "Someone else's edit" });
  const drafts = await save(
    comment,
    ...["ok", "denied", "timeout"].map((title) => ({
      ...create,
      fields: { title },
    })),
  );
  const result = await desk.handle("publish", drafts, scope);
  assert.deepEqual(
    result.map((d) => d.status),
    ["conflict", "published", "failed", "uncertain"],
  );
  assert.deepEqual(writes, ["ok", "denied", "timeout"]);
  const restart = open();
  for (const i of [0, 1, 3])
    await assert.rejects(
      restart.handle("publish", [result[i]], scope),
      /latest/,
    );
  assert.equal(writes.length, 3);
  const failed = (await restart.handle("state", undefined)).drafts[2];
  assert.equal(failed.source?.excerpt, "private snippet");
});
test("account and visibility changes, duplicate selections and concurrent submits stop before a write", async () => {
  const { desk, save, tracker, sent } = fixture();
  const d = await save(create);
  tracker.identity = async () => ({ ...scope.user, id: "other" });
  await assert.rejects(desk.handle("publish", d, scope), /changed/);
  tracker.identity = async () => scope.user;
  tracker.project = async () => ({ ...scope.project, private: false });
  await assert.rejects(desk.handle("publish", d, scope), /visibility/);
  tracker.project = async () => scope.project;
  await assert.rejects(desk.handle("publish", [...d, ...d], scope), /distinct/);
  const first = desk.handle("publish", d, scope);
  await assert.rejects(desk.handle("publish", d, scope), /finish/);
  await first;
  assert.equal(sent.length, 1);
});
test("crash during delivery requires reconciliation after restart", async () => {
  const { save, read, open } = fixture();
  await save(create);
  read().drafts[0].status = "publishing";
  const restart = open();
  const { drafts } = await restart.handle("state", undefined);
  assert.equal(drafts[0].status, "uncertain");
  await assert.rejects(restart.handle("publish", drafts, scope), /latest/);
});
test("agent proposals are restricted to the selection and the supported fields", () => {
  const r: AgentRequest = {
    provider: "demo",
    model: "model",
    instruction: "triage",
    catalog: { labels: [], assignees: [] },
    issues: [issue],
  };
  const propose = (action: unknown) =>
    suggestions(JSON.stringify({ summary: "Review", actions: [action] }), r);
  const edit = {
    kind: "update",
    key: "DEV-17",
    fields: { title: issue.title, labels: ["bug", "urgent"] },
  };
  assert.deepEqual(propose(edit).proposals[0].fields, {
    labels: ["bug", "urgent"],
  });
  assert.throws(() => propose({ ...edit, key: "other" }), /outside/);
  assert.throws(
    () => propose({ ...edit, fields: { repo: "other" } }),
    /Unsupported/,
  );
  assert.throws(() => propose({ ...edit, kind: "delete" }), /Unknown/);
  assert.throws(() => propose({ ...edit, kind: "comment" }), /comment/);
  assert.throws(() => suggestions("not JSON", r), /proposal/);
});
test("GitHub adapter scopes queries, filters PRs and publishes only changed fields", async () => {
  const calls: { path: string; method: string; body: unknown }[] = [];
  const p = { name: "org/repo", private: false, id: "456" };
  const raw = {
    id: 123,
    number: 17,
    title: "Bug",
    body: null,
    user: { login: "a" },
    updated_at: "v1",
    comments: 0,
    labels: [],
    assignees: [],
    state: "open",
    html_url: "https://github.com/org/repo/issues/17",
  };
  const api = new GitHub(async (path, method = "GET", body) => {
    calls.push({ path, method, body });
    if (path.includes("search/issues"))
      return { items: [raw, { ...raw, pull_request: {} }], total_count: 2 };
    if (path.includes("?"))
      return Array.from({ length: 30 }, (_, i) =>
        i ? { ...raw, pull_request: {} } : raw,
      );
    if (path.endsWith("/comments"))
      return { html_url: raw.html_url + "#issuecomment-18" };
    return raw;
  });
  const first = await api.search(p, { text: "", state: "open", mine: false });
  assert.equal(first.items.length, 1);
  assert.equal(first.next, "2");
  const found = await api.search(p, {
    text: "find this",
    state: "all",
    mine: true,
  });
  assert.equal(found.items.length, 1);
  assert.match(
    decodeURIComponent(calls[1].path),
    /repo:org\/repo.*is:issue.*assignee:@me/,
  );
  const before = await api.get(p, "17");
  await api.publish(p, {
    kind: "comment",
    before,
    fields: { body: "Text @file" },
  });
  const result = await api.publish(p, {
    kind: "update",
    before,
    fields: { labels: ["bug"], state: "closed", assignees: ["alice"] },
  });
  assert.match(result.warning!, /labels and assignees/);
  await api.publish(p, create);
  assert.deepEqual(calls.slice(-3), [
    {
      path: "repos/org/repo/issues/17/comments",
      method: "POST",
      body: { body: "Text @file" },
    },
    {
      path: "repos/org/repo/issues/17",
      method: "PATCH",
      body: { labels: ["bug"], state: "closed", assignees: ["alice"] },
    },
    { path: "repos/org/repo/issues", method: "POST", body: create.fields },
  ]);
  await assert.rejects(api.project("org/.."));
  await assert.rejects(api.get(p, "../user"));
  assert.equal(
    api.validUrl("https://github.com.evil.com/org/repo/issues/17"),
    false,
  );
});

test("an unconfirmed create can only be retried after explicit reconciliation and fresh review", async () => {
  const { desk, save, tracker } = fixture();
  let count = 0;
  tracker.publish = async () => {
    if (++count === 1) throw Error("timeout");
    return { display: "DEV-17", url: issue.url };
  };
  const [result] = await desk.handle("publish", await save(create), scope);
  const old = { id: result.id, revision: result.revision };
  await desk.handle("restore", old, scope);
  await assert.rejects(desk.handle("publish", [old], scope), /changed/);
  assert.equal(count, 1);
  const { drafts } = await desk.handle("state", undefined);
  assert.equal(
    (await desk.handle("publish", drafts, scope))[0].status,
    "published",
  );
  assert.equal(count, 2);
});
test("PR update drafts cannot be duplicated before or after publishing", async () => {
  const { save, desk, sent } = fixture();
  const update = {
    ...comment,
    source: { pull: "https://github.com/example/test/pull/4" },
  };
  await assert.rejects(save(update, update), /already/);
  const [draft] = await save(update);
  await assert.rejects(save(update), /already/);
  assert.equal(sent.length, 0);
  await desk.handle("publish", [draft], scope);
  await assert.rejects(save(update), /already/);
  assert.equal(sent.length, 1);
});

test("opening a saved tracker link checks the exact account and project before switching desks", async () => {
  const { desk, tracker, read } = fixture();
  const link = {
    provider: scope.provider,
    user: scope.user.id,
    project: scope.project.id,
    name: scope.project.name,
  };
  const connect = () =>
    desk.handle("connect", {
      provider: link.provider,
      project: link.name,
      link,
    });
  await connect();
  const before = structuredClone(read());
  tracker.identity = async () => ({ ...scope.user, id: "other" });
  await assert.rejects(connect(), /linked tracker/);
  tracker.identity = async () => scope.user;
  tracker.project = async () => ({ ...scope.project, id: "different" });
  await assert.rejects(connect(), /linked tracker/);
  assert.deepEqual(read(), before);
});

test("issue context shows the excerpt and draft fields without local record identifiers", () => {
  const context = issueContext({
    provider: "demo",
    model: "demo",
    instruction: "triage",
    catalog: { labels: [], assignees: [] },
    source: create.source,
    draft: create,
    issues: [issue],
  });
  assert.equal(context.excerpt, "private snippet");
  assert.deepEqual(context.currentDraft, {
    kind: "create",
    fields: create.fields,
  });
  assert.equal(context.issues[0].key, issue.key);
  assert.doesNotMatch(
    JSON.stringify(context),
    /uuid-1|example.org|session|local/,
  );
});
