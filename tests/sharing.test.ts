import { test } from "node:test";
import assert from "node:assert/strict";
import { Sharing } from "../src/features/sharing";
import {
  initialRows,
  mapped,
  parentKey,
  evidence,
  type Plan,
  type RecordData,
  type ShareRequest,
  type ShareResult,
} from "../src/features/share-model";
import { type Feature, spec } from "../src/features/model";
import type { Task } from "../src/tasks/types";
import type { Scope, Issue, Change } from "../src/issues/types";
import { RateLimited, Rejected, type Tracker } from "../src/issues/tracker";
import { GitHub } from "../src/issues/github";
import type { AgentProvider } from "../src/provider";

const scope: Scope = {
  provider: "fake",
  user: { id: "1", name: "Pat" },
  project: { id: "2", name: "Team", private: true },
};
function issue(key: string): Issue {
  return {
    key,
    id: "id-" + key,
    display: "#" + key,
    body: "Team notes",
    title: "Original",
    state: "open",
    url: "https://example.invalid/" + key,
    version: "1",
    updated: "today",
    comments: 0,
    assignees: [],
    labels: [],
    author: "Sam",
  };
}
function fixture(format: Plan["format"] = "checklist") {
  const f = {
    id: "feature",
    provider: "mock",
    account: "A",
    version: 1,
    mode: "separate",
    title: "Export",
    outcome: "Send a CSV",
    checks: ["secret command"],
    root: "/secret/path",
    steps: ["writer", "desktop", "cli", "private"].map((key) => ({
      key,
      title: key,
      goal: "Build " + key,
      criteria: "Verify " + key,
      needs: [] as { key: string; reason: string }[],
    })),
  } as unknown as Feature;
  const plan: Plan = { scope, format, rows: initialRows(f) };
  plan.rows[4].include = false;
  const flags = {
    access: true,
    limit: false,
    identity: "1",
    lost: 0,
    failed: 0,
    relation: "available" as "available" | "present" | "occupied",
    reads: 0,
    text: "",
  };
  const issues = [issue("87")],
    writes: Change[] = [],
    tasks: Task[] = [];
  let data: RecordData | undefined;
  const tracker: Tracker = {
    info: {
      id: "fake",
      name: "Fake",
      capabilities: ["create", "update"],
      setup: "",
      projectLabel: "Project",
    },
    identity: async () => ({ ...scope.user, id: flags.identity }),
    project: async () => {
      flags.reads++;
      if (flags.limit) throw new RateLimited("Too many reads");
      return { ...scope.project, private: flags.access };
    },
    projects: async () => ({ items: [] }),
    search: async () => ({ items: issues }),
    comments: async () => ({ items: [] }),
    catalog: async () => ({ labels: [], assignees: [] }),
    workflows: async () => [
      { id: "closed", name: "Closed", kind: "completed" },
      { id: "started", name: "In progress", kind: "started" },
    ],
    relationships: ["parent"],
    relation: async () => flags.relation,
    relate: async () => {
      if (flags.failed) throw new Rejected("link failed");
      flags.relation = "present";
    },
    get: async (_, key) => structuredClone(issues.find((i) => i.key === key)!),
    validUrl: (url) => url.startsWith("https://example.invalid/"),
    publish: async (_, c, w) => {
      writes.push(c);
      if (flags.failed === writes.length) throw new Rejected("No permission");
      const i = c.before
        ? issues.find((i) => i.id === c.before!.id)!
        : issue(String(issues.length + 87));
      if (!c.before) issues.push(i);
      Object.assign(i, c.fields);
      i.version = String(Number(i.version) + 1);
      if (w) {
        i.statusName = w.name;
        i.statusType = w.kind;
      }
      if (flags.lost === writes.length) throw Error("Lost response");
      return { ...i, identity: { id: i.id, key: i.key } };
    },
  };
  const agent = {
    info: () => ({ id: "mock", active: "A", capabilities: { readOnly: true } }),
    run: async ({
      text,
      onText,
    }: {
      text: string;
      onText: (s: string) => void;
    }) => {
      flags.text = text;
      onText('[{"title":"A","body":"B"},{"title":"C","body":"D"}]');
    },
  } as unknown as AgentProvider;
  function start() {
    return new Sharing(
      () => f,
      () => tasks,
      {
        read: () => data && structuredClone(data),
        save: (_, d) => (data = JSON.parse(JSON.stringify(d))),
      },
      [tracker],
      [agent],
      async () => {},
    );
  }
  let service = start();
  const call = (r: ShareRequest) => service.handle(f.id, r);
  const preview = () =>
    call({
      type: "preview",
      version: f.version,
      plan: data?.links.length ? data.plan : plan,
    });
  const approve = (r: ShareResult) =>
    call({ type: "approve", token: r.preview!.token });
  const read = () => call({ type: "read" });
  const batch = (s: ShareResult["suggestions"], native = false) =>
    call({
      type: "batch",
      choices: s.map(({ id }) => ({ id, native })),
      version: f.version,
    });
  function deliver(index: number) {
    const s = f.steps[index],
      tree = s.key + "-tree",
      sha = s.key + "-sha";
    const t = {
      id: s.key,
      feature: {
        id: f.id,
        generation: 1,
        key: s.key,
        spec: spec(s, f),
        inputs: [],
      },
      phase: "review",
      checks: [],
      revision: { patch: "patch", tree },
      review: { accepted: tree },
      delivery: {
        lifecycle: { head: sha, stage: "merged" },
        commits: [{ tree, sha }],
        pull: {
          number: index + 1,
          url: "https://example.invalid/pulls/" + index,
        },
      },
    } as unknown as Task;
    tasks.push(t);
    return t;
  }
  return {
    plan,
    call,
    flags,
    preview,
    approve,
    read,
    batch,
    issues,
    writes,
    tasks,
    deliver,
    f,
    restart: () => (service = start()),
  };
}

test("preview, agent copy and drafts omit private tasks, logs, commands and paths; approvals are one use", async () => {
  const x = fixture();
  const copy = await x.call({ type: "draft", keys: [parentKey, "writer"] });
  assert.equal(copy.copy![1].title, "C");
  assert.doesNotMatch(x.flags.text, /private|secret command|desktop|cli"/);
  await x.call({ type: "save", plan: x.plan, version: 1 });
  x.restart();
  assert.equal((await x.read()).data?.plan.format, "checklist");
  const p = await x.preview();
  assert.equal(x.writes.length, 0);
  assert.doesNotMatch(JSON.stringify(p.preview), /private|secret/);
  await x.approve(p);
  await assert.rejects(x.approve(p), /fresh preview/);
  assert.equal(x.writes.length, 1);
  assert.doesNotMatch(JSON.stringify(x.writes), /private|secret/);
});
test("read-only sync follows reordered rows. Two approved ticks preserve team prose and unselected rows in a single update", async () => {
  const x = fixture(),
    i = x.issues[0];
  x.plan.rows[0].target = i;
  await x.approve(await x.preview());
  const [header, rows] = i.body.split("## Tasks\n");
  i.body =
    header +
    "## Tasks\n" +
    rows.split("\n").reverse().join("\n") +
    "\n- [ ] Team row\nA note";
  i.assignees = ["Jo"];
  i.labels = ["urgent"];
  x.restart();
  x.deliver(0);
  x.deliver(1);
  x.deliver(2);
  const read = await x.read();
  assert.deepEqual(read.data!.links[0].issue.assignees, ["Jo"]);
  assert.equal(x.writes.length, 1);
  const ticks = read.suggestions.filter((s) => s.kind === "check");
  assert.equal(ticks.length, 3);
  assert.ok(!read.suggestions.some((s) => s.kind === "close"));
  const p = await x.batch(ticks.slice(0, 2));
  assert.equal(p.preview!.actions.length, 1);
  const expected = i.body
    .replace("[ ] writer", "[x] writer")
    .replace("[ ] desktop", "[x] desktop");
  const done = await x.approve(p);
  assert.equal(x.writes.length, 2);
  assert.equal(i.body, expected);
  assert.equal(done.suggestions.filter((s) => s.kind === "check").length, 1);
  assert.equal(mapped(i.body, x.plan.rows[3])?.checked, false);
});
test("ambiguous rows cannot be ticked and a renamed row requires an explicit match", async () => {
  const x = fixture();
  await x.approve(await x.preview());
  x.deliver(0);
  const i = x.issues[1],
    original = i.body.split("\n").find((l) => l.includes("writer"))!;
  i.body += "\n" + original;
  const repair = (await x.read()).suggestions.find((s) => s.kind === "repair")!;
  await assert.rejects(
    x.call({
      type: "batch",
      choices: [{ id: repair.id, body: original }],
      version: 1,
    }),
    /unique/,
  );
  i.body = i.body.replace("\n" + original, "").replace("writer", "renamed");
  const s = (await x.read()).suggestions.find((s) => s.kind === "repair")!;
  await x.approve(
    await x.call({
      type: "batch",
      choices: [{ id: s.id, body: original.replace("writer", "renamed") }],
      version: 1,
    }),
  );
  assert.equal(mapped(i.body, x.plan.rows[1])?.checked, false);
});
test("remote edits, account and visibility changes invalidate approval and withhold private content", async () => {
  const x = fixture();
  x.plan.rows[0].target = x.issues[0];
  const p = await x.preview();
  x.issues[0].body += " more";
  assert.match((await x.approve(p)).data!.failure!, /fresh preview/);
  assert.equal(x.writes.length, 0);
  const fresh = await x.preview();
  x.flags.identity = "2";
  assert.equal((await x.read()).data, undefined);
  assert.equal((await x.approve(fresh)).data, undefined);
  x.flags.identity = "1";
  x.flags.access = false;
  assert.equal((await x.read()).data, undefined);
  x.flags.access = true;
  assert.equal((await x.read()).data!.plan.rows[0].target!.key, "87");
  assert.equal(x.writes.length, 0);
});
test("linked publication resumes after a lost response, reuses an existing issue and separates parent and blocker links", async () => {
  const x = fixture("linked");
  x.f.steps[1].needs = [{ key: "writer", reason: "secret reason" }];
  x.plan.rows[2].target = x.issues[0];
  x.flags.lost = 2;
  const r = await x.approve(await x.preview());
  assert.equal(r.data!.pending!.key, "writer");
  x.restart();
  await x.read();
  assert.equal(x.writes.length, 2);
  await assert.rejects(x.preview());
  await x.call({ type: "recover", target: x.issues[2] });
  const left = await x.preview();
  assert.equal(left.preview!.actions.length, 2);
  const result = await x.approve(left);
  assert.equal(x.writes.length, 3);
  assert.equal(result.suggestions.filter((s) => s.kind === "parent").length, 3);
  assert.equal(
    result.suggestions.filter((s) => s.kind === "blocked").length,
    1,
  );
  const text = result.suggestions.filter((s) => s.key === "desktop");
  const updates = await x.batch(text);
  assert.equal(updates.preview!.actions.length, 1);
  await x.approve(updates);
  assert.match(x.issues[0].body, /Team notes\n\nPart of .*\n\nBlocked by/);
  assert.doesNotMatch(JSON.stringify(x.writes), /secret|private/);
  x.restart();
  assert.equal((await x.read()).data!.links.length, 4);
});
test("native parent changes respect existing parents and never replay successful creates", async () => {
  const x = fixture("linked");
  const r = await x.approve(await x.preview());
  const s = r.suggestions.slice(0, 1);
  x.flags.relation = "occupied";
  await assert.rejects(x.batch(s, true), /different parent/);
  x.flags.relation = "available";
  x.flags.failed = 1;
  const failed = await x.approve(await x.batch(s, true));
  assert.match(failed.data!.failure!, /link failed/);
  x.restart();
  x.flags.failed = 0;
  await x.approve(await x.batch(s, true));
  assert.equal(x.flags.relation, "present");
  assert.equal(x.writes.length, 4);
});
test("local acceptance, incorrect PR revisions, a changed plan and stale delivery evidence cannot complete issues", async () => {
  const x = fixture("linked");
  await x.approve(await x.preview());
  const t = x.deliver(0),
    l = t.delivery!.lifecycle!;
  l.stage = "draft";
  const open = await x.read();
  assert.ok(!open.suggestions.some((s) => s.kind === "close"));
  await x.approve(
    await x.batch(open.suggestions.filter((s) => s.kind === "reference")),
  );
  t.delivery!.commits.push({
    tree: t.revision!.tree,
    sha: "new",
    message: "push",
  });
  l.head = "new";
  assert.ok(!(await x.read()).suggestions.some((s) => s.kind === "reference"));
  l.stage = "merged";
  const close = (await x.read()).suggestions.filter((s) => s.kind === "close");
  assert.deepEqual(
    close.map((s) => s.key),
    ["writer"],
  );
  const p = await x.batch(close);
  l.head = "unexpected";
  assert.match((await x.approve(p)).data!.failure!, /fresh preview/);
  assert.equal(x.issues[2].state, "open");
  assert.ok(!(await x.read()).suggestions.some((s) => s.kind === "close"));
  l.head = "new";
  const next = await x.batch(close);
  x.f.version++;
  await assert.rejects(x.approve(next));
});
test("combined delivery binds every source tree, including unshared tasks", async () => {
  const x = fixture();
  x.f.mode = "one";
  const sources = x.f.steps.map((s, i) => ({
    id: x.deliver(i).id,
    tree: s.key + "-tree",
  }));
  const combined = structuredClone(x.tasks[0]);
  combined.id = "combined";
  combined.feature = undefined;
  combined.combined = { feature: x.f.id, sources } as Task["combined"];
  x.tasks.push(combined);
  assert.ok(evidence(x.f, x.tasks).every((e) => e.merged));
  sources[3].tree = "other";
  assert.ok(evidence(x.f, x.tasks).every((e) => !e.merged));
});
test("coalesced background reads back off on rate limits and never retry writes", async () => {
  const x = fixture();
  await x.approve(await x.preview());
  x.flags.limit = true;
  const start = x.flags.reads;
  await Promise.all([x.read(), x.read()]);
  await x.read();
  assert.equal(x.flags.reads - start, 1);
  assert.equal(x.writes.length, 1);
});
test("GitHub relationship adapter distinguishes dependencies from hierarchy and never replaces a parent", async () => {
  const calls: unknown[] = [];
  const gh = new GitHub(async (path, method, body) => {
    calls.push({ path, method, body });
    return {};
  });
  const p = { ...scope.project, name: "org/repo" },
    a = { ...issue("11"), id: "99" },
    b = { ...issue("12"), id: "100" };
  await gh.relate(p, a, "parent", b);
  await gh.relate(p, a, "blocked", b);
  assert.deepEqual(calls, [
    {
      path: "repos/org/repo/issues/12/sub_issues",
      method: "POST",
      body: { sub_issue_id: 99, replace_parent: false },
    },
    {
      path: "repos/org/repo/issues/11/dependencies/blocked_by",
      method: "POST",
      body: { issue_id: 100 },
    },
  ]);
});
test("an unrelated relationship edit preserves competing descriptions, and dismissal persists until the content changes", async () => {
  const x = fixture("linked");
  await x.approve(await x.preview());
  const issue = x.issues[2],
    s = x.f.steps[0];
  s.criteria = "Also handle tabs";
  x.f.version++;
  issue.body = "Teammate edits";
  let r = await x.read();
  const parent = r.suggestions.find(
    (a) => a.kind === "parent" && a.key === s.key,
  )!;
  r = await x.approve(await x.batch([parent]));
  assert.match(issue.body, /Teammate edits\n\nPart of/);
  const copy = r.suggestions.find((a) => a.kind === "copy")!;
  assert.equal(copy.reason, "Both descriptions changed");
  await x.call({ type: "dismiss", id: copy.id });
  x.restart();
  issue.assignees = ["New owner"];
  assert.ok(!(await x.read()).suggestions.some((a) => a.kind === "copy"));
  issue.body = issue.body.replace("edits", "changes");
  r = await x.read();
  const update = r.suggestions.find((a) => a.kind === "copy")!;
  await x.approve(
    await x.call({
      type: "batch",
      version: x.f.version,
      choices: [{ id: update.id, body: "Agreed criteria" }],
    }),
  );
  assert.match(issue.body, /Agreed criteria\n\nPart of/);
  assert.deepEqual(issue.assignees, ["New owner"]);
  assert.ok(!(await x.read()).suggestions.some((a) => a.kind === "copy"));
});
test("external cancellations, automatic closures and reopening are observed without starting or unblocking work", async () => {
  const x = fixture("linked");
  await x.approve(await x.preview());
  const i = x.issues[2];
  i.state = "closed";
  i.statusType = "canceled";
  i.statusName = "Canceled";
  const canceled = await x.read();
  assert.ok(
    canceled.suggestions.some(
      (s) => s.kind === "notice" && s.reason.includes("Canceled"),
    ),
  );
  assert.equal(x.tasks.length, 0);
  i.state = "open";
  i.statusType = "unstarted";
  i.statusName = "Todo";
  const reopened = await x.read();
  assert.ok(
    reopened.suggestions.some((s) => s.reason.includes("Canceled → Todo")),
  );
  const task = x.deliver(0);
  task.delivery!.lifecycle!.stage = "open";
  task.checks = [{ status: "failed" } as Task["checks"][number]];
  assert.ok(!(await x.read()).suggestions.some((s) => s.kind === "close"));
  task.delivery!.lifecycle!.stage = "merged";
  i.state = "closed";
  i.statusType = "completed";
  i.statusName = "Done";
  assert.ok(!(await x.read()).suggestions.some((s) => s.kind === "close"));
  assert.equal(x.writes.length, 4);
});
test("a lost checklist update is reconciled against the original issue and never replayed", async () => {
  const x = fixture();
  x.plan.rows[0].target = x.issues[0];
  x.flags.lost = 1;
  const lost = await x.approve(await x.preview());
  assert.ok(lost.data!.pending);
  x.restart();
  const r = await x.call({ type: "recover" });
  assert.equal(r.data?.links[0].issue.id, x.issues[0].id);
  assert.equal(r.data!.pending, undefined);
  assert.equal(x.writes.length, 1);
});
test("an excluded task or removed step never receives issue updates", async () => {
  const x = fixture("linked");
  await x.approve(await x.preview());
  x.f.steps.splice(0, 1);
  x.f.version++;
  x.issues[2].state = "closed";
  const r = await x.read();
  assert.ok(r.data!.links.some((l) => l.key === "writer"));
  assert.ok(
    !r.suggestions.some((s) => s.key === "writer" || s.key === "private"),
  );
  assert.equal(x.writes.length, 4);
});

test("all text links can be approved together when a prerequisite also receives a link", async () => {
  const x = fixture("linked");
  x.f.steps[1].needs = [{ key: "writer", reason: "format" }];
  x.f.steps[2].needs = [{ key: "writer", reason: "format" }];
  const published = await x.approve(await x.preview());
  const p = await x.batch(published.suggestions);
  assert.equal(p.preview!.actions.length, 3);
  const result = await x.approve(p);
  assert.equal(result.data?.failure, undefined);
  assert.equal(result.suggestions.length, 0);
  assert.equal(x.writes.length, 7);
});

test("matching an unmarked row preserves quoted examples, line endings and the original checkbox", async () => {
  const x = fixture();
  await x.approve(await x.preview());
  const i = x.issues[1],
    line = "- [ ] Render [x] as text";
  i.body =
    "Example: " +
    line +
    "\r\n" +
    i.body.replace(/- \[ \] writer.*/, line).replaceAll("\n", "\r\n");
  const repair = (await x.read()).suggestions.find((s) => s.kind === "repair")!;
  await x.approve(
    await x.call({
      type: "batch",
      version: 1,
      choices: [{ id: repair.id, body: line }],
    }),
  );
  assert.ok(i.body.startsWith("Example: " + line + "\r\n"));
  assert.equal(mapped(i.body, x.plan.rows[1])?.checked, false);
});
