import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  rmSync,
} from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import { Deliveries } from "../src/delivery/service";
import { pushCommit } from "../src/delivery/git";
import type { CodeHost } from "../src/delivery/host";
import type { Pull, Signal } from "../src/delivery/types";
import { Tasks, type TaskStore } from "../src/tasks/service";
import type { Task } from "../src/tasks/types";
import { permitted, snapshot } from "../src/tasks/git";
import { IsolatedChecks } from "../src/tasks/checks";
import { executable } from "../src/codex/runtime";
import type { AgentProvider, Turn } from "../src/provider";
import type { Issue, Scope } from "../src/issues/types";
const plan = {
  body: "Return the expected value. Verify with the local check.",
  files: ["main.js", "tests/value.js"],
  checks: ["node tests/value.js"],
};
const scope = {
  provider: "fake",
  project: { id: "p", name: "team", private: true },
  user: { id: "u", name: "u" },
} satisfies Scope;
function fixture(
  t: import("node:test").TestContext,
  offline = false,
  host?: CodeHost,
) {
  const dir = mkdtempSync(path.join(tmpdir(), "task test ü "));
  t.after(() => rmSync(dir, { force: true, recursive: true, maxRetries: 4 }));
  const root = path.join(dir, "original");
  mkdirSync(root);
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  git(root, "init", "-b", "main");
  writeFileSync(path.join(root, "main.js"), "module.exports = 1;\n");
  git(root, "add", ".");
  git(
    root,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-m",
    "initial",
  );
  writeFileSync(path.join(root, "main.js"), "Keep my edits");
  const db = new Map<string, Task>();
  const storage: TaskStore = {
    save: (r) => db.set(r.id, structuredClone(r)),
    list: () => structuredClone([...db.values()]),
  };
  const responses: unknown[] = [
    { read: ["main.js"] },
    { message: "First plan", plan },
    { message: "Revised", plan: { ...plan, body: "An improved plan." } },
    {
      message: "Implemented",
      edits: [
        { path: "main.js", find: "= 1", replace: "= 42" },
        {
          path: "tests/value.js",
          create:
            "console.log('running'); if(require('../main')!==42)process.exit(1);",
        },
      ],
    },
  ];
  const prompts: string[] = [];
  const agent = {
    info: () => ({
      id: "a",
      active: "test",
      models: [{ id: "test" }],
      capabilities: { readOnly: true },
    }),
    run: async (turn: Turn) => {
      prompts.push(turn.text);
      const next = responses.shift();
      if (typeof next === "function") return next(turn);
      turn.onText(JSON.stringify(next));
    },
  } as unknown as AgentProvider;
  const runner = new IsolatedChecks(
    executable(
      path.resolve(
        "node_modules/@openai/codex-" +
          process.platform +
          "-" +
          process.arch +
          "/vendor",
      ),
    ),
    path.join(dir, "checks"),
  );
  const service = () =>
    new Tasks(
      storage,
      [agent],
      path.join(dir, "trees"),
      runner,
      async () => {
        if (offline) assert.fail("Unexpected tracker request");
        return {
          id: "i1",
          display: "DEV-1",
          title: "Fix the value",
          body: "Issue snapshot",
        } as Issue;
      },
      () => {},
      host ? new Deliveries(host) : undefined,
    );
  const tasks = service();
  async function start() {
    const repo = await tasks.choose(root);
    assert.ok(repo.dirty);
    await tasks.handle({
      type: "start",
      scope,
      key: "KEY",
      base: repo.branches[0],
      ticket: repo.ticket,
      provider: "a",
      model: "test",
      instruction: "",
    });
    return settle();
  }
  async function settle() {
    for (let i = 0; i < 1000 && tasks.busy; i++) await wait(20);
    assert.equal(tasks.busy, false);
    return structuredClone(tasks.list()[0]);
  }
  return {
    root,
    git,
    tasks,
    responses,
    start,
    settle,
    service,
    prompts,
    runner,
    db,
  };
}
test("plan from the pinned commit, revise, approve once and review real changes without touching the original", async (t) => {
  const { root, git, tasks, start, settle, service, prompts } = fixture(t);
  const first = await start();
  assert.match(prompts[1], /module.exports = 1/);
  assert.doesNotMatch(prompts.join(""), /Keep my edits/);
  assert.equal(existsSync(first.folder), false);
  assert.equal(first.version, 1);
  const { id, version } = first;
  await tasks.handle({
    type: "discuss",
    id,
    version,
    plan,
    instruction: "Refine it",
  });
  const draft = await settle();
  assert.equal(draft.version, 2);
  await assert.rejects(
    tasks.handle({ type: "approve", id, version, plan }),
    /latest/,
  );
  await assert.rejects(
    tasks.handle({ type: "approve", id, version: 2, plan }),
    /Save/,
  );
  const approval = {
    type: "approve" as const,
    id,
    version: 2,
    plan: draft.plan,
  };
  await tasks.handle(approval);
  await assert.rejects(tasks.handle(approval));
  const result = await settle();
  assert.equal(result.phase, "review");
  assert.equal(result.error, undefined);
  assert.match(result.revision!.patch, /\+module.exports = 42/);
  assert.match(result.revision!.patch, /new file/);
  assert.equal(git(result.folder, "diff", "--cached"), "");
  assert.equal(git(result.folder, "rev-parse", "HEAD"), result.base.sha);
  assert.equal(
    readFileSync(path.join(root, "main.js"), "utf8"),
    "Keep my edits",
  );
  assert.equal(git(root, "branch", "--show-current"), "main");
  assert.equal(service().list()[0].revision?.tree, result.revision?.tree);
  writeFileSync(path.join(result.folder, "external.txt"), "local edit");
  const restart = service();
  await restart.recover();
  assert.equal(restart.list()[0].changed, true);
  if (process.platform === "linux") {
    assert.equal(result.checks[0].status, "passed", result.checks[0].output);
    assert.match(result.checks[0].output, /running/);
  }
});
test("failed check and mixed staged and unstaged changes remain reviewable", async (t) => {
  const { tasks, git, start, settle, responses } = fixture(t);
  const d = await start();
  responses.shift();
  const failing = {
    ...plan,
    checks: [
      process.platform === "win32"
        ? "exit /b 7"
        : "echo deliberately-failed; exit 7",
    ],
  };
  await tasks.handle({
    type: "save",
    id: d.id,
    version: d.version,
    plan: failing,
  });
  await tasks.handle({
    type: "approve",
    id: d.id,
    version: d.version + 1,
    plan: failing,
  });
  const done = await settle();
  assert.equal(done.phase, "review");
  assert.equal(done.checks[0].status, "failed");
  if (process.platform === "linux") {
    assert.equal(done.checks[0].code, 7, done.checks[0].output);
    assert.match(done.checks[0].output, /deliberately-failed/);
  }
  git(done.folder, "add", "main.js");
  const index = git(done.folder, "diff", "--cached");
  writeFileSync(path.join(done.folder, "main.js"), "newer");
  assert.match((await snapshot(done)).patch, /newer/);
  assert.equal(git(done.folder, "diff", "--cached"), index);
});
test("out of scope edits are rejected before writes", async (t) => {
  for (const file of [
    "../hi",
    "ok/../../no",
    "/root",
    "C:\\bad",
    ".git/config",
    "keys.pem",
    "src/.env.local",
    "./a",
    "a//b",
  ])
    assert.equal(permitted(file), false, file);
  const { start, settle, tasks, responses } = fixture(t);
  const d = await start();
  responses.splice(0, 2, {
    edits: [
      { path: "main.js", find: "1", replace: "2" },
      { path: "oops", create: "no" },
    ],
  });
  await tasks.handle({ type: "approve", id: d.id, version: 1, plan });
  const final = await settle();
  assert.match(final.error!, /outside/);
  assert.equal(final.revision?.patch, "");
  assert.equal(final.checks[0].status, "skipped");
});
test("stop preserves partial work and interruption recovery never replays commands", async (t) => {
  const { tasks, start, responses, settle, service, db } = fixture(t);
  const d = await start();
  responses.splice(
    0,
    2,
    (turn: Turn) =>
      new Promise((_, reject) =>
        turn.signal.addEventListener("abort", () => reject(Error("cancelled"))),
      ),
  );
  await tasks.handle({ type: "approve", id: d.id, version: 1, plan });
  for (let i = 0; i < 300 && responses.length; i++) await wait(10);
  writeFileSync(path.join(d.folder, "partial"), "keep me");
  const interrupted = service();
  assert.equal(interrupted.list()[0].phase, "review");
  assert.match(db.get(d.id)!.error!, /Interrupted/);
  await tasks.handle({ type: "stop", id: d.id });
  const done = await settle();
  assert.match(done.error!, /Stopped/);
  assert.match(done.revision!.patch, /keep me/);
  assert.equal(done.checks[0].status, "skipped");
});

test(
  "the runner withholds host credentials, the original checkout and external writes",
  { skip: process.platform !== "linux" },
  async (t) => {
    const { root, runner } = fixture(t);
    const work = path.join(root, "scratch");
    mkdirSync(work);
    writeFileSync(path.join(work, ".git"), "mock metadata");
    const probe = "CHEESESAUCE_CHECK_PROBE";
    process.env[probe] = "local-only";
    try {
      let output = "";
      const result = await runner.run(
        work,
        'test -z "$CHEESESAUCE_CHECK_PROBE" && test ! -r ../main.js && test ! -w .. && test ! -w .git && echo restricted',
        new AbortController().signal,
        (s) => (output += s),
      );
      assert.equal(result.code, 0, output);
      assert.match(output, /restricted/);
    } finally {
      delete process.env[probe];
    }
  },
);
test("an ambiguous replacement is corrected before the single approved edit", async (t) => {
  const { tasks, start, settle, responses } = fixture(t);
  const d = await start();
  responses.splice(0, 1, {
    edits: [{ path: "main.js", find: "missing text", replace: "typo" }],
  });
  await tasks.handle({ type: "approve", id: d.id, version: 1, plan });
  const result = await settle();
  assert.equal(result.error, undefined);
  assert.match(result.revision!.patch, /42/);
  assert.ok(result.events.some((e) => e.includes("context again")));
});

import { anchor, locate, parsePatch } from "../src/review/diff";
async function implemented(
  t: import("node:test").TestContext,
  host?: CodeHost,
) {
  const f = fixture(t, false, host);
  const d = await f.start();
  f.responses.shift();
  await f.tasks.handle({ type: "approve", id: d.id, version: 1, plan });
  const first = await f.settle();
  assert.equal(first.error, undefined);
  return { ...f, first };
}
const at = (t: Task) => ({
  id: t.id,
  tree: t.revision!.tree,
  serial: t.review!.serial,
});
test("selected feedback uses current files, preserves unsent comments, reruns tests and stops for another review", async (t) => {
  const { first, tasks, responses, prompts, settle, service, git } =
    await implemented(t);
  const cur = () => structuredClone(tasks.list()[0]);
  const point = { file: 0, row: 2 };
  await tasks.handle({
    type: "comment",
    ...at(first),
    point,
    text: "Use 43 instead.",
  });
  await tasks.handle({
    type: "comment",
    ...at(cur()),
    point,
    text: "Private unsent note.",
  });
  const th = cur().review!.threads[0];
  assert.equal(th.anchor.quote, "module.exports = 42;");
  assert.equal(service().list()[0].review!.threads.length, 2);
  responses.push({
    message: "Updated both values",
    edits: [
      { path: "main.js", find: "42", replace: "43" },
      { path: "tests/value.js", find: "42", replace: "43" },
    ],
    replies: [{ id: th.id, text: "Changed to 43." }],
  });
  const send = { type: "revise" as const, ...at(cur()), threads: [th.id] };
  await tasks.handle(send);
  await assert.rejects(tasks.handle(send));
  const second = await settle();
  assert.equal(second.phase, "review");
  assert.equal(second.error, undefined);
  assert.doesNotMatch(prompts.at(-1)!, /Private unsent note/);
  assert.match(prompts.at(-1)!, /Use 43/);
  assert.match(second.revision!.delta!, /-module.exports = 42/);
  assert.match(second.revision!.patch!, /\+module.exports = 43/);
  assert.equal(second.review!.history[0].revision.tree, first.revision!.tree);
  assert.equal(second.review!.threads[0].replies[0].text, "Changed to 43.");
  assert.equal(second.review!.threads[0].resolved, false);
  assert.deepEqual(second.review!.threads[1].sent, []);
  assert.equal(
    second.events.filter((e) => e === "$ node tests/value.js").length,
    2,
  );
  if (process.platform === "linux")
    assert.equal(second.checks[0].status, "passed");
  await tasks.handle({
    type: "resolve",
    ...at(second),
    thread: th.id,
    resolved: true,
  });
  await tasks.handle({
    type: "resolve",
    ...at(cur()),
    thread: th.id,
    resolved: false,
  });
  await tasks.handle({ type: "accept", ...at(cur()) });
  assert.equal(cur().review!.accepted, second.revision!.tree);
  assert.equal(git(second.folder, "rev-parse", "HEAD"), second.base.sha);
  writeFileSync(path.join(second.folder, "main.js"), "user edit");
  await assert.rejects(
    tasks.handle({ type: "revise", ...at(cur()), threads: [th.id] }),
    /Files changed/,
  );
  assert.equal(cur().review!.accepted, undefined);
  assert.equal(cur().changed, true);
  assert.equal(
    readFileSync(path.join(second.folder, "main.js"), "utf8"),
    "user edit",
  );
});
test("AI review is advisory, rejects invalid locations, and never applies model edits", async (t) => {
  const { tasks, responses, first, settle } = await implemented(t);
  responses.push({
    summary: "A concern",
    findings: [
      { file: 0, row: 2, text: "Check the edge case" },
      { file: 4444, row: -9, text: "bogus" },
    ],
    edits: [{ path: "main.js", delete: true }],
  });
  await tasks.handle({ type: "analyze", ...at(first) });
  const report = await settle();
  assert.equal(report.review!.threads.length, 1);
  assert.equal(report.review!.threads[0].author, "reviewer");
  assert.equal((await snapshot(report)).tree, first.revision!.tree);
});
test("existing changes are copied into an independent review without disturbing the original index", async (t) => {
  const { tasks, root, git } = fixture(t);
  git(root, "add", "main.js");
  const staged = git(root, "diff", "--cached");
  writeFileSync(path.join(root, "local.txt"), "untracked");
  const repo = await tasks.choose(root);
  const result = await tasks.handle({
    type: "import",
    base: repo.branches[0],
    ticket: repo.ticket,
    provider: "a",
    model: "test",
    checks: [],
  });
  const imported = result.tasks[0];
  assert.notEqual(imported.folder, root);
  assert.match(imported.revision!.patch, /Keep my edits/);
  assert.match(imported.revision!.patch, /untracked/);
  assert.equal(git(root, "diff", "--cached"), staged);
  assert.equal(git(imported.folder, "diff", "--cached"), "");
});
test("range anchors follow unique moves and renames, never guess between repeated lines", () => {
  const files = parsePatch(
    "diff --git a/alpha b/alpha\n@@ -1 +1,2 @@\n-old\n+changed\n+again\n",
  );
  const renamed = parsePatch(
    "diff --git a/alpha b/beta\nrename from alpha\nrename to beta\n@@ -1 +1,3 @@\n-old\n+start\n+changed\n+again\n",
  );
  const a = anchor(files, { file: 0, row: 2, end: 3 }, 1);
  assert.equal(a.quote, "changed\nagain");
  assert.equal(locate(renamed, a, 2)?.row, 3);
  const repeated = parsePatch(
    "diff --git a/alpha b/beta\n@@ -1 +1,6 @@\n-old\n+start\n+changed\n+again\n+start\n+changed\n+again\n",
  );
  assert.equal(locate(repeated, a, 2), undefined);
  assert.equal(anchor(files, { file: 0, row: 1 }, 1).side, "old");
  assert.throws(() => anchor(files, { file: 0, row: 1, end: 3 }, 1));
});

test("failed revision keeps unanswered feedback, the previous checks, and supports a third pass", async (t) => {
  const { first, tasks, responses, settle, service } = await implemented(t);
  await tasks.handle({
    type: "comment",
    ...at(first),
    point: { file: 0, row: 2 },
    text: "Adjust this value.",
  });
  const next = () => tasks.list()[0];
  const id = next().review!.threads[0].id;
  responses.push({ edits: [{ path: "main.js", find: "42", replace: "99" }] });
  await tasks.handle({ type: "revise", ...at(next()), threads: [id] });
  const fail = await settle();
  assert.equal(fail.phase, "review");
  assert.equal(fail.checks[0].status, "failed");
  assert.equal(fail.review!.history[0].checks[0].status, "passed");
  assert.match(fail.review!.threads[0].replies[0].text, /No reply/);
  const old = fail.review!.threads[0].anchor;
  const previous = locate(parsePatch(fail.revision!.delta!), old, 2, true);
  assert.equal(previous?.row, 1);
  const restarted = service();
  assert.equal(restarted.list()[0].review!.history.length, 1);
  await tasks.handle({
    type: "reply",
    ...at(next()),
    thread: id,
    text: "Revert the value to restore compatibility.",
  });
  responses.push({
    edits: [{ path: "main.js", find: "99", replace: "42" }],
    replies: [{ id, text: "Restored the earlier behavior." }],
  });
  await tasks.handle({ type: "revise", ...at(next()), threads: [id] });
  const last = await settle();
  assert.equal(last.checks[0].status, "passed");
  assert.equal(last.review!.history.length, 2);
  assert.equal(last.review!.history[1].checks[0].status, "failed");
  assert.equal(last.review!.threads[0].resolved, false);
  assert.match(last.revision!.delta!, /-module.exports = 99/);
});
test("a file edited during inference blocks the feedback patch and rerun", async (t) => {
  const { tasks, first, responses, settle } = await implemented(t);
  const r = await tasks.handle({
    type: "comment",
    ...at(first),
    point: { file: 0, row: 2 },
    text: "Adjust this value.",
  });
  const task = r.tasks[0];
  responses.push((turn: Turn) => {
    writeFileSync(path.join(task.folder, "other.txt"), "outside edit");
    turn.onText(
      JSON.stringify({
        edits: [{ path: "main.js", find: "42", replace: "99" }],
      }),
    );
  });
  await tasks.handle({
    type: "revise",
    ...at(task),
    threads: [task.review!.threads[0].id],
  });
  const last = await settle();
  assert.equal(last.phase, "review");
  assert.match(last.error!, /worktree changed/);
  assert.equal(last.checks[0].status, "skipped");
  assert.match(last.revision!.patch, /outside edit/);
  assert.match(last.revision!.patch, /42/);
});
test("local tasks need no tracker, survive restart and pause for approval and review", async (t) => {
  const { tasks, root, settle, service, responses, prompts } = fixture(t, true);
  const repo = await tasks.choose(root);
  const start = {
    type: "local" as const,
    ticket: repo.ticket,
    base: repo.branches[0],
    title: "Fix a local bug",
    body: "Return 42",
    instruction: "",
    provider: "a",
    model: "test",
  };
  await assert.rejects(tasks.handle({ ...start, title: "   " }), /task title/);
  await tasks.handle(start);
  const draft = await settle();
  assert.equal(draft.local, true);
  assert.equal(draft.scope.provider, "local");
  assert.equal(draft.phase, "draft");
  assert.equal(existsSync(draft.folder), false);
  assert.equal(service().list()[0].issue.body, start.body);
  assert.match(prompts[0], /Fix a local bug.*Return 42/);
  responses.shift();
  await tasks.handle({
    type: "approve",
    id: draft.id,
    version: draft.version,
    plan: draft.plan,
  });
  const result = await settle();
  assert.equal(result.phase, "review");
  assert.match(result.revision!.patch, /module.exports = 42/);
  assert.equal(
    readFileSync(path.join(root, "main.js"), "utf8"),
    "Keep my edits",
  );
  assert.equal(service().list()[0].phase, "review");
});
test("links are scoped, reversible local metadata and cannot replace the plan or conversation", async (t) => {
  const { tasks, root, settle, service } = fixture(t);
  const repo = await tasks.choose(root);
  await tasks.handle({
    type: "local",
    title: "Local fix",
    body: "Details",
    ticket: repo.ticket,
    base: repo.branches[0],
    instruction: "",
    model: "test",
    provider: "a",
  });
  const draft = await settle();
  const link = {
    type: "linkIssue" as const,
    id: draft.id,
    scope,
    key: "DEV-1",
    issueId: "i1",
  };
  await assert.rejects(
    tasks.handle({ ...link, issueId: "another" }),
    /changed/,
  );
  await tasks.handle(link);
  await tasks.handle(link);
  const { links, ...after } = service().list()[0];
  assert.deepEqual(after, draft);
  assert.equal(links?.length, 1);
  assert.equal(links?.[0].display, "DEV-1");
  await tasks.handle({
    ...link,
    type: "unlinkIssue",
    scope: { ...scope, provider: "other" },
  });
  assert.equal(service().list()[0].links?.length, 1);
  await tasks.handle({ ...link, type: "unlinkIssue" });
  assert.deepEqual(service().list()[0].links, []);
});

async function deliveryFixture(t: import("node:test").TestContext) {
  const remote = mkdtempSync(path.join(tmpdir(), "test bare ü "));
  t.after(() =>
    rmSync(remote, { force: true, recursive: true, maxRetries: 4 }),
  );
  const state: {
    pushes: number;
    drafts: number;
    head?: string;
    pull?: Pull;
    visibility: string;
    lost?: boolean;
    lostPush?: boolean;
    missingTag?: boolean;
  } = { pushes: 0, drafts: 0, visibility: "public" };
  const items: Signal[] = [
    { id: "ci", title: "Node tests", kind: "check", text: "Expected 43" },
    {
      id: "inline",
      title: "@sam",
      kind: "comment",
      text: "Update the return value",
      path: "main.js",
      line: 1,
    },
    {
      id: "other",
      title: "@alex",
      kind: "review",
      text: "Leave this unselected",
    },
  ];
  const host: CodeHost = {
    async inspect(target) {
      return {
        baseHead: target.start,
        destination: {
          host: "test",
          account: "test",
          repositoryId: "id",
          repository: target.repository,
          base: target.base,
          visibility: state.visibility,
        },
        remoteHead: state.head,
        existing: state.pull,
      };
    },
    async push(target, folder) {
      state.pushes++;
      await pushCommit(folder, target.head, target.branch, remote, "");
      state.head = target.head;
      if (state.lostPush) throw Error("Disconnected");
    },
    async draft() {
      state.drafts++;
      state.pull = { number: 8, url: "https://github.com/example/test/pull/8" };
      if (state.lost) throw Error("Disconnected");
      return state.pull;
    },
    async lifecycle() {
      return {
        stage: "merged",
        head: state.head!,
        mergeSha: state.head,
        checked: Date.now(),
        incomplete: state.missingTag,
        release: state.missingTag
          ? undefined
          : { tag: "v1.0", publishedAt: "2026-01-01", prerelease: false },
      };
    },
    async openRelease() {},
    async feedback(target) {
      return {
        passed: 2,
        running: 1,
        head: target.head,
        items: structuredClone(items),
        fetched: Date.now(),
      };
    },
    async open() {
      assert.fail("Unexpected open");
    },
  };
  const f = await implemented(t, host);
  const { tasks, git, root } = f;
  git(root, "config", "user.name", "Test");
  git(root, "config", "user.email", "test@example.invalid");
  git(root, "remote", "add", "origin", "git@github.com:example/test.git");
  git(remote, "init", "--bare");
  const cur = () => structuredClone(tasks.list()[0]);
  const accept = () => tasks.handle({ type: "accept", ...at(cur()) });
  const prepare = async () =>
    (await tasks.handle({ type: "prepareDelivery", ...at(cur()) })).preview!;
  const approve = (token: string, selection: string[] = []) =>
    tasks.handle({
      type: "confirmDelivery",
      ...at(cur()),
      token,
      title: "Fix the value",
      body: "Check the result",
      selection,
    });
  return { ...f, cur, accept, prepare, approve, remote, state, items };
}
test("commit, push and draft each require a separate approval, selected CI and PR feedback returns for re-review", async (t) => {
  const {
    first,
    git,
    root,
    cur,
    accept,
    prepare,
    approve,
    remote,
    state,
    items,
    settle,
    responses,
    prompts,
    service,
  } = await deliveryFixture(t);
  await assert.rejects(prepare(), /Accept/);
  await accept();
  const preview = await prepare();
  assert.equal(preview.step, "commit");
  assert.match(preview.patch!, /module.exports = 42/);
  assert.equal(git(first.folder, "rev-parse", "HEAD"), first.base.sha);
  await approve(preview.token);
  const head = git(first.folder, "rev-parse", "HEAD");
  assert.equal(
    git(first.folder, "rev-parse", "HEAD^{tree}"),
    first.revision!.tree,
  );
  assert.equal(git(first.folder, "status", "--porcelain"), "");
  assert.equal(git(root, "rev-parse", "HEAD"), first.base.sha);
  assert.equal(
    readFileSync(path.join(root, "main.js"), "utf8"),
    "Keep my edits",
  );
  await assert.rejects(approve(preview.token), /expired/);
  const push = await prepare();
  assert.equal(push.step, "push");
  assert.equal(state.pushes, 0);
  await approve(push.token);
  assert.equal(git(remote, "rev-parse", "refs/heads/" + first.branch), head);
  assert.equal(
    git(remote, "for-each-ref", "--format=%(refname)"),
    "refs/heads/" + first.branch,
  );
  const draft = await prepare();
  assert.equal(draft.step, "draft");
  assert.equal(state.drafts, 0);
  await approve(draft.token);
  assert.equal(state.drafts, 1);
  const inbox = await prepare();
  assert.equal(inbox.step, "feedback");
  items[0].text = "Changed diagnostics";
  await assert.rejects(approve(inbox.token, ["ci"]), /feedback changed/);
  responses.push({
    message: "Updated value",
    edits: [
      { path: "main.js", find: "42", replace: "43" },
      { path: "tests/value.js", find: "42", replace: "43" },
    ],
    replies: [
      { id: "ci", text: "Updated the test." },
      { id: "inline", text: "Updated code." },
    ],
  });
  await approve((await prepare()).token, ["ci", "inline"]);
  const revised = await settle();
  assert.equal(revised.error, undefined);
  assert.equal(revised.phase, "review");
  assert.equal(revised.review?.accepted, undefined);
  assert.match(prompts.at(-1)!, /Changed diagnostics/);
  assert.match(prompts.at(-1)!, /Update the return value/);
  assert.doesNotMatch(prompts.at(-1)!, /Leave this unselected/);
  assert.equal(revised.delivery!.replies!.length, 2);
  assert.equal(revised.checks[0].status, "passed");
  assert.equal(git(first.folder, "rev-parse", "HEAD"), head);
  assert.equal(state.pushes, 1);
  await assert.rejects(prepare(), /Accept/);
  await accept();
  const second = await prepare();
  assert.match(second.patch!, /-module.exports = 42/);
  await approve(second.token);
  await approve((await prepare()).token);
  assert.equal((await prepare()).step, "feedback");
  assert.equal(state.drafts, 1);
  assert.equal(state.pushes, 2);
  assert.equal(service().list()[0].delivery!.commits.length, 2);
  assert.equal(cur().delivery?.pull?.number, 8);
});
test("delivery refuses changed files, restricted paths, stale accounts and remote divergence", async (t) => {
  const { accept, prepare, approve, state, first, tasks, cur } =
    await deliveryFixture(t);
  await accept();
  const preview = await prepare();
  writeFileSync(path.join(first.folder, ".env.test"), "synthetic");
  await assert.rejects(approve(preview.token), /Files changed/);
  await tasks.handle({ type: "refresh", id: first.id });
  await accept();
  await assert.rejects(prepare(), /restricted/);
  assert.equal(cur().delivery?.commits.length, 0);
  rmSync(path.join(first.folder, ".env.test"));
  await tasks.handle({ type: "refresh", id: first.id });
  await accept();
  await approve((await prepare()).token);
  const push = await prepare();
  state.visibility = "private";
  await assert.rejects(approve(push.token), /Remote state changed/);
  state.head = "unexpected";
  await assert.rejects(prepare(), /remote task branch/);
  assert.equal(state.pushes, 0);
});
test("lost push and draft responses reconcile across restart without duplicate writes", async (t) => {
  const { accept, prepare, approve, state, service } = await deliveryFixture(t);
  await accept();
  await approve((await prepare()).token);
  state.lostPush = true;
  await assert.rejects(approve((await prepare()).token), /Disconnected/);
  const draft = await prepare();
  assert.equal(draft.step, "draft");
  state.lost = true;
  await assert.rejects(approve(draft.token), /unconfirmed/);
  const restarted = service();
  const refresh = () =>
    restarted.handle({ type: "prepareDelivery", ...at(restarted.list()[0]) });
  const existing = state.pull;
  state.pull = undefined;
  await assert.rejects(refresh(), /unconfirmed/);
  state.pull = existing;
  assert.equal((await refresh()).preview?.step, "feedback");
  assert.equal(state.drafts, 1);
  assert.equal(state.pushes, 1);
});

test("a regression stays linked across restarts and uses a new local plan without changing the original", async (t) => {
  const { tasks, start, service, root, git, responses, settle } = fixture(t);
  const parent = await start();
  const repo = (await tasks.handle({ type: "followUpBase", id: parent.id }))
    .repository!;
  const action = {
    type: "local",
    parentId: parent.id,
    title: "Regression",
    body: "Original behavior returned",
    instruction: "",
    model: "test",
    provider: "a",
    ticket: repo.ticket,
    base: repo.branches[0],
  } as const;
  await assert.rejects(
    tasks.handle({ ...action, parentId: "unknown" }),
    /original task/,
  );
  responses.unshift({ message: "Follow up", plan });
  const { id } = await tasks.handle(action);
  await settle();
  const restored = service().list();
  assert.equal(restored.length, 2);
  const child = restored.find((t) => t.id === id)!;
  assert.equal(child.parentId, parent.id);
  assert.equal(child.local, true);
  assert.equal(child.phase, "draft");
  assert.equal(child.approved, undefined);
  assert.deepEqual(
    restored.find((t) => t.id === parent.id),
    parent,
  );
  assert.equal(git(root, "branch", "--show-current"), "main");
  assert.equal(
    readFileSync(path.join(root, "main.js"), "utf8"),
    "Keep my edits",
  );
  assert.doesNotMatch(
    JSON.stringify(tasks.remoteStatus()),
    /Original behavior returned|module.exports|main.js|test.js/,
  );
});

test("a verified release survives restart and a later partial lookup preserves its date without claiming current verification", async (t) => {
  const { accept, prepare, approve, cur, tasks, service, state } =
    await deliveryFixture(t);
  await accept();
  for (const step of ["commit", "push", "draft"]) {
    const preview = await prepare();
    assert.equal(preview.step, step);
    await approve(preview.token);
  }
  await tasks.handle({ type: "trackPull", ...at(cur()) });
  const saved = service().list()[0].delivery!.lifecycle!;
  assert.equal(saved.release?.tag, "v1.0");
  assert.equal(tasks.remoteStatus()[0].status, "Released v1.0");
  await assert.rejects(prepare(), /finished/);
  state.missingTag = true;
  await tasks.handle({ type: "trackPull", ...at(cur()) });
  const partial = service().list()[0].delivery!.lifecycle!;
  assert.equal(partial.release, undefined);
  assert.deepEqual(partial.lastVerified, {
    tag: "v1.0",
    checked: saved.checked,
  });
  assert.equal(state.pushes, 1);
  assert.equal(state.drafts, 1);
});
