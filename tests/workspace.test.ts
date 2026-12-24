import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { journal } from "../src/workspace/journal";
import {
  combine,
  taskItem,
  reviewKey,
  type Incoming,
} from "../src/workspace/model";
import { Discovery, type Source } from "../src/workspace/discovery";
import { GitHub } from "../src/issues/github";
import { Rejected } from "../src/issues/tracker";
import type { Task } from "../src/tasks/types";
import type { Draft } from "../src/issues/types";
const user = { id: "42", name: "alex" },
  project = { id: "repo", name: "orbit/core", private: true };
const scope = { provider: "github", user, project };
const row: Incoming = {
  id: "assignment",
  kind: "assignment",
  provider: "GitHub",
  scope,
  account: user.id,
  project: project.name,
  title: "A fix",
  display: "#1",
  version: "1",
  updated: 1,
  issue: { id: "issue", key: "1" },
};
const task = {
  id: "task",
  scope,
  issue: { id: "issue", title: "A fix", display: "#1" },
  phase: "draft",
  version: 2,
  checks: [],
  updated: 1,
} as unknown as Task;
test("account and provider isolate view history and unsent text", () => {
  const db = new DatabaseSync(":memory:");
  const book = journal(db),
    owner = { account: "one", provider: "agent" };
  book.save(owner, "draft", "hello");
  assert.deepEqual(book.read({ ...owner, provider: "other" }), {});
  assert.deepEqual(book.read({ ...owner, account: "two" }), {});
  assert.equal(journal(db).read(owner).draft, "hello");
  book.save(owner, "draft", null);
  assert.deepEqual(book.read(owner), {});
  db.close();
});
test("rank current evidence, avoid duplicate assignment rows and never join by title", () => {
  const review: Task = {
    ...task,
    phase: "review",
    revision: { patch: "", stats: "", tree: "abc", captured: 1 },
    checks: [{ command: "test", output: "", status: "failed" }],
  };
  assert.equal(taskItem(review).view?.report, true);
  assert.equal(
    reviewKey(review),
    reviewKey({ ...review, revision: { ...review.revision!, captured: 45 } }),
  );
  assert.notEqual(
    reviewKey(review),
    reviewKey({ ...review, revision: { ...review.revision!, tree: "def" } }),
  );
  assert.equal(taskItem({ ...review, phase: "implementing" }).group, "Running");
  assert.equal(taskItem({ ...review, changed: true }).priority, 0);
  const other = {
    ...row,
    id: "other",
    scope: { ...scope, project: { ...project, id: "another" } },
  };
  const items = combine([taskItem(task)], [task], [row, other], {});
  assert.equal(items.length, 2);
  assert.equal(items[0].group, "Needs you");
  assert.equal(items[0].linked?.[0].id, row.id);
  assert.equal(items[1].group, "Incoming");
  assert.equal(combine([], [], [row], { assignment: "1" })[0].group, "Recent");
  assert.equal(
    combine([], [], [row], { assignment: "old" })[0].group,
    "Incoming",
  );
});
test("pagination preserves earlier evidence only for the verified account, and denied projects hide drafts", async () => {
  let mode = "ok",
    identity = user;
  const source: Source = {
    info: new GitHub().info,
    identity: async () => identity,
    project: async () => {
      if (mode === "denied") throw new Rejected();
      return project;
    },
    incoming: async (feed, u, cursor) => {
      if (feed === "reviews") throw new Rejected();
      if (mode === "empty" || mode === "denied") return { items: [] };
      if (!cursor) return { items: [], next: "next" };
      if (mode === "partial") throw Error("offline");
      return { items: [row] };
    },
  };
  const draft = {
    id: "d",
    scope,
    fields: { title: "Private" },
    status: "draft",
    updated: 1,
    kind: "create",
    revision: 1,
  } as Draft;
  const discovery = new Discovery([source], () => [draft]);
  const scan = async () =>
    (await discovery.discover(true)).flatMap((s) => s.rows);
  assert.equal((await scan()).length, 2);
  mode = "partial";
  const partial = await discovery.discover(true);
  assert.equal(partial[0].partial, true);
  assert.deepEqual(partial[0].rows, [row]);
  identity = { ...user, id: "someone" };
  assert.deepEqual(await scan(), []);
  identity = user;
  mode = "ok";
  await scan();
  mode = "empty";
  assert.deepEqual(
    (await scan()).map((r) => r.draftId),
    ["d"],
  );
  mode = "denied";
  assert.deepEqual(await scan(), []);
});
test("GitHub verifies direct requests, distinguishes teams and allows only confirmed PR URLs", async () => {
  let team = false,
    head = "a";
  const url = "https://github.com/orbit/core/pull/12";
  const repo = { id: 1, full_name: project.name, private: true };
  const gh = new GitHub(async (path, method) => {
    assert.equal(method, undefined);
    if (path === "user") return { id: 42, login: "alex" };
    if (path === "repos/orbit/core/pulls/12")
      return {
        state: "open",
        html_url: url,
        user: { id: 50 },
        head: { sha: head },
        requested_reviewers: team ? [] : [{ id: 42 }],
        requested_teams: [{ slug: "test" }],
        base: { repo },
      };
    const query = new URLSearchParams(path.split("?")[1]).get("q");
    if (query?.includes("assignee:")) return { items: [], total_count: 0 };
    assert.equal(query, "is:open is:pr review-requested:@me");
    return {
      items: [
        {
          id: 12,
          state: "open",
          html_url: url,
          number: 12,
          pull_request: {},
          title: "test",
          updated_at: "2026-01-01",
          repository_url: "https://api.github.com/repos/orbit/core",
        },
      ],
      total_count: 1,
    };
  });
  const desk = new Discovery([gh], () => []);
  const [first] = (await desk.discover(true)).flatMap((s) => s.rows);
  assert.equal(first.team, false);
  assert.equal(await desk.url(first.id), url);
  await assert.rejects(desk.url("https://example.com"));
  team = true;
  head = "b";
  const [second] = (await desk.discover(true)).flatMap((s) => s.rows);
  assert.equal(second.team, true);
  assert.notEqual(second.version, first.version);
  desk.invalidate();
  await assert.rejects(desk.url(first.id));
});
