import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { Tasks, type TaskStore } from "../src/tasks/service";
import { git } from "../src/tasks/git";
import type { Task, TaskAction } from "../src/tasks/types";
import type { AgentProvider, Turn } from "../src/provider";
import { taskItem } from "../src/workspace/model";
import { CodingQueue } from "../src/tasks/queue";

async function until(ok: () => boolean) {
  for (let n = 0; n < 1000; n++) {
    if (ok()) return;
    await wait(20);
  }
  assert.fail("Timed out waiting for a task transition.");
}
async function fixture(t: TestContext) {
  const dir = await mkdtemp(path.join(tmpdir(), "parallel ü "));
  const root = path.join(dir, "project");
  await git(dir, ["init", "-b", "main", root]);
  await writeFile(path.join(root, "file"), "protected");
  await git(root, ["add", "file"]);
  const advance = () =>
    git(root, [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "--allow-empty",
      "-m",
      "base",
    ]);
  await advance();
  const db = new Map<string, Task>();
  let setting = 2,
    active = "test";
  const storage: TaskStore = {
    limit: () => setting,
    setLimit: (n) => {
      setting = n;
    },
    list: () => structuredClone([...db.values()]),
    save: (t) => {
      db.set(t.id, structuredClone(t));
    },
  };
  const started: string[] = [];
  const release = new Map<string, () => void>();
  const agent = {
    info: () => ({
      id: "agent",
      active,
      models: [{ id: "model" }],
      capabilities: { readOnly: true },
    }),
    run: async (turn: Turn) => {
      const input = JSON.parse(turn.text.split("\n").at(-1)!);
      const name = input.issue.title;
      if (turn.text.includes("Plan the requested work")) {
        turn.onText(
          JSON.stringify({
            plan: {
              body: "Implement " + name,
              files: [input.issue.body],
              checks: ["test " + name],
            },
          }),
        );
        return;
      }
      started.push(name);
      await new Promise<void>((resolve, reject) => {
        release.set(name, resolve);
        turn.signal.addEventListener(
          "abort",
          () => reject(Error("Cancelled")),
          { once: true },
        );
      });
      turn.onText(
        JSON.stringify({
          edits: [{ path: input.plan.files[0], create: name }],
        }),
      );
    },
  } as unknown as AgentProvider;
  const make = () =>
    new Tasks(
      storage,
      [agent],
      path.join(dir, "worktrees"),
      {
        async run(_cwd, cmd, _signal, out) {
          out(cmd);
          return { status: "passed", code: 0 };
        },
      },
      async () => assert.fail(),
      () => {},
    );
  const tasks = make();
  t.after(async () => {
    tasks.close();
    await until(() => !tasks.busy);
    await rm(dir, { recursive: true, force: true, maxRetries: 4 });
  });
  const repo = await tasks.choose(root);
  const task = (id: string) => tasks.list().find((t) => t.id === id)!;
  const plan = async (name: string, file = name + ".ts") => {
    const { id } = await tasks.handle({
      type: "local",
      ticket: repo.ticket,
      base: repo.branches[0],
      provider: "agent",
      model: "model",
      instruction: "plan",
      title: name,
      body: file,
    });
    await until(() => task(id!).phase === "draft");
    assert.equal(task(id!).error, undefined);
    return id!;
  };
  const approve = (id: string) =>
    tasks.handle({
      type: "approve",
      id,
      version: task(id).version,
      plan: task(id).plan,
      queueIfBusy: true,
    });
  const manage = (
    id: string,
    operation: Extract<TaskAction, { type: "queue" }>["operation"],
  ) =>
    tasks.handle({
      type: "queue",
      entry: task(id).queue!.id,
      conflict: task(id).queue!.conflict,
      id,
      operation,
    });
  return {
    tasks,
    storage,
    task,
    plan,
    approve,
    manage,
    started,
    release,
    make,
    advance,
    root,
    account: (id: string) => {
      active = id;
    },
  };
}

test("two independent coding runs finish out of order, promote the first eligible plan, and isolate cancellation", async (t) => {
  const { tasks, plan, approve, manage, started, release, task, root } =
    await fixture(t);
  const a = await plan("alpha"),
    b = await plan("bravo");
  await Promise.all([approve(a), approve(b)]);
  await until(() => started.length === 2);
  const c = await plan("charlie"),
    d = await plan("delta");
  await approve(c);
  await approve(d);
  assert.equal(taskItem(task(c)).group, "Queued");
  assert.equal(taskItem(task(b)).group, "Running");
  await assert.rejects(approve(c), /Dequeue/);
  await manage(d, "first");
  assert.ok(task(d).queue!.order < task(c).queue!.order);
  const stale = task(c).queue!.id;
  await manage(c, "hold");
  await assert.rejects(
    tasks.handle({ type: "queue", id: c, entry: stale, operation: "remove" }),
    /changed/,
  );
  assert.equal(taskItem(task(c)).group, "Needs you");
  release.get("bravo")!();
  await until(() => started.includes("delta"));
  assert.equal(task(b).phase, "review");
  assert.equal(task(b).checks[0].output, "test bravo");
  assert.equal(taskItem(task(b)).action, "Review diff");
  assert.equal(task(a).phase, "implementing");
  assert.notEqual(task(a).folder, task(d).folder);
  await assert.rejects(
    tasks.handle({ type: "stop", id: a, operation: task(b).operation! }),
    /changed/,
  );
  await tasks.handle({ type: "stop", id: a, operation: task(a).operation! });
  await until(() => task(a).phase === "review");
  assert.match(task(a).error!, /Stopped/);
  assert.equal(task(d).phase, "implementing");
  await manage(c, "resume");
  await until(() => started.includes("charlie"));
  release.get("delta")!();
  release.get("charlie")!();
  await until(() => !tasks.busy);
  assert.equal(task(d).checks[0].output, "test delta");
  assert.equal(task(c).checks[0].output, "test charlie");
  assert.equal(await readFile(path.join(root, "file"), "utf8"), "protected");
  assert.equal(await git(root, ["status", "--porcelain"]), "");
});

test("overlap holds only the affected plan and requires a current explicit override", async (t) => {
  const { tasks, plan, approve, manage, started, release, task } =
    await fixture(t);
  const a = await plan("one", "shared.ts"),
    b = await plan("two", "shared.ts");
  await approve(a);
  await approve(b);
  assert.equal(task(b).queue?.hold, "conflict");
  assert.match(task(b).queue!.reason!, /shared.ts/);
  await assert.rejects(
    tasks.handle({
      type: "queue",
      id: b,
      entry: task(b).queue!.id,
      operation: "separate",
      conflict: "old",
    }),
    /overlapping/,
  );
  const c = await plan("three");
  await approve(c);
  await until(() => started.length === 2);
  assert.equal(started.includes("two"), false);
  release.get("three")!();
  await until(() => task(c).phase === "review");
  await manage(b, "separate");
  await until(() => started.includes("two"));
  for (const done of release.values()) done();
  await until(() => !tasks.busy);
  assert.equal(
    await readFile(path.join(task(a).folder, "shared.ts"), "utf8"),
    "one",
  );
  assert.equal(
    await readFile(path.join(task(b).folder, "shared.ts"), "utf8"),
    "two",
  );
});

test("limit, manual holds and restart survive persistence, and a moved branch blocks dispatch", async (t) => {
  const {
    tasks,
    plan,
    approve,
    manage,
    started,
    release,
    task,
    make,
    advance,
    account,
  } = await fixture(t);
  await assert.rejects(tasks.handle({ type: "limit", limit: 3 }));
  await tasks.handle({ type: "limit", limit: 1 });
  const a = await plan("alpha"),
    b = await plan("bravo"),
    c = await plan("charlie");
  await approve(a);
  await approve(b);
  await approve(c);
  await until(() => started.length === 1);
  await manage(c, "hold");
  const restored = make();
  assert.equal(restored.limit, 1);
  assert.equal(restored.list().find((r) => r.id === b)?.queue?.hold, "restart");
  assert.equal(restored.list().find((r) => r.id === c)?.queue?.hold, "manual");
  account("different");
  assert.deepEqual(restored.list(), []);
  account("test");
  await advance();
  release.get("alpha")!();
  await until(() => !tasks.busy);
  assert.deepEqual(started, ["alpha"]);
  assert.equal(task(b).queue?.hold, "stale");
  await assert.rejects(manage(b, "resume"), /review/);
  await manage(b, "remove");
  assert.equal(task(b).phase, "draft");
  assert.equal(task(b).plan.body, "Implement bravo");
  await manage(c, "remove");
});

test("a held dispatch can be withdrawn during verification and an invalid PR leaves capacity for unrelated work", async (t) => {
  const { plan, task, storage } = await fixture(t);
  const a = task(await plan("alpha")),
    b = task(await plan("bravo")),
    c = task(await plan("charlie")),
    d = task(await plan("delta"));
  const list = [a, b, c, d];
  const started: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let verifying = false;
  const queue = new CodingQueue(
    storage,
    () => list,
    () => {},
    async (t) => {
      if (t === b) {
        verifying = true;
        await gate;
      }
      if (t === c) throw Error("Published PR head changed");
    },
    (t) => {
      started.push(t.id);
      t.phase = "implementing";
      t.queue = undefined;
    },
  );
  queue.setLimit(1);
  a.phase = "implementing";
  for (const t of [b, c, d]) await queue.approve(t, { repairs: 0 }, true);
  a.phase = "review";
  queue.dispatch();
  await until(() => verifying);
  queue.act(b, {
    id: b.id,
    type: "queue",
    entry: b.queue!.id,
    operation: "remove",
  });
  release();
  await until(() => !queue.busy);
  assert.deepEqual(started, [d.id]);
  assert.equal(b.phase, "draft");
  assert.equal(c.queue?.hold, "stale");
  assert.match(c.queue!.reason!, /PR head/);
});

test("raising capacity skips a modified approval, lowering it leaves running work intact", async (t) => {
  const { tasks, plan, task, approve, started, release } = await fixture(t);
  const a = await plan("alpha"),
    b = await plan("bravo"),
    c = await plan("charlie");
  await tasks.handle({ type: "limit", limit: 1 });
  await approve(a);
  await until(() => started.length === 1);
  await assert.rejects(
    tasks.handle({
      type: "approve",
      id: b,
      version: task(b).version,
      plan: task(b).plan,
      queueIfBusy: false,
    }),
    /busy/,
  );
  assert.equal(task(b).phase, "draft");
  await approve(b);
  await approve(c);
  task(b).plan.checks.push("unapproved command");
  await tasks.handle({ type: "limit", limit: 2 });
  await until(() => started.includes("charlie"));
  assert.equal(task(b).queue?.hold, "stale");
  await tasks.handle({ type: "limit", limit: 1 });
  assert.equal(task(a).phase, "implementing");
  assert.equal(task(c).phase, "implementing");
  for (const done of release.values()) done();
  await until(() => !tasks.busy);
  assert.deepEqual(started, ["alpha", "charlie"]);
});

test("queued combined checks revalidate source worktrees and never start an agent edit", async (t) => {
  const { tasks, plan, task, approve, started, release, manage } =
    await fixture(t);
  const a = await plan("first"),
    b = await plan("second");
  await Promise.all([approve(a), approve(b)]);
  await until(() => started.length === 2);
  for (const done of release.values()) done();
  await until(() => !tasks.busy);
  const selection = {
    picks: [a, b].map((id) => ({ id, tree: task(id).revision!.tree })),
    resolutions: [],
  };
  async function combine() {
    const { group } = await tasks.handle({
      type: "previewGroup",
      ...selection,
    });
    const { id } = await tasks.handle({
      type: "createGroup",
      ...selection,
      title: "Test both",
      stamp: group!.stamp,
      checks: ["check both"],
      offline: false,
    });
    return id!;
  }
  await tasks.handle({ type: "limit", limit: 1 });
  const c = await plan("third");
  await approve(c);
  await until(() => started.includes("third"));
  const waiting = await combine();
  assert.equal(task(waiting).phase, "queued");
  await writeFile(path.join(task(a).folder, "first.ts"), "modified externally");
  release.get("third")!();
  await until(() => !tasks.busy);
  assert.equal(task(waiting).queue?.hold, "stale");
  assert.equal(task(waiting).run, undefined);
  await manage(waiting, "remove");
  assert.equal(task(waiting).phase, "review");
  await writeFile(path.join(task(a).folder, "first.ts"), "first");
  const combined = await combine();
  await until(() => !tasks.busy);
  assert.equal(task(combined).checks[0].output, "check both");
  assert.equal(task(combined).run?.attempts[0].kind, "checks");
  assert.equal(started.length, 3);
});
