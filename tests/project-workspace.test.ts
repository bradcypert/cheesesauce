import { test } from "node:test";
import assert from "node:assert/strict";
import {
  projectIndex,
  issueTasks,
  taskPull,
  savedLocation,
} from "../src/workspace/projects";
import {
  combine,
  taskItem,
  type Incoming,
  type Item,
} from "../src/workspace/model";
import { makeMemory } from "../src/workspace/memory";
import { emptyReview } from "../src/review/types";
import type { Project } from "../src/projects/model";
import type { Task } from "../src/tasks/types";
import type { Feature } from "../src/features/model";

const owner = { provider: "codex", account: "mine" };
const link = {
  provider: "github",
  user: "1",
  project: "451",
  name: "northstar/orbit",
};
const scope = {
  provider: link.provider,
  user: { id: "1", name: "Ada" },
  project: { id: "451", name: link.name, private: true },
};
const a: Project = {
  id: "a",
  root: "/a",
  identity: "original",
  name: "Orbit",
  links: [link],
  branch: "main",
  origin: "origin",
  targets: [],
  version: 1,
  trials: [],
  updated: 1,
};
const b: Project = { ...a, id: "b", root: "/b", identity: "clone", links: [] };
const t = {
  ...owner,
  id: "task",
  checkoutIdentity: a.identity,
  root: a.root,
  scope,
  issue: { id: "87", title: "Restore sessions", display: "#87" },
  version: 1,
  phase: "draft",
  updated: 1,
  checks: [],
} as unknown as Task;
const r: Incoming = {
  id: "incoming",
  provider: "GitHub",
  account: "1",
  project: link.name,
  scope,
  kind: "assignment",
  issue: { id: "87", key: "87" },
  title: "Restore sessions",
  display: "#87",
  version: "x",
  updated: 2,
};
const make = (tasks = [t], features: Feature[] = []) =>
  projectIndex(owner, [a, b], { chat: "b" }, tasks, features);

test("identical names do not join different checkouts, reused paths, sessions or accounts", () => {
  const idx = make([
    t,
    { ...t, id: "foreign", account: "other" },
    { ...t, id: "moved", checkoutIdentity: "different" },
  ]);
  assert.deepEqual(
    idx.rows("Tasks", a, [], []).map((i) => i.id),
    ["task:task"],
  );
  assert.deepEqual(idx.rows("Tasks", b, [], []), []);
  assert.equal(idx.includes(a, { kind: "session", id: "chat" }), false);
  assert.equal(idx.includes(b, { kind: "session", id: "chat" }), true);
  const f = {
    id: "f",
    ...owner,
    bindings: [a, b].map((p) => ({
      identity: p.identity,
      root: p.root,
      setup: { id: p.id },
    })),
  } as Feature;
  for (const p of [a, b])
    assert.equal(
      make([], [f]).rows("Features", p, [], [{ feature: "f" } as Item]).length,
      1,
    );
});

test("linked issues stay discoverable after assignment folding and support many tasks", () => {
  const idx = make();
  const items = combine([taskItem(t)], [t], [r], {});
  assert.equal(idx.rows("Overview", a, items, items).length, 1);
  assert.equal(idx.rows("Issues", a, items, items)[0].source?.id, r.id);
  assert.deepEqual(idx.rows("Issues", b, items, items), []);
  const other = { ...scope, user: { id: "2", name: "Ada" } };
  const wrong = combine([], [], [{ ...r, account: "2", scope: other }], {});
  assert.deepEqual(
    idx
      .rows("Issues", a, wrong, wrong)
      .map((i) => [i.source?.kind, i.source?.account]),
    [["origin", "1"]],
  );
  assert.deepEqual(make([]).rows("Issues", a, wrong, wrong), []);
  const local = {
    ...t,
    id: "local",
    local: true,
    links: [{ ...t.issue, scope }],
  };
  assert.equal(issueTasks([t, local], scope, "87").length, 2);
  assert.deepEqual(issueTasks([t, local], other, "87"), []);
});

test("the current delivery step is visible before discovery and a matching hosted PR replaces the fallback", () => {
  const task = {
    ...t,
    phase: "review",
    review: { ...emptyReview(), accepted: "tree" },
    revision: { tree: "tree" },
  } as Task;
  assert.equal(taskItem(task).action, "Review commit");
  task.delivery = { commits: [{ sha: "sha", tree: "tree", message: "Fix" }] };
  assert.equal(taskItem(task).action, "Review push");
  task.delivery.pushed = "sha";
  assert.equal(taskItem(task).action, "Draft PR");
  task.delivery.destination = {
    repositoryId: "451",
    repository: link.name,
    host: "github.com",
    account: "ada (1)",
    visibility: "private",
    base: "main",
  };
  const url = "https://github.com/northstar/orbit/pull/46";
  task.delivery.pull = { url, number: 46 };
  const idx = make([task]);
  assert.equal(idx.rows("Pull requests", a, [], [])[0].pull?.number, 46);
  const review = { ...r, display: "PR #46", url, kind: "review" as const };
  const items = combine([], [], [review], {});
  assert.equal(idx.rows("Pull requests", a, items, []).length, 1);
  assert.deepEqual(idx.rows("Pull requests", b, items, []), []);
  assert.equal(taskPull(task)?.account, "1");
});

test("project restoration falls back on missing work and never crosses project membership", () => {
  const book = makeMemory({}, () => {});
  const load = (p: Project) => savedLocation(book, p, make(), ["chat"]);
  book.put("place:a", { kind: "task", id: "task" });
  book.put("place:b", { kind: "session", id: "chat" });
  assert.equal(load(a).kind, "task");
  assert.equal(load(b).kind, "session");
  for (const invalid of [
    { kind: "session", id: "chat" },
    { kind: "task", id: "removed" },
    { kind: "workspace", section: "old" },
    {
      kind: "workspace",
      section: "Pull requests",
      pull: {
        host: "github",
        repositoryId: "451",
        account: "other",
        number: 5,
      },
    },
    { kind: "issues", link: { ...link, user: "someone else" } },
  ]) {
    book.put("place:a", invalid);
    assert.equal(load(a).section, "Overview");
  }
});

test("manual task links stay visible without assignments and merge with verified tracker rows", () => {
  const first = { ...t.issue, scope, key: undefined };
  const second = {
    scope: {
      ...scope,
      provider: "linear",
      project: { ...scope.project, id: "team", name: "Studio" },
    },
    id: "87",
    key: "APP-27",
    display: "APP-27",
    title: "Restore the editor",
  };
  const local = { ...t, local: true, id: "local", links: [first, second] };
  const copy = { ...local, id: "copy" };
  const idx = make([local, copy]);
  assert.deepEqual(
    idx.rows("Issues", a, [], []).map((i) => i.source?.issue?.key),
    ["87", "APP-27"],
  );
  const items = combine(
    [taskItem(local), taskItem(copy)],
    [local, copy],
    [r],
    {},
  );
  assert.deepEqual(
    idx.rows("Issues", a, items, []).map((i) => i.source?.kind),
    ["assignment", "origin"],
  );
  assert.deepEqual(idx.rows("Issues", b, items, []), []);
});
