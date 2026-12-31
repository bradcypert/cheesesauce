import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { makeMemory } from "../src/workspace/memory";
import { emptyReview } from "../src/review/types";
import { journal } from "../src/workspace/journal";
import {
  combine,
  localItems,
  taskItem,
  reviewKey,
  currentDestination,
  withComment,
  type Incoming,
} from "../src/workspace/model";
import { Discovery, type Source } from "../src/workspace/discovery";
import { GitHub } from "../src/issues/github";
import { RateLimited, Rejected } from "../src/issues/tracker";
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
test("activity distinguishes questions, in-progress checks and completed results", () => {
  assert.equal(
    taskItem({ ...task, awaitingInput: true }).action,
    "Continue planning",
  );
  const testing = taskItem({
    ...task,
    phase: "testing",
    started: 17,
    checks: [
      { command: "lint", status: "failed", output: "error" },
      { command: "test", status: "running", output: "" },
    ],
  });
  assert.equal(testing.group, "Running");
  assert.equal(testing.started, 17);
  assert.equal(testing.reason, "Testing · 2 of 2");
  assert.equal(testing.latest, "test");
});
test("rank current evidence, avoid duplicate assignment rows and never join by title", () => {
  const review: Task = {
    ...task,
    phase: "review",
    revision: { patch: "", stats: "", tree: "abc", captured: 1 },
    checks: [{ command: "test", output: "", status: "failed" }],
  };
  assert.equal(taskItem(review).destination?.target, "report");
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
test("throttling preserves verified pages and earlier evidence, access loss clears both", async () => {
  let mode = "first";
  const source: Source = {
    info: new GitHub().info,
    identity: async () => user,
    project: async () => project,
    incoming: async (feed, _, cursor) => {
      if (feed !== "assignments") return { items: [] };
      if (mode === "first") return { items: [row] };
      if (!cursor) return { items: [{ ...row, id: "fresh" }], next: "2" };
      if (mode === "limit") throw new RateLimited();
      throw new Rejected();
    },
  };
  const discovery = new Discovery([source], () => []);
  await discovery.discover(true);
  mode = "limit";
  const [partial] = await discovery.discover(true);
  assert.deepEqual(
    partial.rows.map((r) => r.id),
    ["fresh", row.id],
  );
  assert.match(partial.warning!, /rate limit/i);
  mode = "denied";
  assert.deepEqual((await discovery.discover(true))[0].rows, []);
});

test("partial GitHub refresh never resurrects closed or withdrawn requests", async () => {
  let refresh = false;
  const url = (n: number) => "https://github.com/orbit/core/pull/" + n;
  const github = new GitHub(async (path) => {
    if (path === "user") return { id: 42, login: user.name };
    if (path.startsWith("search/")) {
      if (path.includes("assignee")) return { items: [], total_count: 0 };
      return {
        items: [1, 2, 3].map((n) => ({
          id: n,
          number: n,
          title: "Review",
          state: "open",
          pull_request: {},
          updated_at: "2026-01-01",
          html_url: url(n),
          repository_url: "https://api.github.com/repos/orbit/core",
        })),
        total_count: 3,
      };
    }
    const n = Number(path.split("/").at(-1));
    if (refresh && n === 3) throw Error("offline");
    return {
      state: refresh && n === 1 ? "closed" : "open",
      html_url: url(n),
      user: { id: 73 },
      head: { sha: "head" },
      requested_teams: [],
      requested_reviewers: refresh ? [] : [{ id: 42 }],
      base: { repo: { id: 7, full_name: project.name, private: true } },
    };
  });
  const discovery = new Discovery([github], () => []);
  assert.equal((await discovery.discover(true))[1].rows.length, 3);
  refresh = true;
  const reviews = (await discovery.discover(true))[1];
  assert.equal(reviews.partial, true);
  assert.deepEqual(
    reviews.rows.map((r) => r.url),
    [url(3)],
  );
});

test("draft verification reaches project 21 with bounded concurrency and no false warning", async () => {
  const drafts = Array.from(
    { length: 21 },
    (_, i) =>
      ({
        id: String(i),
        fields: { title: "Draft" },
        status: "draft",
        scope: {
          ...scope,
          project: { ...project, name: "orbit/" + i, id: String(i) },
        },
      }) as Draft,
  );
  let active = 0,
    peak = 0;
  const source: Source = {
    info: new GitHub().info,
    identity: async () => user,
    incoming: async () => ({ items: [] }),
    project: async (name) => {
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      return drafts.find((d) => d.scope.project.name === name)!.scope.project;
    },
  };
  const discovery = new Discovery([source], () => drafts);
  const result = (await discovery.discover(true)).at(-1)!;
  assert.equal(result.rows.length, 21);
  assert.equal(result.partial, false);
  assert.ok(peak <= 4);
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
    assert.ok(query?.includes("archived:false"));
    const teamQuery = query?.includes("-user-review-requested:@me");
    assert.ok(query?.includes("user-review-requested:@me"));
    if (teamQuery) assert.ok(team);
    if (team !== teamQuery) return { items: [], total_count: 0 };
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
  assert.equal((await desk.discover(true)).flatMap((s) => s.rows).length, 0);
  const [second] = (await desk.discover(true, true)).flatMap((s) => s.rows);
  assert.equal(second.team, true);
  assert.notEqual(second.version, first.version);
  desk.invalidate();
  await assert.rejects(desk.url(first.id));
});

test("a stale archived assignment on a later page does not erase active work", async () => {
  const issue = (repo: string, id: number) => ({
    id,
    number: id,
    state: "open",
    title: "Example",
    assignees: [{ id: 42 }],
    updated_at: "2026-01-01",
    html_url: "https://github.com/orbit/" + repo + "/issues/" + id,
    repository_url: "https://api.github.com/repos/orbit/" + repo,
  });
  const searches: string[] = [];
  let denied = false;
  const github = new GitHub(async (path) => {
    if (path === "graphql")
      return {
        data: {
          viewer: {
            login: user.name,
            databaseId: 42,
            pullRequests: { nodes: [], pageInfo: { hasNextPage: false } },
          },
        },
      };
    if (path === "user") return { id: 42, login: user.name };
    if (path.startsWith("repos/")) {
      if (denied && path === "repos/orbit/other")
        throw new Rejected("Unavailable");
      return {
        id: path,
        full_name: path.slice(6),
        has_issues: !path.endsWith("disabled"),
        archived: path.endsWith("archive"),
        private: true,
      };
    }
    const params = new URLSearchParams(path.split("?")[1]),
      q = params.get("q")!;
    searches.push(q);
    if (!q.includes("assignee:")) return { items: [], total_count: 0 };
    return {
      items:
        params.get("page") === "1"
          ? [issue("core", 1)]
          : [issue("archive", 2), issue("other", 3), issue("disabled", 4)],
      total_count: 28,
    };
  });
  const desk = new Discovery([github], () => []);
  const [first] = await desk.discover(true);
  assert.equal(first.warning, undefined);
  assert.deepEqual(
    first.rows.map((r) => r.display),
    ["#1", "#3"],
  );
  assert.ok(searches.every((q) => q.includes("archived:false")));
  denied = true;
  const [next] = await desk.discover(true);
  assert.deepEqual(
    next.rows.map((r) => r.display),
    ["#1"],
  );
  assert.ok(next.warning);
});

test("a successful scan capped at three pages is fresh and cacheable", async () => {
  let requests = 0;
  const source: Source = {
    info: new GitHub().info,
    identity: async () => user,
    project: async () => project,
    incoming: async (feed) => {
      if (feed === "assignments") return { items: [] };
      requests++;
      return {
        items: [{ ...row, id: "r" + requests }],
        next: String(requests + 1),
      };
    },
  };
  const discovery = new Discovery([source], () => []);
  const [, result] = await discovery.discover(true);
  assert.equal(result.rows.length, 3);
  assert.equal(result.warning, undefined);
  assert.ok(result.checked);
  assert.ok(result.limited);
  await discovery.discover(false);
  assert.equal(requests, 3);
});

test("archived reviews stay directly addressable without suppressing new incoming activity", () => {
  const saved: Task = {
    ...task,
    phase: "review",
    archived: 123,
    changed: true,
  };
  assert.deepEqual(localItems([saved], []), []);
  assert.equal(taskItem(saved).group, "Recent");
  assert.equal(taskItem(saved).view?.id, saved.id);
  assert.equal(taskItem(saved).reason, "Archived");
  const [incoming] = combine([], [saved], [row], {});
  assert.equal(incoming.group, "Incoming");
  assert.equal(incoming.source?.id, row.id);
});

function failedReview(): Task {
  return {
    ...task,
    phase: "review",
    review: emptyReview(),
    revision: { patch: "changed", stats: "1 file", tree: "abc", captured: 12 },
    plan: { body: "Fix", files: ["session.js"], checks: ["node check.js"] },
    approved: task.version,
    checks: [
      { command: "node check.js", status: "failed", output: "failed output" },
    ],
    run: { step: "check", attempts: [] } as unknown as Task["run"],
  };
}

test("task decisions target recovery and reject stale attempts without entering the saved view", () => {
  const t = failedReview(),
    book = makeMemory({}, () => {});
  const row = taskItem(t);
  assert.equal(row.action, "Investigate failure");
  assert.deepEqual(row.view, { kind: "task", id: t.id });
  assert.equal(currentDestination(t, book, row.destination!), "recovery");
  t.review!.serial++;
  assert.equal(currentDestination(t, book, row.destination!), undefined);
  t.review!.serial--;
  t.branch = "another";
  t.attemptName = "From starting commit";
  assert.equal(currentDestination(t, book, row.destination!), undefined);
  t.snapshotError = "missing";
  assert.equal(taskItem(t).destination?.target, "report");
  t.archived = 12;
  assert.equal(taskItem(t).destination, undefined);
});

test("a current comment wins over the failure panel and stays private to its revision", () => {
  const t = failedReview(),
    book = makeMemory({}, () => {});
  const row = taskItem(t);
  book.put("unfinished:" + t.id, { key: reviewKey(t), text: "private draft" });
  const choice = withComment(row, book);
  assert.equal(choice.action, "Finish comment");
  assert.equal(currentDestination(t, book, choice.destination!), "comment");
  assert.doesNotMatch(JSON.stringify(choice), /private draft/);
  assert.equal(currentDestination(t, book, row.destination!), undefined);
  t.revision!.tree = "abc2";
  assert.equal(currentDestination(t, book, choice.destination!), undefined);
  const next = withComment(taskItem(t), book);
  assert.equal(next.action, "Investigate failure");
  assert.match(next.reason, /Earlier comment draft/);
});

test("delivery destinations follow the accepted tree and never replay an earlier preview", () => {
  const t = failedReview(),
    book = makeMemory({}, () => {});
  t.checks[0].status = "passed";
  t.review!.accepted = t.revision!.tree;
  const commit = taskItem(t).destination!;
  assert.equal(commit.target, "commit");
  t.delivery = {
    commits: [{ tree: t.revision!.tree, sha: "123", message: "Test" }],
  };
  assert.equal(currentDestination(t, book, commit), undefined);
  const push = taskItem(t).destination!;
  assert.equal(push.target, "push");
  t.delivery.pushed = "123";
  assert.equal(currentDestination(t, book, push), undefined);
  assert.equal(taskItem(t).destination?.target, "draft");
  t.review!.accepted = undefined;
  assert.equal(taskItem(t).destination?.target, "diff");
});
