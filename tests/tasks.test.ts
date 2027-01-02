import { deliveryReceipt } from "../src/delivery/types";
import { Companion } from "../src/phone/companion";
import { DatabaseSync } from "node:sqlite";
import { ProjectMemory } from "../src/memory/service";
import { Projects } from "../src/projects/service";
import type { Project } from "../src/projects/model";
import { originStamp } from "../src/projects/runtime";
import {
  candidates,
  integrationInputs,
  verified,
  overview,
  type Integration,
} from "../src/features/repositories";
import { evidence } from "../src/features/share-model";
import { VerifiedStore } from "../src/dependencies/store";
import { Dependencies } from "../src/dependencies/service";
import {
  validateBreakdown,
  progress,
  type Feature,
  type Breakdown,
} from "../src/features/model";
import { input } from "../src/combine/types";
import { waitingFor } from "../src/features/approval";
import { repositoryIdentity } from "../src/explore/repository";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  symlinkSync,
  renameSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  utimesSync,
  readFileSync,
  existsSync,
  rmSync,
} from "node:fs";
import path from "node:path";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import { Deliveries } from "../src/delivery/service";
import { pushCommit } from "../src/delivery/git";
import type { CodeHost } from "../src/delivery/host";
import type { Pull, Signal } from "../src/delivery/types";
import { createHash, randomUUID } from "node:crypto";
import {
  NpmToolchain,
  lockedPackages,
  contentPath,
} from "../src/tasks/toolchains";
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
  tools?: NpmToolchain,
  taskProviders: AgentProvider[] = [],
  saved?: Project[],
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
  let now = Date.parse("2026-03-02T08:59:55Z");
  const routines = new Map<string, import("../src/schedules/model").Routine>();
  const storage: TaskStore = {
    routines: () => structuredClone([...routines.values()]),
    saveRoutine: (id, r, task) => {
      if (r) routines.set(id, structuredClone(r));
      else routines.delete(id);
      if (task) storage.save(task);
    },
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
  let active: string | undefined = "test";
  const agent = {
    info: () => ({
      id: "a",
      active,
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
  const memoryDb = saved ? new DatabaseSync(":memory:") : undefined;
  t.after(() => memoryDb?.close());
  const memories =
    memoryDb &&
    new ProjectMemory(
      memoryDb,
      { list: () => saved!, write: () => assert.fail() },
      (o) => o.account === active,
      () => {},
    );
  const service = (notify: () => void = () => {}) =>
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
      notify,
      host ? new Deliveries(host) : undefined,
      tools,
      saved
        ? new Projects(
            {
              list: () => saved,
              write: () => assert.fail("no project writes"),
            },
            (o) => o.account === active,
            runner,
            dir,
          )
        : undefined,
      taskProviders,
      memories,
      () => now,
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
    for (let i = 0; i < 3000 && tasks.busy; i++) await wait(20);
    assert.equal(tasks.busy, false);
    return structuredClone(tasks.list()[0]);
  }
  return {
    root,
    clock: (ms = 0) => (now += ms),
    memories,
    git,
    tasks,
    responses,
    start,
    settle,
    service,
    prompts,
    runner,
    agent,
    db,
    storage,
    setAccount: (id?: string) => {
      active = id;
    },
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
  assert.equal(result.phase, "review", result.run?.reason ?? result.error);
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
  {
    assert.equal(result.checks[0].status, "passed", result.checks[0].output);
    assert.match(result.checks[0].output, /running/);
  }
});
test("signed-out startup leaves login available and reconciles worktrees on reconnect", async (t) => {
  const { start, tasks, responses, settle, service, setAccount } = fixture(t);
  const draft = await start();
  responses.shift();
  await tasks.handle({
    type: "approve",
    id: draft.id,
    version: draft.version,
    plan,
  });
  const done = await settle();
  writeFileSync(path.join(done.folder, "external.txt"), "local edit");
  setAccount();
  const reopened = service();
  const startup = reopened.recover();
  const blockedLogin = reopened.busy;
  await startup;
  assert.equal(blockedLogin, false);
  assert.deepEqual(reopened.list(), []);
  setAccount("test");
  assert.equal(reopened.list()[0].changed, false);
  await reopened.recover();
  assert.equal(reopened.list()[0].changed, true);
});
test("the first review notification has a complete snapshot and accepts actions immediately", async (t) => {
  const { start, responses, service } = fixture(t);
  const draft = await start();
  responses.shift();
  const notifications: boolean[] = [];
  const tasks = service(() => {
    if (tasks.list()[0].phase === "review") notifications.push(tasks.busy);
  });
  await tasks.handle({
    type: "approve",
    id: draft.id,
    version: draft.version,
    plan,
  });
  for (let i = 0; i < 1000 && tasks.busy; i++) await wait(20);
  assert.deepEqual(notifications, [false]);
  const task = tasks.list()[0];
  assert.match(task.revision!.patch, /module.exports = 42/);
  await tasks.handle({ type: "accept", ...at(task) });
  assert.equal(tasks.list()[0].review!.accepted, task.revision!.tree);
});
test("failed check and mixed staged and unstaged changes remain reviewable", async (t) => {
  const { tasks, git, start, settle, responses } = fixture(t);
  const d = await start();
  responses.shift();
  const failing = {
    ...plan,
    checks: [
      process.platform === "win32"
        ? "echo deliberately-failed & exit /b 7"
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
  {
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
  await assert.rejects(
    tasks.handle({ type: "stop", id: d.id, operation: d.operation! }),
    /changed/,
  );
  await tasks.handle({
    type: "stop",
    id: d.id,
    operation: tasks.list()[0].operation!,
  });
  const done = await settle();
  assert.match(done.error!, /Stopped/);
  assert.match(done.revision!.patch, /keep me/);
  assert.equal(done.checks[0].status, "skipped");
});

test("the runner withholds host credentials, the original checkout and external writes", async (t) => {
  const { root, runner } = fixture(t);
  const work = path.join(root, "scratch");
  mkdirSync(work);
  writeFileSync(path.join(work, ".git"), "mock metadata");
  const probe = "CHEESESAUCE_CHECK_PROBE";
  process.env[probe] = "local-only";
  try {
    let output = "";
    writeFileSync(
      path.join(work, "probe.cjs"),
      `const fs=require('node:fs');
       if(process.env.CHEESESAUCE_CHECK_PROBE)process.exit(2);
       for(const [name,mode] of [['../main.js','r'],['../outside','wx'],['.git','r+']]){
         try {
           fs.closeSync(fs.openSync(name, mode));
         } catch (e) {
           if (['EPERM','EACCES','ENOENT','EROFS'].includes(e.code)) continue;
           if (process.platform === 'win32' && name === '.git' && e.code === 'EBUSY') continue;
           throw e;
         }
         throw Error("Unexpected access to " + name + " (" + mode + ")");
       }
       fs.writeFileSync("inside","ok");console.log("restricted")`,
    );
    const result = await runner.run(
      work,
      "node probe.cjs",
      new AbortController().signal,
      (s) => (output += s),
    );
    assert.equal(result.code, 0, output);
    assert.match(output, /restricted/);
    assert.equal(
      readFileSync(path.join(work, ".git"), "utf8"),
      "mock metadata",
    );
    assert.equal(existsSync(path.join(root, "outside")), false);
    // The desktop must regain write access when the job ends.
    writeFileSync(path.join(work, ".git"), "updated");
  } finally {
    delete process.env[probe];
  }
});
test("checks cannot reach a listening host service", async (t) => {
  const { root, runner } = fixture(t);
  const work = path.join(root, "check");
  mkdirSync(work);
  const server = createServer((socket) => socket.end());
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => {
    server.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  writeFileSync(
    path.join(work, "network.cjs"),
    `
    const socket = require('node:net').connect(${address.port}, '127.0.0.1');
    socket.on('connect', () => process.exit(2));
    socket.on('error', () => console.log('blocked'));
    socket.setTimeout(3000, () => { socket.destroy(); console.log('blocked'); });
  `,
  );
  let output = "";
  const result = await runner.run(
    work,
    "node network.cjs",
    new AbortController().signal,
    (s) => (output += s),
  );
  assert.equal(result.code, 0, output);
  assert.match(output, /blocked/);
});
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
test("initial save failures leave planning, implementation, reruns and AI review idle and retryable", async (t) => {
  const { tasks, responses, prompts, start, settle, storage } = fixture(t);
  function failOnce() {
    const save = storage.save;
    storage.save = () => {
      storage.save = save;
      throw Error("Disk full");
    };
  }
  failOnce();
  await assert.rejects(start(), /Disk full/);
  assert.equal(tasks.busy, false);
  assert.deepEqual(tasks.list(), []);
  assert.equal(prompts.length, 0);
  const draft = await start();
  responses.shift();
  const approve = { type: "approve" as const, id: draft.id, version: 1, plan };
  failOnce();
  await assert.rejects(tasks.handle(approve), /Disk full/);
  assert.equal(tasks.busy, false);
  assert.deepEqual(tasks.list()[0], draft);
  assert.equal(tasks.remoteStatus()[0].active, false);
  await tasks.handle(approve);
  const ready = await settle();
  const count = prompts.length;
  for (const action of [
    {
      type: "rerun" as const,
      id: ready.id,
      tree: ready.revision!.tree,
      reviewSerial: ready.review!.serial,
    },
    { type: "analyze" as const, ...at(ready) },
  ]) {
    failOnce();
    await assert.rejects(tasks.handle(action), /Disk full/);
    assert.equal(tasks.busy, false);
    assert.deepEqual(tasks.list()[0], ready);
    assert.equal(prompts.length, count);
  }
  responses.push({ summary: "Reviewed", findings: [] });
  await tasks.handle({ type: "analyze", ...at(ready) });
  assert.equal((await settle()).review!.reviewing, false);
  assert.equal(prompts.length, count + 1);
});
test("external edits invalidate phone and AI checks until a verified rerun, even a failing one", async (t) => {
  const { tasks, responses, prompts, first, settle } = await implemented(t);
  assert.equal(tasks.remoteStatus()[0].passed, 1);
  writeFileSync(path.join(first.folder, "main.js"), "module.exports = 41;\n");
  await tasks.recover();
  const changed = tasks.list()[0];
  assert.equal(changed.review!.history.at(-1)!.checks[0].status, "passed");
  assert.equal(tasks.remoteStatus()[0].total, 0);
  assert.match(tasks.remoteStatus()[0].status, /outdated/i);
  responses.push({ summary: "Needs testing", findings: [] });
  await tasks.handle({ type: "analyze", ...at(changed) });
  const reviewed = await settle();
  const input = JSON.parse(prompts.at(-1)!.split("\n").at(-1)!);
  assert.deepEqual(input.checks, []);
  assert.equal(input.checksOutdated, true);
  await tasks.handle({
    type: "rerun",
    id: first.id,
    tree: reviewed.revision!.tree,
    reviewSerial: reviewed.review!.serial,
  });
  const result = await settle();
  assert.equal(result.changed, false);
  assert.equal(tasks.remoteStatus()[0].failed, 1);
  responses.push({ edits: [{ path: "main.js", find: "41", replace: "42" }] });
  await tasks.handle({
    type: "fix",
    id: result.id,
    tree: result.revision!.tree,
    reviewSerial: result.review!.serial,
  });
  assert.equal((await settle()).checks[0].status, "passed");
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
  const ref = at(cur());
  const committed = await approve(preview.token);
  assert.match(
    deliveryReceipt(ref, preview, committed.tasks)!,
    /Committed locally/,
  );
  assert.equal(
    deliveryReceipt(
      { ...ref, serial: ref.serial + 1 },
      preview,
      committed.tasks,
    ),
    undefined,
  );
  assert.equal(deliveryReceipt(ref, preview, []), undefined);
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
  const pushed = await approve(push.token);
  assert.match(deliveryReceipt(ref, push, pushed.tasks)!, /Branch pushed/);
  assert.equal(deliveryReceipt(ref, preview, pushed.tasks), undefined);
  assert.equal(
    deliveryReceipt(ref, { ...push, head: "moved" }, pushed.tasks),
    undefined,
  );
  assert.equal(git(remote, "rev-parse", "refs/heads/" + first.branch), head);
  assert.equal(
    git(remote, "for-each-ref", "--format=%(refname)"),
    "refs/heads/" + first.branch,
  );
  const draft = await prepare();
  assert.equal(draft.step, "draft");
  assert.equal(state.drafts, 0);
  const opened = await approve(draft.token);
  assert.equal(deliveryReceipt(ref, draft, opened.tasks), undefined);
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
  const update = await prepare();
  const updated = await approve(update.token);
  assert.equal(deliveryReceipt(at(cur()), update, updated.tasks), undefined);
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

function lockedFixture(t: import("node:test").TestContext, cached: boolean) {
  const cache = mkdtempSync(path.join(tmpdir(), "test npm cache "));
  t.after(() => rmSync(cache, { recursive: true, force: true, maxRetries: 4 }));
  const pkg = {
    name: "test-value",
    version: "1.0.0",
    scripts: { postinstall: 'node -e "process.exit(11)"' },
  };
  mkdirSync(path.join(cache, "package"));
  writeFileSync(
    path.join(cache, "package", "package.json"),
    JSON.stringify(pkg),
  );
  writeFileSync(path.join(cache, "package", "index.js"), "module.exports=42;");
  const tar = execFileSync("tar", ["-czf", "-", "package"], { cwd: cache });
  const hash = createHash("sha512").update(tar).digest();
  const file = path.join(cache, contentPath(hash.toString("hex")));
  if (cached) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, tar);
  }
  const requests: string[] = [];
  const tools = new NpmToolchain(
    new Dependencies(
      new VerifiedStore(
        cache,
        async (url) => {
          requests.push(url);
          return tar;
        },
        path.join(cache, "verified"),
      ),
    ),
  );
  const f = fixture(t, false, undefined, tools);
  const obj = {
    name: "app",
    version: "1.0.0",
    dependencies: { "test-value": "1.0.0" },
    scripts: { postinstall: 'node -e "process.exit(13)"' },
  };
  const lock = {
    name: "app",
    version: "1.0.0",
    lockfileVersion: 3,
    packages: {
      "": obj,
      "node_modules/test-value": {
        version: pkg.version,
        resolved:
          "https://registry.npmjs.org/test-value/-/test-value-1.0.0.tgz",
        integrity: "sha512-" + hash.toString("base64"),
      },
    },
  };
  for (const [name, body] of [
    ["package.json", JSON.stringify(obj)],
    ["package-lock.json", JSON.stringify(lock)],
  ]) {
    writeFileSync(path.join(f.root, name), body);
    f.git(f.root, "add", name);
  }
  f.git(
    f.root,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-m",
    "locked",
  );
  f.responses.splice(2, 2, {
    edits: [
      { path: "main.js", find: "= 1", replace: "= require('test-value')" },
      {
        path: "tests/value.js",
        create: "require('node:assert/strict').equal(require('../main'),42);",
      },
    ],
  });
  return { ...f, requests, lock, file };
}
for (const cached of [true, false])
  test(
    "locked npm restore with scripts disabled and " +
      (cached ? "offline cache" : "separate download approval"),
    async (t) => {
      const { requests, start, tasks, settle, root } = lockedFixture(t, cached);
      const d = await start();
      assert.equal(d.recipe?.packages, 1, d.setupIssue);
      await tasks.handle({
        type: "approve",
        id: d.id,
        version: 1,
        plan,
        options: { setup: "offline", repairs: 0 },
      });
      let result = await settle();
      assert.equal(requests.length, 0);
      if (!cached) {
        assert.equal(result.phase, "paused", result.error);
        assert.match(result.run!.reason!, /Missing from/);
        assert.equal(
          readFileSync(path.join(result.folder, "main.js"), "utf8").trim(),
          "module.exports = 1;",
        );
        const key = { id: d.id, run: result.run!.id };
        await assert.rejects(
          tasks.handle({ ...key, type: "resume", download: true }),
          /batch/,
        );
        const preview = (await tasks.handle({ ...key, type: "dependencies" }))
          .dependencies!;
        assert.equal(preview.downloads.length, 1);
        assert.equal(requests.length, 0);
        const approved = await tasks.handle({
          ...key,
          type: "dependencies",
          approval: preview.approval,
        });
        assert.equal(approved.dependencies!.downloads.length, 0);
        assert.equal(approved.tasks[0].phase, "paused");
        await tasks.handle({ ...key, type: "resume" });
        result = await settle();
        assert.equal(requests.length, 1);
      }
      assert.equal(
        result.phase,
        "review",
        result.error ?? result.run?.reason + " " + result.run?.setupOutput,
      );
      assert.equal(
        result.checks[0].status,
        "passed",
        result.error ?? result.checks[0].output,
      );
      assert.doesNotMatch(result.revision!.patch, /node_modules/);
      assert.equal(existsSync(path.join(root, "node_modules")), false);
    },
  );
test("untrusted npm sources and altered cache contents block setup before edits", async (t) => {
  const { lock, file, tasks, start, settle, requests } = lockedFixture(t, true);
  for (const url of [
    "file:../test",
    "https://evil.invalid/a.tgz",
    "https://registry.npmjs.org@other.invalid/x/-/y.tgz",
    "https://registry.npmjs.org/test-value/-/test.tgz?key=x",
  ]) {
    lock.packages["node_modules/test-value"].resolved = url;
    assert.throws(() => lockedPackages(JSON.stringify(lock)), /pinned/);
  }
  writeFileSync(file, "corrupt");
  const d = await start();
  await tasks.handle({
    type: "approve",
    id: d.id,
    plan,
    version: 1,
    options: { repairs: 0, setup: "offline" },
  });
  const result = await settle();
  assert.equal(result.phase, "paused");
  assert.match(result.run!.reason!, /integrity/);
  assert.equal(requests.length, 0);
});

const broken = {
  message: "First try",
  edits: [
    { path: "main.js", find: "= 1", replace: "= 41" },
    {
      path: "tests/value.js",
      create:
        "if(require('../main')!==42){console.error('wrong value'); console.error('password=masked-example');process.exit(7)}",
    },
  ],
};
const repair = {
  message: "Adjusted the value",
  edits: [{ path: "main.js", find: "41", replace: "42" }],
};
test("a repair uses the tested tree, redacts failure output and reruns the failing check then the full suite", async (t) => {
  const { tasks, start, responses, settle, prompts, service } = fixture(t);
  const d = await start();
  const revised = { ...plan, checks: ["node --version", ...plan.checks] };
  await tasks.handle({ type: "save", id: d.id, version: 1, plan: revised });
  responses.splice(0, 2, broken, repair);
  await tasks.handle({
    type: "approve",
    id: d.id,
    version: 2,
    plan: revised,
    options: { repairs: 1 },
  });
  const done = await settle();
  assert.equal(done.error, undefined);
  assert.deepEqual(
    done.checks.map((c) => c.command),
    [...plan.checks, "node --version"],
  );
  assert.ok(done.checks.every((c) => c.status === "passed"));
  const prompt = JSON.parse(prompts.at(-1)!.split("\n").at(-1)!);
  assert.match(prompt.contents["main.js"], /41/);
  assert.match(prompt.failedChecks[0].output, /wrong value/);
  assert.doesNotMatch(prompt.failedChecks[0].output, /masked-example/);
  const saved = service().list()[0];
  assert.equal(saved.run!.attempts[0].checks[1].code, 7);
  assert.match(saved.run!.attempts[1].delta, /-module.exports = 41/);
  assert.equal(saved.review!.history.length, 0);
  assert.equal(saved.phase, "review");
  assert.match(saved.revision!.patch, /\+module.exports = 42/);
});
test("repeated failures stop early and manual retries are bound to the reviewed revision", async (t) => {
  const { tasks, start, responses, settle } = fixture(t);
  const d = await start();
  responses.splice(0, 2, broken, {
    edits: [{ path: "main.js", find: "41", replace: "40" }],
  });
  await tasks.handle({
    type: "approve",
    id: d.id,
    version: 1,
    plan,
    options: { repairs: 2 },
  });
  const result = await settle();
  assert.match(result.run!.reason!, /repeated/);
  assert.equal(result.run!.remaining, 1);
  const action = {
    type: "fix" as const,
    id: d.id,
    tree: result.revision!.tree,
    reviewSerial: result.review!.serial,
    instruction: "Fix the constant",
  };
  responses.push({ edits: [{ path: "main.js", find: "40", replace: "42" }] });
  await tasks.handle(action);
  const fixed = await settle();
  assert.equal(fixed.checks[0].status, "passed");
  assert.equal(fixed.review!.history.length, 1);
  await assert.rejects(tasks.handle(action), /review changed/);
  await tasks.handle({
    ...action,
    type: "rerun",
    tree: fixed.revision!.tree,
    reviewSerial: fixed.review!.serial,
  });
  const checked = await settle();
  assert.equal(checked.checks[0].status, "passed");
  assert.equal(checked.run!.attempts[0].kind, "checks");
  assert.equal(checked.pastRuns!.length, 2);
});
test("pause survives restart, steering supersedes an in-flight edit and a stale run cannot steer its successor", async (t) => {
  const { start, tasks, responses, settle, service, prompts } = fixture(t);
  const d = await start();
  let run = "";
  responses.splice(0, 1, async (turn: Turn) => {
    run = tasks.list()[0].run!.id;
    await tasks.handle({
      type: "steer",
      id: d.id,
      run,
      instruction: "Return exactly 42",
    });
    await tasks.handle({ type: "pause", id: d.id, run });
    turn.onText(JSON.stringify(broken));
  });
  await tasks.handle({ type: "approve", id: d.id, version: 1, plan });
  const paused = await settle();
  assert.equal(paused.phase, "paused", paused.error);
  assert.equal(paused.run!.attempts.length, 0);
  assert.equal(
    readFileSync(path.join(paused.folder, "main.js"), "utf8").trim(),
    "module.exports = 1;",
  );
  const restarted = service();
  await restarted.recover();
  assert.equal(restarted.list()[0].phase, "paused");
  await restarted.handle({ type: "resume", id: d.id, run });
  for (let i = 0; i < 1000 && restarted.busy; i++) await wait(20);
  const last = restarted.list()[0];
  assert.equal(last.phase, "review");
  assert.equal(last.checks[0].status, "passed");
  assert.match(prompts.at(-1)!, /Return exactly 42/);
  assert.equal(last.run!.used, 1);
  await assert.rejects(
    restarted.handle({ type: "steer", id: d.id, run, instruction: "later" }),
    /ended/,
  );
});
test("a repair cannot expand scope or continue after a test changes files", async (t) => {
  const { start, tasks, responses, settle } = fixture(t);
  const d = await start();
  const approval = { type: "approve" as const, id: d.id, version: 1, plan };
  await assert.rejects(
    tasks.handle({ ...approval, options: { repairs: 3 as 2 } }),
    /limits/,
  );
  responses.splice(0, 2, broken, {
    edits: [{ path: "extra.js", create: "outside" }],
  });
  await tasks.handle({ ...approval, options: { repairs: 2 } });
  const done = await settle();
  assert.match(done.error!, /outside/);
  assert.equal(done.checks[0].status, "failed");
  assert.equal(existsSync(path.join(done.folder, "extra.js")), false);
  assert.equal(done.run!.attempts.length, 1);
});
test("check side effects stop repairs and mark results stale", async (t) => {
  const { start, tasks, responses, settle } = fixture(t);
  const d = await start();
  responses.splice(0, 1, {
    edits: [
      broken.edits[0],
      {
        path: "tests/value.js",
        create:
          "require('node:fs').writeFileSync('side.txt','keep');process.exit(2)",
      },
    ],
  });
  await tasks.handle({
    type: "approve",
    id: d.id,
    version: 1,
    plan,
    options: { repairs: 2 },
  });
  const done = await settle();
  assert.match(done.error!, /worktree changed/);
  assert.equal(done.changed, true);
  assert.match(done.revision!.patch, /side.txt/);
  assert.equal(responses.length, 1);
});

test("isolation failure pauses before editing and never falls back to the host", async (t) => {
  const { runner, start, tasks, responses, settle } = fixture(t);
  const d = await start();
  responses.shift();
  const run = runner.run.bind(runner);
  const called: string[] = [];
  runner.run = async (_, command) => {
    called.push(command);
    throw Error("Sandbox unavailable");
  };
  await tasks.handle({
    type: "approve",
    id: d.id,
    plan,
    version: 1,
    options: { repairs: 2 },
  });
  const paused = await settle();
  assert.equal(paused.phase, "paused");
  assert.equal(responses.length, 1);
  assert.deepEqual(called, [""]);
  assert.equal(
    readFileSync(path.join(paused.folder, "main.js"), "utf8").trim(),
    "module.exports = 1;",
  );
  runner.run = run;
  await tasks.handle({ type: "resume", id: d.id, run: paused.run!.id });
  assert.equal((await settle()).checks[0].status, "passed");
});
test("automatic repair can't replace the test that failed", async (t) => {
  const { start, tasks, responses, settle } = fixture(t);
  const d = await start();
  responses.splice(0, 2, broken, {
    edits: [{ path: "tests/value.js", find: "exit(7)", replace: "exit(0)" }],
  });
  await tasks.handle({
    type: "approve",
    id: d.id,
    plan,
    version: 1,
    options: { repairs: 1 },
  });
  const result = await settle();
  assert.match(result.error!, /changing tests/);
  assert.equal(result.checks[0].code, 7);
  assert.match(
    readFileSync(path.join(result.folder, "tests/value.js"), "utf8"),
    /exit\(7\)/,
  );
});
test("the repair allowance is a hard stop even if the error changes", async (t) => {
  const { start, tasks, responses, settle } = fixture(t);
  const d = await start();
  responses.splice(
    0,
    2,
    {
      edits: [
        broken.edits[0],
        {
          path: "tests/value.js",
          create: "console.error(require('../main'));process.exit(2)",
        },
      ],
    },
    repair,
    { message: "not authorized" },
  );
  await tasks.handle({
    type: "approve",
    id: d.id,
    plan,
    version: 1,
    options: { repairs: 1 },
  });
  const result = await settle();
  assert.equal(result.run!.remaining, 0);
  assert.equal(result.run!.attempts.length, 2);
  assert.equal(result.phase, "review");
  assert.equal(result.checks[0].status, "failed");
  assert.equal(responses.length, 1);
});

import { FixSession } from "../src/reading/fixes";
import { fetchHead } from "../src/delivery/git";
import type { AuthorDetails, PullData } from "../src/reading/types";
test("author fix from a missing remote commit isolates the index, pins evidence, updates only the existing branch, tracks CI and reuses the task", async (t) => {
  const branch = "feature/my-fix",
    repository = "example/test",
    key = {
      host: "github",
      account: "7",
      repositoryId: "9",
      repository,
      number: 43,
    };
  const pull = { number: 43, url: "https://github.com/example/test/pull/43" };
  const destination = {
    account: "dev (7)",
    host: "GitHub",
    base: "main",
    repository,
    repositoryId: "9",
    visibility: "private",
  };
  const details: AuthorDetails = {
    login: "dev",
    checks: [
      {
        name: "Windows",
        failed: true,
        pending: false,
        status: "FAILURE",
        job: "123",
        details: "Expected 42",
      },
      {
        name: "Unrelated failure",
        failed: true,
        pending: false,
        status: "FAILURE",
      },
    ],
    summary: {
      draft: true,
      blockers: [],
      failed: ["Windows"],
      unanswered: 1,
      waiting: 0,
      running: 0,
      warnings: [],
    },
    threads: [
      {
        id: "abc",
        path: "main.js",
        side: "next",
        resolved: false,
        outdated: false,
        incomplete: false,
        comments: [
          {
            id: "51",
            author: "sam",
            mine: false,
            body: "Please fix the value",
            updated: "today",
          },
        ],
      },
    ],
  };
  let live = structuredClone(details),
    moved = false,
    denied = false,
    closed = false,
    pushes = 0;
  const host: CodeHost = {
    async inspect(target) {
      assert.equal(target.branch, branch);
      assert.equal(target.base, "main");
      assert.equal(target.existingPull, 43);
      if (denied) throw Error("Account unavailable");
      return {
        destination,
        existing: closed ? undefined : pull,
        remoteHead: moved ? "e".repeat(40) : git(remote, "rev-parse", branch),
        baseHead: base,
      };
    },
    async fetchHead(target, folder) {
      await fetchHead(folder, target.head, target.branch, remote, "");
    },
    async push(target, folder) {
      assert.equal(target.expected, head);
      pushes++;
      await pushCommit(
        folder,
        target.head,
        target.branch,
        remote,
        "",
        target.expected,
      );
    },
    async author(k, sha) {
      assert.deepEqual(k, key);
      assert.equal(sha, git(remote, "rev-parse", branch));
      return live;
    },
    async lifecycle() {
      assert.fail();
    },
    async openRelease() {
      assert.fail();
    },
    async open() {
      assert.fail();
    },
    async draft() {
      assert.fail();
    },
    async feedback() {
      assert.fail();
    },
  };
  const { root, git, tasks, settle, prompts, responses, service } = fixture(
    t,
    true,
    host,
  );
  const base = git(root, "rev-parse", "HEAD"),
    remote = path.join(path.dirname(root), "remote");
  mkdirSync(remote);
  git(remote, "init", "--bare");
  git(root, "push", remote, "HEAD:refs/heads/main");
  const head = git(
    remote,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit-tree",
    base + "^{tree}",
    "-p",
    base,
    "-m",
    "External work",
  );
  git(remote, "update-ref", "refs/heads/" + branch, head);
  git(root, "config", "user.name", "Test");
  git(root, "config", "user.email", "test@example.invalid");
  git(root, "remote", "add", "origin", "https://github.com/example/test.git");
  git(root, "add", "main.js");
  writeFileSync(path.join(root, "main.js"), "Unstaged developer notes");
  const index = git(root, "write-tree");
  const data = {
    mine: true,
    key,
    authorDetails: details,
    headRepositoryId: "9",
    head,
    base,
    branch,
    target: "main",
    title: "Value",
    body: "Private unselected description",
  } as PullData;
  const owner = { provider: "a", account: "test" };
  const authors = {
    async details() {
      return live;
    },
    async log() {
      return "Trace from failed step";
    },
    async reply() {
      assert.fail();
    },
    async resolve() {
      assert.fail();
    },
  };
  const session = (d: PullData) =>
    new FixSession(d, authors, tasks, owner, () => true);
  const review = session(data);
  const source = { kind: "pull", ticket: "pr" } as const;
  const req = {
    type: "previewFix",
    source,
    selection: { checks: [0], threads: ["abc"], logs: [0] },
    checkout: (await tasks.choose(root)).ticket,
    model: "test",
  } as const;
  await assert.rejects(
    session({ ...data, headRepositoryId: "11" }).handle({
      ...req,
      selection: { checks: [0], threads: [], logs: [] },
    }),
    /same-repository/,
  );
  const preview = async () =>
    (
      await review.handle({
        ...req,
        selection: { checks: [0], threads: ["abc"], logs: [0] },
      })
    ).fix!;
  const start = (token: string) =>
    review.handle({ type: "startFix", token, source });
  git(
    root,
    "remote",
    "set-url",
    "--push",
    "origin",
    "https://github.com/example/unrelated.git",
  );
  await assert.rejects(preview(), /checkout/);
  git(
    root,
    "remote",
    "set-url",
    "--push",
    "origin",
    "https://github.com/example/test.git",
  );
  const first = await preview();
  assert.equal(prompts.length, 0);
  assert.equal(first.items.length, 2);
  assert.match(first.items[0].text, /Trace from failed step/);
  live.threads[0].comments[0].body = "Changed";
  await assert.rejects(start(first.token), /feedback changed/);
  await assert.rejects(start(first.token), /Preview/);
  live = structuredClone(details);
  const { taskId: id } = await start((await preview()).token);
  const draft = await settle();
  assert.equal(draft.id, id);
  assert.equal(draft.base.sha, head);
  assert.equal(draft.error, undefined);
  assert.equal(existsSync(draft.folder), false);
  assert.match(prompts[0], /Please fix the value/);
  assert.doesNotMatch(
    prompts.join(""),
    /Private unselected|Unrelated failure|Keep my edits|developer notes/,
  );
  const implement = () =>
    tasks.handle({ type: "approve", plan, version: draft.version, id: id! });
  live.threads[0].resolved = true;
  await assert.rejects(implement(), /feedback changed/);
  live = structuredClone(details);
  moved = true;
  await assert.rejects(implement(), /remote task branch/);
  moved = false;
  responses.shift();
  Object.assign(responses[0]!, {
    replies: [
      { id: "thread-abc", text: "Changed the value." },
      { id: "check-0", text: "Added regression coverage." },
    ],
  });
  await implement();
  const result = await settle();
  assert.equal(result.error, undefined);
  assert.equal(result.checks[0].status, "passed");
  assert.equal(result.delivery?.replies?.[1].text, "Changed the value.");
  assert.equal(git(result.folder, "rev-parse", "HEAD"), head);
  assert.match(result.revision!.patch, /module.exports = 42/);
  assert.notEqual(result.branch, branch);
  const cur = () => tasks.list()[0],
    prepare = async () =>
      (await tasks.handle({ type: "prepareDelivery", ...at(cur()) })).preview!;
  const confirm = (token: string) =>
    tasks.handle({
      type: "confirmDelivery",
      token,
      ...at(cur()),
      title: "Fix value",
      body: "",
      selection: [],
    });
  await assert.rejects(prepare(), /Accept/);
  await tasks.handle({ type: "accept", ...at(cur()) });
  const commit = await prepare();
  assert.equal(commit.step, "commit");
  await confirm(commit.token);
  const push = await prepare();
  assert.equal(push.step, "push");
  assert.equal(push.remoteHead, head);
  moved = true;
  await assert.rejects(confirm(push.token), /remote task branch/);
  moved = false;
  closed = true;
  await assert.rejects(prepare(), /closed/);
  closed = false;
  assert.equal(pushes, 0);
  live.checks = [];
  live.summary.failed = [];
  await confirm((await prepare()).token);
  const published = git(remote, "rev-parse", branch);
  assert.equal(pushes, 1);
  assert.equal(published, git(result.folder, "rev-parse", "HEAD"));
  assert.equal(git(remote, "rev-parse", "main"), base);
  assert.equal(cur().delivery?.ci?.state, "waiting");
  assert.equal(cur().delivery?.ci?.head, published);
  const refresh = async () => {
    await tasks.handle({ type: "trackCI", ...at(cur()) });
    return cur().delivery?.ci?.state;
  };
  live.summary.running = 1;
  assert.equal(await refresh(), "running");
  live.summary.running = 0;
  live.checks = [
    { name: "Tests", status: "SUCCESS", failed: false, pending: false },
  ];
  live.incompleteChecks = true;
  assert.equal(await refresh(), "unknown");
  live.incompleteChecks = false;
  assert.equal(await refresh(), "passed");
  assert.equal(service().list()[0].delivery?.ci?.head, published);
  moved = true;
  assert.equal(await refresh(), "moved");
  moved = false;
  denied = true;
  assert.equal(await refresh(), "unknown");
  denied = false;
  live = structuredClone(details);
  assert.equal(await refresh(), "failed");
  assert.equal(git(root, "write-tree"), index);
  assert.equal(git(root, "rev-parse", "HEAD"), base);
  assert.equal(
    readFileSync(path.join(root, "main.js"), "utf8"),
    "Unstaged developer notes",
  );
  assert.equal(git(root, "branch", "--show-current"), "main");
  assert.equal(git(root, "branch", "--list", branch), "");
  const again = session({ ...data, head: published });
  assert.equal(again.linked()?.id, id);
  assert.equal(again.comparison()?.from, head);
  const linked = (
    await again.handle({
      type: "previewFix",
      source,
      model: "test",
      executor: { provider: "claude", account: "unrelated", model: "sonnet" },
      selection: { threads: ["abc"], logs: [], checks: [] },
    })
  ).fix!;
  assert.equal(linked.linked, id);
  assert.deepEqual(linked.executor, {
    provider: "a",
    account: "test",
    model: "test",
  });
  responses.push({ plan, message: "Second fix" });
  await again.handle({ type: "startFix", source, token: linked.token });
  const second = await settle();
  assert.equal(second.id, id);
  assert.equal(second.version, 1);
  assert.equal(tasks.list().length, 1);
  assert.equal(second.base.sha, published);
  assert.equal(second.review?.history.length, 1);
  assert.doesNotMatch(prompts.at(-1)!, /Trace from failed step/);
  responses.push({
    edits: [{ path: "main.js", find: "= 42", replace: "= 42 + 0" }],
    replies: [{ id: "thread-abc", text: "Follow-up." }],
  });
  await implement();
  const last = await settle();
  assert.equal(last.error, undefined);
  assert.equal(last.folder, result.folder);
  assert.match(last.revision!.patch, /42 \+ 0/);
  assert.doesNotMatch(last.revision!.patch, /tests\/value/);
  assert.equal(git(remote, "rev-parse", branch), published);
  // A rewind between inspection and push must fail even for a fast-forward.
  git(remote, "update-ref", "refs/heads/" + branch, base);
  await assert.rejects(
    pushCommit(result.folder, published, branch, remote, "", head),
    /not confirmed/,
  );
  assert.equal(git(remote, "rev-parse", branch), base);
  await assert.rejects(
    pushCommit(result.folder, base, branch, remote, "", published),
    /fast-forward/,
  );
});

async function importChange(f: ReturnType<typeof fixture>, contents: string) {
  const { root, tasks } = f;
  writeFileSync(path.join(root, "main.js"), contents);
  const repo = await tasks.choose(root);
  const { id } = await tasks.handle({
    type: "import",
    ticket: repo.ticket,
    base: repo.branches[0],
    provider: "a",
    model: "test",
    checks: [],
  });
  return tasks.list().find((t) => t.id === id)!;
}
function groupOf(...list: Task[]) {
  return {
    picks: list.map((t) => ({ id: t.id, tree: t.revision!.tree })),
    resolutions: [] as { key: string; result: string | null }[],
  };
}

test("combined review resolves only the approved file, tests the result and delivers one independent branch", async (t) => {
  const f = await deliveryFixture(t);
  const {
    root,
    tasks,
    first,
    responses,
    prompts,
    git,
    settle,
    accept,
    approve,
    prepare,
    state,
  } = f;
  const second = await importChange(f, "module.exports = 21;\n");
  const selection = groupOf(first, second);
  const before = git(root, "status", "--porcelain");
  const initial = (await tasks.handle({ type: "previewGroup", ...selection }))
    .group!;
  const conflict = initial.files.find((f) => f.path === "main.js")!.conflict!;
  assert.equal(conflict.base, "module.exports = 1;\n");
  assert.equal(conflict.left, "module.exports = 42;\n");
  const request = {
    type: "createGroup" as const,
    ...selection,
    stamp: initial.stamp,
    title: "Integrate value",
    checks: ["node tests/value.js"],
    offline: false,
  };
  await assert.rejects(tasks.handle(request), /Resolve every/);
  responses.push({
    result: "module.exports = 21 * 2;\n",
    explanation: "Use both.",
  });
  const { suggestion } = await tasks.handle({
    ...selection,
    type: "resolveGroup",
    stamp: initial.stamp,
    key: conflict.key,
    instruction: "Preserve the expected value.",
  });
  assert.equal(suggestion?.result, "module.exports = 21 * 2;\n");
  assert.doesNotMatch(prompts.at(-1)!, /tests\/value|Keep my edits/);
  selection.resolutions.push({
    key: conflict.key,
    result: "module.exports = 2 * 21;\n",
  });
  await assert.rejects(tasks.handle(request), /preview changed/);
  const ready = (await tasks.handle({ type: "previewGroup", ...selection }))
    .group!;
  assert.equal(ready.files.find((f) => f.path === "main.js")?.kind, "Resolved");
  request.stamp = ready.stamp;
  const { id } = await tasks.handle(request);
  const group = await settle();
  assert.equal(group.id, id);
  assert.equal(group.error, undefined);
  assert.equal(group.checks[0].status, "passed");
  assert.equal(group.phase, "review");
  assert.match(group.revision!.patch, /2 \* 21/);
  assert.equal(group.combined?.sources.length, 2);
  await assert.rejects(tasks.handle(request), /preview changed/);
  await assert.rejects(prepare(), /Accept/);
  await accept();
  const stale = await prepare();
  writeFileSync(path.join(second.folder, "main.js"), "moved\n");
  await assert.rejects(approve(stale.token), /changed on disk/);
  assert.equal(git(group.folder, "rev-parse", "HEAD"), group.base.sha);
  assert.equal(state.pushes, 0);
  writeFileSync(path.join(second.folder, "main.js"), "module.exports = 21;\n");
  await accept();
  for (const step of ["commit", "push"]) {
    const p = await prepare();
    assert.equal(p.step, step);
    await approve(p.token);
  }
  const draft = await prepare();
  assert.equal(draft.step, "draft");
  state.lost = true;
  await assert.rejects(approve(draft.token), /unconfirmed/);
  const restored = f.service();
  const recovered = await restored.handle({
    type: "prepareDelivery",
    ...at(restored.list().find((t) => t.id === id)!),
  });
  assert.equal(recovered.preview?.step, "feedback");
  assert.equal(state.drafts, 1);
  assert.equal(state.pushes, 1);
  assert.equal(git(root, "status", "--porcelain"), before);
  for (const t of [first, second]) {
    assert.equal((await snapshot(t)).tree, t.revision!.tree);
    assert.equal(git(t.folder, "rev-parse", "HEAD"), t.base.sha);
  }
});
test("combined preview finds clean overlaps and identical edits, blocks stale sources and unavailable accounts", async (t) => {
  const f = fixture(t);
  const { root, git, tasks, setAccount } = f;
  const lines = ["one", "two", "three", "four", "five", "six", "seven", ""];
  writeFileSync(path.join(root, "main.js"), lines.join("\n"));
  git(root, "add", ".");
  git(
    root,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-m",
    "long base",
  );
  const left = await importChange(f, lines.join("\n").replace("one", "first"));
  const right = await importChange(
    f,
    lines.join("\n").replace("seven", "last"),
  );
  const same = await importChange(f, lines.join("\n").replace("one", "first"));
  const { group } = await tasks.handle({
    type: "previewGroup",
    ...groupOf(left, same),
  });
  assert.equal(group?.files[0].kind, "Identical");
  const selection = groupOf(left, right);
  const clean = (await tasks.handle({ type: "previewGroup", ...selection }))
    .group!;
  assert.equal(clean.files[0].kind, "Clean overlap");
  assert.match(clean.files[0].result!, /^first[\s\S]*last\n$/);
  const create = {
    type: "createGroup" as const,
    ...selection,
    title: "Both",
    checks: [],
    offline: false,
    stamp: clean.stamp,
  };
  const result = await tasks.handle(create);
  const combined = result.tasks.find((t) => t.id === result.id)!;
  assert.equal(combined.checks.length, 0);
  assert.equal(combined.review?.accepted, undefined);
  writeFileSync(path.join(left.folder, "main.js"), "different");
  await assert.rejects(
    tasks.handle({ type: "accept", ...at(combined) }),
    /changed on disk/,
  );
  assert.match(combined.combined!.stale!, /changed on disk/);
  await assert.rejects(
    tasks.handle({ type: "previewGroup", ...selection }),
    /changed on disk/,
  );
  setAccount("someone-else");
  await assert.rejects(
    tasks.handle({ type: "previewGroup", ...selection }),
    /unavailable/,
  );
});

test("choosing either side preserves unrelated edits and approval is scoped to the selected revisions", async (t) => {
  const f = fixture(t);
  const { root, git, tasks } = f;
  const original = "first\n2\n3\n4\ncolor\n6\n7\n8\nlast\n";
  writeFileSync(path.join(root, "main.js"), original);
  git(root, "add", ".");
  git(
    root,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-m",
    "base",
  );
  const a = await importChange(
    f,
    original.replace("first", "begin").replace("color", "red"),
  );
  const b = await importChange(
    f,
    original.replace("last", "end").replace("color", "blue"),
  );
  const c = await importChange(f, original.replace("color", "green"));
  const preview = async (...inputs: Task[]) =>
    (await tasks.handle({ type: "previewGroup", ...groupOf(...inputs) }))
      .group!;
  const conflict = (await preview(a, b)).files[0].conflict!;
  const both = original.replace("first", "begin").replace("last", "end");
  assert.deepEqual(conflict.preferred, [
    both.replace("color", "red"),
    both.replace("color", "blue"),
  ]);
  const approval = { key: conflict.key, result: conflict.preferred![1] };
  await assert.rejects(
    tasks.handle({
      type: "previewGroup",
      ...groupOf(a, c),
      resolutions: [approval],
    }),
    /no longer current/,
  );
  const trio = groupOf(a, b, c);
  const first = (await preview(a, b, c)).files[0].conflict!;
  const next = (
    await tasks.handle({
      type: "previewGroup",
      ...trio,
      resolutions: [{ ...approval, key: first.key }],
    })
  ).group!;
  assert.equal(next.files[0].conflict!.incoming, 2);
  assert.equal(next.files[0].conflict!.left, approval.result);
  assert.equal(
    next.files[0].conflict!.right,
    original.replace("color", "green"),
  );
});

test("a clean combination can fail an integration check and a smaller comparison keeps the earlier evidence", async (t) => {
  const f = fixture(t);
  const { root, tasks, settle, git } = f;
  const names = ["extra.js", "flag.js", "shortcut.js"];
  const inputs: Task[] = [];
  for (const [i, file] of names.entries()) {
    if (i) rmSync(path.join(root, names[i - 1]));
    writeFileSync(path.join(root, file), "module.exports = true;\n");
    inputs.push(await importChange(f, "module.exports = 1;\n"));
  }
  const status = git(root, "status", "--porcelain");
  const run = async (list: Task[]) => {
    const setup = groupOf(...list);
    const { group } = await tasks.handle({ type: "previewGroup", ...setup });
    assert.ok(group!.files.every((f) => f.kind === "Independent"));
    const { id } = await tasks.handle({
      type: "createGroup",
      ...setup,
      title: "Integration check",
      stamp: group!.stamp,
      offline: false,
      checks: [
        "node -e \"const f=require('fs'); if (f.existsSync('flag.js') && f.existsSync('shortcut.js')) process.exit(1)\"",
      ],
    });
    await settle();
    return tasks.list().find((t) => t.id === id)!;
  };
  const full = await run(inputs);
  assert.equal(full.checks[0].status, "failed");
  const pair = await run(inputs.slice(0, 2));
  assert.equal(pair.checks[0].status, "passed");
  assert.equal(full.checks[0].status, "failed");
  assert.equal(git(root, "status", "--porcelain"), status);
  assert.equal(f.prompts.length, 0);
});

test("restricted inputs, missing objects, and modified results never inherit a combined approval", async (t) => {
  const f = fixture(t);
  const { tasks, root } = f;
  const a = await importChange(f, "a\n");
  writeFileSync(path.join(root, ".env"), "dummy\n");
  const b = await importChange(f, "b\n");
  await assert.rejects(
    tasks.handle({ type: "previewGroup", ...groupOf(a, b) }),
    /restricted/,
  );
  rmSync(path.join(root, ".env"));
  const c = await importChange(f, "c\n");
  const selection = groupOf(a, c);
  const { group } = await tasks.handle({ type: "previewGroup", ...selection });
  const key = group!.files[0].conflict!.key;
  const resolved = { ...selection, resolutions: [{ key, result: "agreed\n" }] };
  const ready = (await tasks.handle({ type: "previewGroup", ...resolved }))
    .group!;
  resolved.resolutions[0].result = "tampered\n";
  await assert.rejects(
    tasks.handle({
      type: "createGroup",
      ...resolved,
      stamp: ready.stamp,
      title: "Bad",
      checks: [],
      offline: false,
    }),
    /preview changed/,
  );
  await assert.rejects(
    tasks.handle({ type: "previewGroup", ...groupOf(a, a) }),
    /distinct/,
  );
  const missing = groupOf(a, c);
  missing.picks[0].tree = "0".repeat(40);
  await assert.rejects(
    tasks.handle({ type: "previewGroup", ...missing }),
    /changed/,
  );
});

test("a cancelled conflict suggestion discards a late response and cannot create a task", async (t) => {
  const f = fixture(t);
  const { tasks, responses } = f;
  const a = await importChange(f, "left\n"),
    b = await importChange(f, "right\n");
  const selection = groupOf(a, b);
  const { group } = await tasks.handle({ type: "previewGroup", ...selection });
  const stamp = group!.stamp,
    key = group!.files[0].conflict!.key;
  const started = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>();
  responses.splice(0, responses.length, async (turn: Turn) => {
    started.resolve();
    await release.promise;
    turn.onText(JSON.stringify({ explanation: "Late", result: "late reply" }));
  });
  const pending = tasks.handle({
    ...selection,
    type: "resolveGroup",
    stamp,
    key,
    instruction: "",
  });
  await started.promise;
  await tasks.handle({ type: "cancelResolution", stamp });
  release.resolve();
  await assert.rejects(pending, /abort/i);
  assert.equal(tasks.busy, false);
  assert.equal(tasks.list().length, 2);
  assert.equal((await snapshot(a)).tree, a.revision!.tree);
  assert.equal((await snapshot(b)).tree, b.revision!.tree);
});

const exportPlan: Breakdown = {
  title: "Export",
  outcome: "Same CSV in both clients",
  checks: ["node test.js"],
  mode: "one",
  steps: ["writer", "desktop", "cli", "compare"].map((key, i) => ({
    key,
    title: key,
    goal: "Implement " + key,
    criteria: "Pass " + key,
    needs: (i === 3 ? ["desktop", "cli"] : i ? ["writer"] : []).map((key) => ({
      key,
      reason: "Use " + key,
    })),
  })),
};
test("feature validation rejects missing steps, duplicate links and cycles with the actual path", () => {
  const p = structuredClone(exportPlan);
  p.steps[0].needs = [{ key: "compare", reason: "circular" }];
  assert.throws(
    () => validateBreakdown(p),
    /writer → compare → desktop → writer/,
  );
  p.steps[0].needs = [];
  p.steps[1].needs.push(...p.steps[1].needs);
  assert.throws(() => validateBreakdown(p), /duplicate dependencies/);
  p.steps[1].needs.pop();
  p.steps.shift();
  assert.throws(() => validateBreakdown(p), /missing task/);
});
async function featureFixture(
  t: import("node:test").TestContext,
  plan = exportPlan,
  taskProviders: AgentProvider[] = [],
  host?: CodeHost,
) {
  const saved: Project[] = [];
  const f = fixture(t, true, host, undefined, taskProviders, saved);
  const { tasks, responses, storage } = f;
  let feature: Feature;
  storage.saveFeature = (x) => {
    feature = structuredClone(x);
  };
  storage.features = () => [structuredClone(feature)];
  // Use the same canonical checkout as the repository picker, even when
  // the temporary directory is reached through a symlink on macOS.
  const {
    root,
    branches: [base],
  } = await tasks.choose(f.root);
  const id = await tasks.features.create(
    { provider: "a", account: "test", model: "test", session: "chat" },
    {
      root,
      identity: await repositoryIdentity(root),
      info: { base, name: "original", version: "1", edits: [] },
      files: [],
    },
    { type: "saveFeature", id: randomUUID(), version: "1", message: 0, plan },
  );
  const request = { feature: id, version: 1 };
  async function prepare(key: string, ...inputs: Task[]) {
    const r = await tasks.handle({
      type: "prepareStep",
      ...request,
      key,
      inputs: inputs.map(input),
      resolutions: [],
    });
    return tasks.list().find((x) => x.id === r.id)!;
  }
  async function implement(
    task: Task,
    file: string,
    edit: object,
    accept = true,
  ) {
    const plan = { files: [file], body: "Test", checks: [] };
    responses.splice(
      0,
      responses.length,
      { message: "Plan", plan },
      { message: "Done", edits: [edit] },
    );
    await tasks.handle({
      type: "discuss",
      id: task.id,
      version: 0,
      plan: task.plan,
      instruction: "Plan it",
    });
    await f.settle();
    assert.equal(task.version, 1, task.error);
    await tasks.handle({ type: "approve", id: task.id, version: 1, plan });
    await f.settle();
    assert.equal(task.phase, "review", task.error ?? task.run?.reason);
    assert.ok(task.revision?.patch, task.error);
    if (accept)
      await tasks.handle({
        type: "accept",
        id: task.id,
        tree: task.revision.tree,
        serial: task.review!.serial,
      });
    return task;
  }
  return { ...f, saved, request, prepare, implement, feature: () => feature };
}
test("feature tasks use accepted uncommitted inputs, review only their contribution, combine a diamond once and hold stale descendants", async (t) => {
  const {
    root,
    tasks,
    prepare,
    implement,
    service,
    prompts,
    feature,
    request,
    setAccount,
    git,
  } = await featureFixture(t);
  assert.equal(tasks.list().length, 0);
  assert.equal(prompts.length, 0);
  assert.equal(service().features.all().length, 1);
  const writer = await prepare("writer");
  assert.equal(existsSync(writer.folder), false);
  await assert.rejects(prepare("desktop", writer), /Waiting|tree/);
  await implement(writer, "writer.js", {
    path: "writer.js",
    create: "shared writer\n",
  });
  assert.equal(git(writer.folder, "rev-parse", "HEAD"), writer.base.sha);
  const desktop = await prepare("desktop", writer),
    cli = await prepare("cli", writer);
  await implement(desktop, "writer.js", {
    path: "writer.js",
    find: "shared writer",
    replace: "shared writer with desktop",
  });
  assert.match(desktop.revision!.patch, /-shared writer/);
  assert.doesNotMatch(desktop.revision!.patch, /new file/);
  await implement(cli, "cli.js", { path: "cli.js", create: "cli\n" });
  assert.doesNotMatch(cli.revision!.patch, /writer.js/);
  const compare = await prepare("compare", writer, desktop, cli);
  await implement(compare, "test.js", {
    path: "test.js",
    create: "check both\n",
  });
  assert.equal(
    readFileSync(path.join(compare.folder, "writer.js"), "utf8").replaceAll(
      "\r\n",
      "\n",
    ),
    "shared writer with desktop\n",
  );
  assert.equal(
    readFileSync(path.join(compare.folder, "cli.js"), "utf8").replaceAll(
      "\r\n",
      "\n",
    ),
    "cli\n",
  );
  const selection = {
    feature: request.feature,
    ...groupOf(writer, desktop, cli, compare),
  };
  const result = await tasks.handle({ type: "previewGroup", ...selection });
  assert.equal(result.group?.changes, 3);
  const group = await tasks.handle({
    type: "createGroup",
    ...selection,
    stamp: result.group!.stamp,
    title: "Together",
    checks: [],
    offline: false,
  });
  const combined = tasks.list().find((x) => x.id === group.id)!;
  assert.equal(combined.revision?.tree, compare.revision?.tree);
  assert.equal(combined.combined?.feature, request.feature);
  await assert.rejects(tasks.features.verify(combined, true), /feature checks/);
  const subset = groupOf(writer, cli);
  const comparison = await tasks.handle({ type: "previewGroup", ...subset });
  const partial = await tasks.handle({
    type: "createGroup",
    ...subset,
    stamp: comparison.group!.stamp,
    title: "Early subset",
    checks: [],
    offline: false,
  });
  const early = tasks.list().find((x) => x.id === partial.id)!;
  await assert.rejects(
    tasks.handle({
      type: "prepareDelivery",
      id: early.id,
      tree: early.revision!.tree,
      serial: early.review!.serial,
    }),
    /subset test/,
  );
  assert.equal(
    readFileSync(path.join(root, "main.js"), "utf8"),
    "Keep my edits",
  );
  await assert.rejects(tasks.features.verify(desktop, true), /delivery branch/);
  setAccount();
  assert.deepEqual(tasks.features.all(), []);
  setAccount("test");
  writeFileSync(path.join(writer.folder, "writer.js"), "different\n");
  await assert.rejects(tasks.features.verify(compare), /changed on disk/);
  await tasks.handle({ type: "refresh", id: writer.id });
  assert.ok(
    progress(feature(), tasks.list())
      .slice(1)
      .every((x) => x.stale),
  );
  await assert.rejects(tasks.features.verify(combined), /accept all/);
  assert.ok(
    service()
      .list()
      .find((x) => x.id === compare.id)?.revision,
  );
});

test("separate PR preparation waits for a verified merge, reconciles a changed target and never copies inherited changes", async (t) => {
  const f = await featureFixture(t, { ...exportPlan, mode: "separate" });
  const { root, tasks, prepare, implement, git, request } = f;
  const writer = await implement(await prepare("writer"), "main.js", {
    path: "main.js",
    find: "= 1",
    replace: "= 2",
  });
  const cli = await implement(await prepare("cli", writer), "main.js", {
    path: "main.js",
    find: "= 2",
    replace: "= 3",
  });
  const req = {
    type: "prepareBranch" as const,
    ...request,
    key: "cli",
    source: input(cli),
  };
  await assert.rejects(tasks.handle(req), /merged PR/);
  writeFileSync(path.join(root, "main.js"), "module.exports = 4;\n");
  git(root, "add", "main.js");
  git(
    root,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-m",
    "Squash with reviewer edit",
  );
  const target = git(root, "rev-parse", "HEAD");
  writer.delivery = {
    commits: [{ sha: "abc", tree: writer.revision!.tree, message: "Writer" }],
    destination: {
      base: "main",
      host: "github.com",
      repository: "example/test",
      account: "test",
      repositoryId: "1",
      visibility: "private",
    },
    pull: { url: "https://github.com/example/test/pull/1", number: 1 },
    lifecycle: {
      stage: "merged",
      head: "abc",
      mergeSha: target,
      checked: Date.now(),
    },
  };
  const review = await tasks.handle(req);
  assert.equal(review.tip, target);
  assert.match(review.diff!, /module.exports = 4/);
  await assert.rejects(
    tasks.handle({ ...req, target: "older" }),
    /Target moved/,
  );
  const { group } = await tasks.handle({ ...req, target });
  const conflict = group!.files[0].conflict!;
  assert.match(conflict.left!, /= 4/);
  assert.match(conflict.right!, /= 3/);
  const r = await tasks.handle({
    ...req,
    target,
    resolutions: [{ key: conflict.key, result: "module.exports = 5;\n" }],
  });
  const branch = tasks.list().find((x) => x.id === r.id)!;
  assert.equal(branch.base.sha, target);
  assert.equal(branch.review?.accepted, undefined);
  assert.deepEqual(branch.checks, []);
  assert.match(branch.revision!.patch, /-module.exports = 4/);
  assert.match(branch.revision!.patch, /\+module.exports = 5/);
  assert.equal((await tasks.handle(req)).id, branch.id);
  assert.equal(git(root, "status", "--porcelain"), "");
  assert.match(readFileSync(path.join(cli.folder, "main.js"), "utf8"), /= 3/);
  await assert.rejects(
    tasks.handle({ type: "editFeature", ...request, plan: exportPlan }),
    /Delivery has started/,
  );
});

test("a queued dependent plan is held after a prerequisite changes, and re-planning preserves independent tasks", async (t) => {
  const f = await featureFixture(t);
  const { tasks, request, prepare, implement, responses, settle, feature } = f;
  const writer = await implement(await prepare("writer"), "writer.js", {
    path: "writer.js",
    create: "writer\n",
  });
  const desktop = await prepare("desktop", writer);
  const cli = await prepare("cli", writer);
  const draft = { body: "Write one file", files: ["cli.js"], checks: [] };
  responses.push({ message: "Plan", plan: draft });
  await tasks.handle({
    type: "discuss",
    id: cli.id,
    version: 0,
    plan: cli.plan,
    instruction: "Draft",
  });
  await settle();
  // Occupy the sole slot without invoking another command.
  await tasks.handle({ type: "limit", limit: 1 });
  desktop.phase = "implementing";
  await tasks.handle({ type: "approve", id: cli.id, version: 1, plan: draft });
  assert.equal(cli.phase, "queued");
  writeFileSync(path.join(writer.folder, "writer.js"), "new writer\n");
  desktop.phase = "draft";
  await tasks.handle({ type: "limit", limit: 2 });
  await settle();
  assert.equal(cli.queue?.hold, "stale");
  assert.equal(existsSync(cli.folder), false);
  await tasks.handle({
    type: "queue",
    id: cli.id,
    operation: "remove",
    entry: cli.queue!.id,
  });
  await tasks.handle({ type: "refresh", id: writer.id });
  await tasks.handle({
    type: "accept",
    id: writer.id,
    tree: writer.revision!.tree,
    serial: writer.review!.serial,
  });
  const rebuilt = await prepare("cli", writer);
  assert.notEqual(rebuilt.id, cli.id);
  assert.equal(rebuilt.version, 0);
  assert.equal(cli.plan.body, draft.body);
  const updated = structuredClone(exportPlan);
  updated.steps[1].criteria = "A new requirement";
  await tasks.handle({ type: "editFeature", ...request, plan: updated });
  const rows = progress(feature(), tasks.list());
  assert.ok(rows.find((x) => x.s.key === "desktop")?.stale);
  assert.equal(rows.find((x) => x.s.key === "cli")?.stale, false);
  await assert.rejects(
    tasks.handle({ type: "editFeature", ...request, plan: updated }),
    /changed/,
  );
});

test("a private snapshot sees same-size edits made within the original index timestamp", async (t) => {
  const f = fixture(t),
    { git, root } = f;
  const file = path.join(root, "main.js");
  git(root, "config", "core.trustctime", "false");
  git(root, "config", "core.checkStat", "minimal");
  const when = Math.floor(Date.now() / 1000) - 10;
  writeFileSync(file, "value = 1;\n");
  utimesSync(file, when, when);
  git(root, "add", "main.js");
  git(
    root,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-m",
    "Base",
  );
  const index = path.join(root, ".git", "index");
  utimesSync(index, when, when);
  const before = readFileSync(index);
  writeFileSync(file, "value = 2;\n");
  utimesSync(file, when, when);
  const captured = await snapshot({
    folder: root,
    base: { sha: git(root, "rev-parse", "HEAD") },
  } as Task);
  assert.match(captured.patch, /\+value = 2/);
  assert.deepEqual(readFileSync(index), before);
});

for (const alternateImplements of [false, true])
  test(
    "independent review and approved feedback return to the original " +
      (alternateImplements ? "alternate agent" : "workspace agent"),
    async (t) => {
      const alternate = {
        provider: "claude",
        account: "team",
        model: "sonnet",
      };
      const owner = { provider: "a", account: "test", model: "test" };
      const reviewer = alternateImplements ? owner : alternate;
      const executor = alternateImplements ? alternate : owner;
      const requests: string[] = [],
        answers: unknown[] = [];
      const other = {
        info: () => ({
          id: alternate.provider,
          active: alternate.account,
          capabilities: { readOnly: true },
          models: [{ id: alternate.model }],
        }),
        run: async (turn: Turn) => {
          assert.equal(turn.model, alternate.model);
          requests.push(turn.text);
          turn.onText(JSON.stringify(answers.shift()));
        },
      } as unknown as AgentProvider;
      const f = await memoryFixture(t, [other]);
      const { tasks, settle, identity } = f;
      const [entry] = f.memories!.manage(owner, "desktop", identity, {
        type: "save",
        draft: {
          kind: "Convention",
          text: "Test return values with strict equality.",
          topics: [],
          path: "main.js",
        },
      }).history;
      const memory = {
        project: "desktop",
        identity,
        refs: [{ id: entry.id, revision: 1 }],
      };
      f.responses.splice(2, 1);
      if (alternateImplements) answers.push(...f.responses.splice(0));
      const repo = await tasks.choose(f.root);
      const request = {
        type: "start" as const,
        scope,
        key: "KEY",
        base: repo.branches[0],
        ticket: repo.ticket,
        provider: owner.provider,
        model: owner.model,
        memory,
        instruction: "private planning conversation",
        executor,
      };
      await tasks.handle(request);
      const d = await settle();
      assert.equal(d.error, undefined);
      assert.deepEqual(d.executor, executor);
      await assert.rejects(
        tasks.handle({
          type: "discuss",
          id: d.id,
          version: d.version,
          plan,
          executor: reviewer,
          instruction: "switch",
        }),
        /already/,
      );
      await tasks.handle({
        type: "approve",
        id: d.id,
        version: 1,
        plan,
        memory,
      });
      const first = await settle();
      assert.equal(first.error, undefined);
      const reviewerCalls = alternateImplements ? f.prompts : requests;
      const writerCalls = alternateImplements ? requests : f.prompts;
      assert.ok(writerCalls[0].includes(entry.text));
      assert.ok(writerCalls.at(-1)!.includes(entry.text));
      assert.deepEqual(first.memory, memory);
      const reviewerAnswers = alternateImplements ? f.responses : answers;
      const writerAnswers = alternateImplements ? answers : f.responses;
      assert.equal(reviewerCalls.length, 0);
      await tasks.handle({
        type: "comment",
        ...at(first),
        point: { file: 0, row: 2 },
        text: "Private local note",
      });
      const before = at(tasks.list()[0]);
      const { reviewPreview } = await tasks.handle({
        type: "previewReview",
        ...before,
        memory,
        reviewer,
      });
      assert.ok(reviewPreview);
      assert.ok(reviewPreview.input.includes(entry.text));
      assert.doesNotMatch(
        reviewPreview.input,
        /Private local note|private planning conversation|console output|temporary-access/,
      );
      assert.equal(JSON.parse(reviewPreview.input).checks[0].output, undefined);
      assert.equal(reviewerCalls.length, 0);
      const action = {
        type: "analyze" as const,
        ...before,
        memory,
        reviewer,
        preview: reviewPreview.stamp,
      };
      await assert.rejects(
        tasks.handle({ ...action, reviewer: executor }),
        /recipient/,
      );
      await assert.rejects(
        tasks.handle({ ...action, preview: "wrong" }),
        /recipient/,
      );
      reviewerAnswers.push({
        summary: "Check values",
        findings: [
          { file: 0, row: 2, text: "Use 43 instead.", memory: entry.id + "@1" },
          { file: 0, row: 2, text: "Other private finding." },
        ],
        edits: [{ path: "main.js", delete: true }],
      });
      await tasks.handle(action);
      const reviewed = await settle();
      assert.equal(reviewed.error, undefined);
      assert.equal(reviewerCalls.length, 1);
      assert.ok(reviewerCalls[0].endsWith(reviewPreview.input));
      assert.equal(reviewed.revision!.tree, first.revision!.tree);
      assert.deepEqual(reviewed.review!.analyses![0].reviewer, reviewer);
      const th = reviewed.review!.threads[1];
      assert.equal(th.citation?.reference, entry.id + "@1");
      assert.deepEqual(th.reviewer, reviewer);
      assert.deepEqual(th.sent, []);
      await assert.rejects(tasks.handle(action), /changed/);
      writerAnswers.push({ summary: "Another review", findings: [] });
      await tasks.handle({ type: "analyze", ...at(reviewed) });
      const twice = await settle();
      assert.equal(twice.review!.analyses!.length, 2);
      writerAnswers.push({
        message: "Updated values",
        edits: [
          { path: "main.js", find: "42", replace: "43" },
          { path: "tests/value.js", find: "42", replace: "43" },
        ],
        replies: [{ id: th.id, text: "Changed to 43" }],
      });
      await tasks.handle({ type: "revise", ...at(twice), threads: [th.id] });
      const revised = await settle();
      assert.equal(revised.error, undefined);
      assert.equal(revised.checks[0].status, "passed");
      assert.match(writerCalls.at(-1)!, /Use 43/);
      assert.doesNotMatch(
        writerCalls.at(-1)!,
        /Other private finding|Private local note/,
      );
      assert.equal(reviewerCalls.length, 1);
      assert.equal(revised.review!.accepted, undefined);
      const reopened = f.service().list()[0];
      assert.deepEqual(reopened.executor, executor);
      assert.equal(reopened.review!.analyses![0].tree, first.revision!.tree);
      assert.notEqual(reopened.revision!.tree, first.revision!.tree);
    },
  );

test("a deferred feature task picks an agent before planning without changing its feature owner", async (t) => {
  const executor = { provider: "claude", account: "team", model: "sonnet" };
  const calls: string[] = [];
  const alternate = {
    info: () => ({
      id: "claude",
      active: "team",
      models: [{ id: "sonnet" }],
      capabilities: { readOnly: true },
    }),
    run: async (turn: Turn) => {
      calls.push(turn.text);
      turn.onText(JSON.stringify({ message: "Drafted", plan }));
    },
  } as unknown as AgentProvider;
  const f = await featureFixture(t, exportPlan, [alternate]);
  const task = await f.prepare("writer");
  const action = {
    type: "discuss" as const,
    id: task.id,
    version: 0,
    plan: task.plan,
    instruction: "Draft the plan.",
    executor,
  };
  await assert.rejects(
    f.tasks.handle({ ...action, executor: { ...executor, account: "other" } }),
    /Reconnect/,
  );
  assert.equal(calls.length, 0);
  assert.equal(task.executor, undefined);
  await f.tasks.handle(action);
  const planned = await f.settle();
  assert.equal(planned.error, undefined);
  assert.equal(calls.length, 1);
  assert.equal(f.prompts.length, 0);
  assert.deepEqual(planned.executor, executor);
  assert.equal(planned.provider, f.feature().provider);
  assert.equal(planned.account, f.feature().account);
  assert.deepEqual(f.service().list()[0].executor, executor);
});

test("a revised project lockfile pauses after editing, resumes only the blocked check and keeps the agent attempt", async (t) => {
  const {
    tasks,
    start,
    settle,
    root,
    git,
    responses,
    prompts,
    requests,
    lock,
  } = lockedFixture(t, false);
  const { resolveProject } = await import("../src/projects/discovery");
  const { originStamp } = await import("../src/projects/runtime");
  const initial = '{"lockfileVersion":3,"packages":{"":{}}}';
  writeFileSync(path.join(root, "package-lock.json"), initial);
  git(root, "add", "package-lock.json");
  git(
    root,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-m",
    "start without dependency",
  );
  const first = 'cd "tests" && node --version';
  const revised = {
    ...plan,
    files: [...plan.files, "package-lock.json"],
    checks: [first, ...plan.checks],
  };
  responses[1] = { message: "Include the locked dependency", plan: revised };
  (responses[2] as { edits: unknown[] }).edits.push({
    path: "package-lock.json",
    find: initial,
    replace: JSON.stringify(lock),
  });
  await start();
  const task = tasks.list()[0];
  task.recipe = undefined;
  task.project = await resolveProject(
    {
      id: "saved",
      version: 1,
      name: "Demo",
      root: task.root,
      branch: "main",
      origin: await originStamp(task.root),
      identity: await repositoryIdentity(task.root),
      targets: [
        {
          dir: "tests",
          manager: "manual",
          enabled: true,
          restore: false,
          checks: ["node --version"],
        },
        {
          dir: ".",
          manager: "npm",
          enabled: true,
          restore: true,
          checks: plan.checks,
        },
      ],
      links: [],
      trials: [],
      updated: Date.now(),
    },
    task.base.sha,
  );
  await tasks.handle({
    type: "approve",
    id: task.id,
    version: 1,
    plan: revised,
  });
  const paused = await settle();
  assert.equal(paused.phase, "paused", paused.error ?? paused.run?.reason);
  assert.match(paused.run!.reason!, /metadata/);
  assert.deepEqual(
    paused.checks.map((c) => c.status),
    ["passed", "skipped"],
  );
  const calls = prompts.length;
  const key = { id: task.id, run: paused.run!.id };
  const report = (await tasks.handle({ ...key, type: "dependencies" }))
    .dependencies!;
  assert.ok(report.directories[0].changed);
  assert.equal(report.downloads.length, 1);
  assert.equal(requests.length, 0);
  const approved = await tasks.handle({
    ...key,
    type: "dependencies",
    approval: report.approval,
  });
  assert.equal(approved.dependencies?.failure, undefined);
  assert.equal(requests.length, 1);
  assert.equal(task.phase, "paused");
  assert.equal(task.checks[0].status, "passed");
  await tasks.handle({ ...key, type: "resume" });
  const result = await settle();
  assert.equal(result.phase, "review", result.error ?? result.run?.reason);
  assert.deepEqual(
    result.checks.map((c) => c.status),
    ["passed", "passed"],
  );
  assert.equal(result.events.filter((x) => x === "$ " + first).length, 1);
  assert.equal(prompts.length, calls);
  assert.equal(result.run!.attempts.length, 1);
  assert.equal(
    readFileSync(path.join(root, "package-lock.json"), "utf8"),
    initial,
  );
});

test("multi-repository feature pins checkouts, passes approved context, catches contract failures and tracks ordered draft PRs", async (t) => {
  const pushed = new Map<string, string>(),
    drafts = new Map<string, Pull>();
  let writes = 0,
    moved = false;
  let apiTarget: string | undefined;
  const mergeWrites: string[] = [];
  const targets = new Map<string, string>();
  const host: CodeHost = {
    merges: {
      async readiness({ destination: d }) {
        return {
          node: d.repository,
          head: pushed.get(d.repository)!,
          base: targets.get(d.repository)!,
          stage: "open",
          title: "Publish",
          methods: ["SQUASH"],
          review: "Approved",
          evidence: "approved",
          checks: [],
          blockers: [],
          warnings: [],
          canReady: false,
        };
      },
      async submit(w) {
        mergeWrites.push(w.node);
        return {};
      },
    },
    async inspect(t) {
      return {
        baseHead: moved
          ? "d".repeat(40)
          : ((t.repository === "example/Orders" ? apiTarget : undefined) ??
            t.start),
        remoteHead: pushed.get(t.repository),
        existing: drafts.get(t.repository),
        destination: {
          host: "test",
          repository: t.repository,
          repositoryId: t.repository,
          base: t.base,
          account: "test",
          visibility: "private",
        },
      };
    },
    async push(t) {
      pushed.set(t.repository, t.head);
      writes++;
    },
    async draft(t) {
      const n = drafts.size + 1;
      const pr = {
        number: n,
        url: "https://github.com/" + t.repository + "/pull/" + n,
      };
      drafts.set(t.repository, pr);
      writes++;
      return pr;
    },
    async lifecycle(d) {
      return { stage: "draft", checked: 1, head: pushed.get(d.repository)! };
    },
    async feedback(t) {
      return {
        head: t.head,
        passed: 1,
        running: 0,
        items: [],
        fetched: Date.now(),
      };
    },
    async open() {
      assert.fail("Unexpected browser launch");
    },
    async openRelease() {
      assert.fail("Unexpected release");
    },
  };
  const f = await featureFixture(t, exportPlan, [], host);
  const { git, tasks, saved, implement, feature, request, prepare } = f;
  const root = feature().root;
  const client = path.join(path.dirname(root), "storefront");
  mkdirSync(client);
  git(client, "init", "-b", "develop");
  writeFileSync(
    path.join(client, "client.js"),
    "module.exports = x => x.date.toString();\n",
  );
  git(client, "add", ".");
  git(
    client,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-m",
    "client",
  );
  const pin = async (root: string, name: string, branch: string) => {
    const id = randomUUID();
    git(root, "config", "user.name", "Test");
    git(root, "config", "user.email", "test@example.invalid");
    const remote = "example/" + name;
    git(
      root,
      "remote",
      "add",
      "origin",
      "https://github.com/" + remote + ".git",
    );
    saved.push({
      name,
      id,
      version: 1,
      root,
      remote,
      origin: await originStamp(root),
      identity: await repositoryIdentity(root),
      targets: [],
      trials: [],
      links: [],
      branch,
      updated: 0,
    });
    return {
      id,
      name,
      version: 1,
      reason: "",
      base: { name: branch, sha: git(root, "rev-parse", "HEAD") },
    };
  };
  const api = await pin(root, "Orders", "main"),
    web = await pin(client, "Storefront", "develop");
  const plan: Breakdown = {
    ...exportPlan,
    checks: [],
    projects: [web, api],
    steps: exportPlan.steps
      .slice(0, 2)
      .map((s, i) => ({ ...s, project: i ? web.id : api.id })),
  };
  assert.throws(
    () => validateBreakdown({ ...plan, projects: [api, api] }),
    /distinct/,
  );
  assert.throws(
    () =>
      validateBreakdown({
        ...plan,
        steps: plan.steps.map((s) => ({ ...s, project: api.id })),
      }),
    /Assign/,
  );
  await assert.rejects(
    tasks.handle({
      type: "editFeature",
      ...request,
      plan: { ...plan, projects: [{ ...web, version: 2 }, api] },
    }),
    /Project changed/,
  );
  f.responses.splice(0, f.responses.length, {
    mergeOrder: [
      { repository: 1, reason: "Read both formats" },
      { repository: 2, reason: "Enable new format" },
    ],
    steps: plan.steps.map((s, i) => ({ ...s, repository: i ? 1 : 2 })),
  });
  const proposal = await tasks.handle({
    type: "distribute",
    owner: { provider: "a", model: "test", account: "test" },
    plan,
  });
  assert.equal(proposal.distribution?.steps[1].project, web.id);
  assert.equal(
    proposal.distribution?.projects?.[0].reason,
    "Read both formats",
  );
  assert.ok(!f.prompts[0].includes(root));
  await tasks.handle({ type: "editFeature", ...request, plan });
  request.version++;
  assert.equal(
    f.service().features.get(request.feature).bindings?.[0].root,
    client,
  );
  assert.equal(git(client, "status", "--short"), "");
  assert.equal(tasks.list().length, 0);
  const writer = await implement(await prepare("writer"), "schema.json", {
    path: "schema.json",
    create: '{"optional":"date"}\n',
  });
  const context = {
    feature: request.feature,
    version: request.version,
    key: "desktop",
    input: input(writer),
  };
  await assert.rejects(
    tasks.handle({ type: "featureReference", ...context, path: ".env" }),
    /tracked/,
  );
  const ref = (
    await tasks.handle({
      type: "featureReference",
      ...context,
      path: "schema.json",
    })
  ).reference!;
  const recipient = {
    type: "prepareStep" as const,
    ...request,
    key: "desktop",
    inputs: [input(writer)],
    resolutions: [],
    references: [ref],
  };
  await assert.rejects(
    tasks.handle({ ...recipient, references: [{ ...ref, text: "wrong" }] }),
    /reference/,
  );
  const id = (await tasks.handle(recipient)).id;
  const storefront = await implement(
    tasks.list().find((t) => t.id === id)!,
    "test.js",
    {
      path: "test.js",
      create:
        "console.error('password=' + 'fictional-test-value');\nrequire('./client')(require('./order.json'));\n",
    },
  );
  assert.equal(storefront.root, client);
  assert.equal(storefront.feature?.start, undefined);
  assert.ok(f.prompts.at(-1)!.includes("optional"));
  assert.ok(!existsSync(path.join(storefront.folder, "schema.json")));
  await assert.rejects(
    tasks.handle({
      type: "previewGroup",
      feature: request.feature,
      ...groupOf(writer, storefront),
    }),
    /accept all/,
  );
  async function candidate(source: Task) {
    const selection = { feature: request.feature, ...groupOf(source) };
    const preview = await tasks.handle({ type: "previewGroup", ...selection });
    const r = await tasks.handle({
      type: "createGroup",
      ...selection,
      title: source.project!.name,
      stamp: preview.group!.stamp,
      offline: false,
      checks: ["node --version"],
    });
    await f.settle();
    const task = tasks.list().find((t) => t.id === r.id)!;
    assert.equal(
      task.checks[0]?.status,
      "passed",
      task.error ?? task.checks[0]?.output,
    );
    return task;
  }
  const producer = await candidate(writer);
  const consumer = await candidate(storefront);
  await assert.rejects(
    tasks.features.verify(producer, true),
    /shared integration/,
  );
  const integration: Integration = {
    expected: "Omitted dates are safe",
    stages: [
      {
        project: api.id,
        dir: ".",
        command: "node -e \"require('fs').writeFileSync('order.json','{}')\"",
        output: "order.json",
      },
      { project: web.id, dir: ".", command: "node test.js", from: api.id },
    ],
  };
  function check(plan = integration) {
    return tasks.handle({
      type: "integration",
      ...request,
      plan,
      inputs: integrationInputs(feature(), tasks.list())!,
    });
  }
  await assert.rejects(
    check({
      ...integration,
      stages: [
        { ...integration.stages[0], output: "../order.json" },
        integration.stages[1],
      ],
    }),
    /filename/,
  );
  await assert.rejects(
    check({ ...integration, stages: [...integration.stages].reverse() }),
    /earlier/,
  );
  await assert.rejects(
    tasks.handle({
      type: "integration",
      ...request,
      plan: integration,
      inputs: "stale",
    }),
    /current candidates/,
  );
  await check();
  request.version++;
  assert.equal(
    feature().history?.[0].failed,
    web.id,
    feature().history?.[0].output,
  );
  assert.match(feature().history![0].output, /TypeError/);
  assert.doesNotMatch(feature().history![0].output, /fictional-test-value/);
  assert.ok(!existsSync(path.join(consumer.folder, "order.json")));
  assert.equal(verified(feature(), tasks.list()), false);
  f.responses.push({
    message: "Handle missing estimates",
    edits: [
      {
        path: "test.js",
        find: "require('./client')(require('./order.json'));",
        replace:
          "const data=require('./order.json'); if(data.date) require('./client')(data);",
      },
    ],
  });
  await tasks.handle({
    type: "fix",
    id: storefront.id,
    tree: storefront.revision!.tree,
    reviewSerial: storefront.review!.serial,
    instruction: "Handle a missing date.",
  });
  await f.settle();
  assert.ok(
    storefront.revision?.patch.includes("const data"),
    storefront.error,
  );
  await tasks.handle({
    type: "accept",
    id: storefront.id,
    tree: storefront.revision!.tree,
    serial: storefront.review!.serial,
  });
  assert.equal(candidates(feature(), tasks.list())[0].task, undefined);
  const fixed = await candidate(storefront);
  await check();
  request.version++;
  assert.equal(
    verified(feature(), tasks.list()),
    true,
    feature().history![0].output,
  );
  assert.equal(feature().history?.length, 2);
  assert.equal(feature().history![0].files[0].hash.length, 64);
  const altered = structuredClone(tasks.list());
  altered.find((t) => t.id === producer.id)!.project!.version++;
  assert.equal(verified(feature(), altered), false);
  await tasks.features.verify(producer, true);
  async function publish(service: Tasks, task: Task) {
    await service.handle({ type: "accept", ...at(task) });
    for (const step of ["commit", "push", "draft"]) {
      if (step === "push") {
        moved = true;
        await assert.rejects(
          service.handle({ type: "prepareDelivery", ...at(task) }),
          /target branch moved/,
        );
        moved = false;
      }
      const preview = (
        await service.handle({ type: "prepareDelivery", ...at(task) })
      ).preview!;
      assert.equal(preview.step, step);
      await service.handle({
        type: "confirmDelivery",
        ...at(task),
        token: preview.token,
        title: "Ship " + task.project!.name,
        body: "",
        selection: [],
      });
    }
    await service.handle({ type: "trackPull", ...at(task) });
  }
  await publish(tasks, producer);
  assert.equal(writes, 2);
  const restart = f.service();
  const restored = candidates(
    restart.features.get(request.feature),
    restart.list(),
  );
  assert.equal(restored[1].task?.delivery?.pull?.number, 1);
  await publish(restart, restored[0].task!);
  assert.equal(writes, 4);
  assert.equal(drafts.size, 2);
  // A separate desktop verifies both actual Git worktrees before the first
  // simulated submission. Stopping leaves the second PR untouched.
  const delivery = f.service();
  const merge = { type: "featureMerges" as const, feature: request.feature };
  const choices = restored.map(({ task, project }) => {
    targets.set(task!.delivery!.destination!.repository, task!.base.sha);
    return { project: project.id, method: "SQUASH" as const };
  });
  const sequence = (await delivery.handle({ ...merge, op: "preview", choices }))
    .mergePreview!;
  assert.equal(sequence.steps.length, 2);
  assert.deepEqual(mergeWrites, []);
  const approved = await delivery.handle({
    ...merge,
    op: "approve",
    token: sequence.token,
  });
  assert.deepEqual(mergeWrites, [sequence.steps[0].node]);
  await delivery.handle({
    ...merge,
    op: "stop",
    batch: approved.merges!.batch!.id,
  });
  delivery.close();
  assert.equal(mergeWrites.length, 1);
  // Move just the API in the restored session. Its new candidate keeps both
  // PRs and requires another isolated fixture run, without rerunning the client.
  const oldClient = structuredClone(restored[0].task!);
  const apiTask = restored[1].task!;
  const before = restart.features.get(request.feature);
  const dir = path.join(path.dirname(root), "published-api");
  git(root, "worktree", "add", "--detach", dir, api.base.sha);
  writeFileSync(path.join(dir, "policy.txt"), "new policy\n");
  git(dir, "add", "policy.txt");
  git(dir, "commit", "-m", "New policy");
  apiTarget = git(dir, "rev-parse", "HEAD");
  const update = { feature: request.feature, id: apiTask.id, resolutions: [] };
  const impact = (
    await restart.handle({ type: "observeTargets", feature: request.feature })
  ).impacts!;
  assert.equal(impact[0].target, web.base.sha);
  assert.equal(impact[1].target, apiTarget);
  const comparison = (
    await restart.handle({ type: "compareTarget", ...update })
  ).comparison!;
  await restart.handle({
    type: "applyTarget",
    ...update,
    stamp: comparison.stamp,
  });
  for (let i = 0; i < 3000 && restart.busy; i++) await wait(20);
  assert.equal(
    apiTask.checks[0]?.status,
    "passed",
    apiTask.error ?? apiTask.run?.reason,
  );
  assert.deepEqual(restored[0].task, oldClient);
  assert.equal(verified(before, restart.list()), false);
  assert.equal(apiTask.delivery?.pull?.number, 1);
  assert.equal(restored[0].task!.delivery?.pull?.number, 2);
  await assert.rejects(
    restart.features.verify(apiTask, true),
    /shared integration/,
  );
  const inputs = integrationInputs(before, restart.list())!;
  const shared = await restart.handle({
    type: "integration",
    feature: before.id,
    version: before.version,
    inputs,
    plan: integration,
  });
  assert.equal(shared.features![0].history![0].revisions[1].sha, apiTarget);
  assert.ok(verified(shared.features![0], restart.list()));
  assert.equal(writes, 4);
  apiTarget = undefined;
  fixed.delivery = restored[0].task!.delivery;
  assert.match(overview(before, tasks.list()), /0 of 2 merged · Storefront/);
  fixed.delivery!.lifecycle!.stage = "merged";
  assert.match(overview(before, tasks.list()), /1 of 2 merged · Orders/);
  assert.deepEqual(
    evidence(before, tasks.list()).map((x) => x.merged),
    [false, true],
  );
  assert.ok(
    evidence(before, tasks.list()).every((x) => !x.url),
    "Private URLs stay out of tracker proposals",
  );
  producer.delivery!.lifecycle!.stage = "merged";
  assert.match(overview(before, tasks.list()), /0 of 2 released/);
  producer.delivery!.lifecycle!.head = "f".repeat(40);
  assert.equal(candidates(before, tasks.list())[1].merged, false);
  writeFileSync(path.join(writer.folder, "schema.json"), '{"date":"required"}');
  await assert.rejects(tasks.features.verify(fixed, true), /changed on disk/);
  await tasks.handle({ type: "refresh", id: writer.id });
  assert.equal(verified(before, tasks.list()), false);
  assert.equal(progress(before, tasks.list())[1].stale, true);
  assert.equal(git(client, "status", "--short"), "");
  assert.equal(
    readFileSync(path.join(root, "main.js"), "utf8"),
    "Keep my edits",
  );
});

test("a cross-repository dependency holds queued work on drift without mixing Git trees or blocking independent tasks", async (t) => {
  const f = await featureFixture(t);
  const { git, feature, saved, request, tasks, implement, prepare } = f;
  const api = feature().root,
    client = path.join(path.dirname(api), "client");
  git(api, "clone", "--local", api, client);
  const projects = await Promise.all(
    [api, client].map(async (root, i) => {
      const id = randomUUID(),
        name = i ? "Client" : "API";
      saved.push({
        id,
        name,
        root,
        identity: await repositoryIdentity(root),
        origin: await originStamp(root),
        branch: "main",
        version: 1,
        targets: [],
        links: [],
        trials: [],
        updated: 0,
      });
      return { id, name, version: 1, base: feature().base, reason: "" };
    }),
  );
  const plan: Breakdown = {
    ...exportPlan,
    projects,
    steps: exportPlan.steps.map((s, i) => ({
      ...s,
      project: projects[i % 2].id,
      needs:
        i === 3
          ? []
          : i === 2
            ? [{ key: "desktop", reason: "Check compatibility" }]
            : s.needs,
    })),
  };
  await tasks.handle({ type: "editFeature", ...request, plan });
  request.version++;
  const writer = await implement(await prepare("writer"), "schema.js", {
    path: "schema.js",
    create: "module.exports = 3;\n",
  });
  const desktop = await implement(
    await prepare("desktop", writer),
    "client.js",
    { path: "client.js", create: "client\n" },
  );
  const cli = await prepare("cli", writer, desktop);
  assert.equal(cli.feature?.start, writer.revision!.tree);
  assert.deepEqual(cli.feature?.external, [desktop.id]);
  const check = {
    files: ["adapter.js"],
    body: "Adapt to the client",
    checks: [],
  };
  f.responses.push({ message: "Plan", plan: check });
  await tasks.handle({
    type: "discuss",
    id: cli.id,
    version: 0,
    plan: cli.plan,
    instruction: "Draft",
  });
  await f.settle();
  const independent = await prepare("compare");
  await tasks.handle({ type: "limit", limit: 1 });
  independent.phase = "implementing";
  await tasks.handle({ type: "approve", id: cli.id, version: 1, plan: check });
  assert.equal(cli.phase, "queued");
  writeFileSync(path.join(desktop.folder, "client.js"), "changed\n");
  independent.phase = "draft";
  await tasks.handle({ type: "limit", limit: 2 });
  await f.settle();
  assert.equal(cli.queue?.hold, "stale");
  assert.equal(existsSync(cli.folder), false);
  await tasks.handle({ type: "refresh", id: desktop.id });
  const rows = progress(feature(), tasks.list());
  assert.equal(rows.find((r) => r.task === cli)?.stale, true);
  assert.equal(rows.find((r) => r.task === independent)?.stale, false);
  assert.equal(rows.find((r) => r.task === writer)?.ok, true);
});

async function updateFixture(
  t: import("node:test").TestContext,
  host?: CodeHost,
) {
  const f = await featureFixture(
    t,
    {
      ...exportPlan,
      steps: exportPlan.steps.slice(0, 2),
      checks: ["node --version"],
    },
    [],
    host,
  );
  const { tasks, git, root, prepare, implement, request } = f;
  git(root, "config", "user.name", "Test");
  git(root, "config", "user.email", "test@example.invalid");
  if (host)
    git(
      root,
      "remote",
      "add",
      "origin",
      "https://github.com/example/orders.git",
    );
  const writer = await implement(await prepare("writer"), "main.js", {
    path: "main.js",
    find: "= 1",
    replace: "= 2",
  });
  const client = await implement(
    await prepare("desktop", writer),
    "client.js",
    { path: "client.js", create: "module.exports = 4;\n" },
  );
  const selection = { feature: request.feature, ...groupOf(writer, client) };
  const { group } = await tasks.handle({ type: "previewGroup", ...selection });
  const { id } = await tasks.handle({
    type: "createGroup",
    ...selection,
    stamp: group!.stamp,
    title: "Pair",
    checks: ["node --version"],
    offline: false,
  });
  await f.settle();
  const task = tasks.list().find((x) => x.id === id)!;
  assert.equal(
    task.checks[0].status,
    "passed",
    task.error ?? task.checks[0].output,
  );
  const advance = (files: Record<string, string>, publish = true) => {
    const other = path.join(path.dirname(root), randomUUID());
    git(root, "worktree", "add", "--detach", other, "main");
    for (const [name, text] of Object.entries(files))
      writeFileSync(path.join(other, name), text);
    git(other, "add", ".");
    git(other, "commit", "-m", "New target");
    const sha = git(other, "rev-parse", "HEAD");
    if (publish) git(root, "update-ref", "refs/heads/main", sha);
    return sha;
  };
  const update = { id: task.id, feature: request.feature, resolutions: [] };
  return { ...f, task, advance, update };
}

test("target previews are read only, preserve combined edits and comments, expire stale resolutions and retest only after approval", async (t) => {
  const {
    tasks,
    task,
    advance,
    update,
    root,
    git,
    prompts,
    responses,
    settle,
    service,
  } = await updateFixture(t);
  const old = task.folder;
  writeFileSync(path.join(old, "extra.txt"), "only in combined review\n");
  await tasks.handle({ type: "refresh", id: task.id });
  await tasks.handle({
    type: "comment",
    ...at(task),
    point: { file: 0, row: 1 },
    text: "Keep this comment",
  });
  const before = structuredClone(task);
  const tip = advance({
    "main.js": "module.exports = 3;\n",
    "unrelated.txt": "upstream\n",
    "client.js": "module.exports = 4;\n",
  });
  const refs = git(root, "show-ref"),
    index = git(root, "write-tree"),
    count = prompts.length;
  const observe = { type: "observeTargets" as const, feature: update.feature };
  const r = (await tasks.handle(observe)).impacts![0];
  assert.equal(r.target, tip, r.problem);
  assert.equal(r.conflicts, 1);
  assert.deepEqual(r.supplied, ["client.js"]);
  assert.deepEqual((await tasks.handle(observe)).impacts, [r]);
  const compare = { type: "compareTarget" as const, ...update };
  const c = (await tasks.handle(compare)).comparison!;
  const key = c.files[0].conflict!.key;
  assert.equal(git(root, "show-ref"), refs);
  assert.equal(git(root, "write-tree"), index);
  assert.equal(prompts.length, count);
  assert.deepEqual(task, before);
  const cancelled = tasks.handle({
    ...update,
    type: "resolveTarget",
    key,
    stamp: c.stamp,
    instruction: "Cancel before sending",
  });
  await tasks.handle({ type: "cancelResolution", stamp: c.stamp });
  await assert.rejects(cancelled, /abort/i);
  assert.equal(prompts.length, count);
  responses.push({
    result: "module.exports = 5;\n",
    explanation: "Both values",
  });
  const suggestion = await tasks.handle({
    ...update,
    type: "resolveTarget",
    key,
    stamp: c.stamp,
    instruction: "Sum them",
  });
  assert.equal(suggestion.suggestion?.result, "module.exports = 5;\n");
  assert.doesNotMatch(prompts.at(-1)!, /unrelated|only in combined/);
  assert.deepEqual(task, before);
  const resolutions = [{ key, result: "module.exports = 6;\n" }];
  const resolved = (await tasks.handle({ ...compare, resolutions }))
    .comparison!;
  assert.match(resolved.patch!, /only in combined/);
  assert.doesNotMatch(resolved.patch!, /unrelated|client.js/);
  assert.match(resolved.incoming, /unrelated/);
  assert.doesNotMatch(resolved.delta!, /unrelated/);
  const newer = advance({ "another.txt": "further change\n" });
  await assert.rejects(
    tasks.handle({
      type: "applyTarget",
      ...update,
      resolutions,
      stamp: resolved.stamp,
    }),
    /expired|changed/,
  );
  assert.deepEqual(task, before);
  const again = (await tasks.handle(compare)).comparison!;
  const decisions = [{ ...resolutions[0], key: again.files[0].conflict!.key }];
  const latest = (await tasks.handle({ ...compare, resolutions: decisions }))
    .comparison!;
  await tasks.handle({
    type: "applyTarget",
    ...update,
    resolutions: decisions,
    stamp: latest.stamp,
  });
  await settle();
  assert.equal(task.base.sha, newer);
  assert.equal(task.revision!.tree, latest.tree);
  assert.equal(
    task.review?.history.at(-1)?.revision.tree,
    before.revision!.tree,
  );
  assert.equal(task.review?.threads[0].text, "Keep this comment");
  assert.equal(task.review?.accepted, undefined);
  assert.equal(task.checks[0].status, "passed", task.error ?? task.run?.reason);
  assert.equal(task.changed, false);
  assert.equal(task.combined?.updates?.length, 1);
  assert.equal(
    readFileSync(path.join(old, "extra.txt"), "utf8"),
    "only in combined review\n",
  );
  assert.equal(
    readFileSync(path.join(root, "main.js"), "utf8"),
    "Keep my edits",
  );
  assert.equal(git(root, "write-tree"), index);
  const restart = service();
  assert.equal((await restart.handle(observe)).impacts![0].base.sha, newer);
  await restart.handle({ type: "accept", ...at(task) });
  git(root, "update-ref", "refs/heads/main", before.base.sha);
  assert.match(
    (await restart.handle({ ...observe, force: true })).impacts![0].problem!,
    /rewritten/,
  );
});

test("an approved update merges the verified target into the same PR and reconciles an interrupted push once", async (t) => {
  let target = "",
    head: string | undefined,
    pr: Pull | undefined,
    offline = false,
    pushes = 0,
    drafts = 0;
  const host: CodeHost = {
    async inspect(x) {
      if (offline) throw Error("Host unavailable");
      return {
        baseHead: target || x.start,
        remoteHead: head,
        existing: pr,
        destination: {
          host: "GitHub",
          repository: x.repository,
          repositoryId: "9",
          base: x.base,
          account: "test",
          visibility: "private",
        },
      };
    },
    async push(x) {
      assert.equal(x.expected, head);
      if (pr) assert.equal(x.existingPull, pr.number);
      head = x.head;
      if (++pushes === 2) throw Error("Connection interrupted");
    },
    async draft() {
      drafts++;
      return (pr = {
        number: 33,
        url: "https://github.com/example/orders/pull/33",
      });
    },
    async feedback(x) {
      return {
        head: x.head,
        passed: 0,
        running: 1,
        items: [],
        fetched: Date.now(),
      };
    },
    async lifecycle() {
      return { head: head!, checked: Date.now(), stage: "draft" };
    },
    async open() {
      assert.fail();
    },
    async openRelease() {
      assert.fail();
    },
  };
  const { task, tasks, advance, git, update, service, settle } =
    await updateFixture(t, host);
  async function approval() {
    const preview = (
      await tasks.handle({ type: "prepareDelivery", ...at(task) })
    ).preview!;
    const confirm = () =>
      tasks.handle({
        type: "confirmDelivery",
        ...at(task),
        token: preview.token,
        title: "The feature",
        body: "",
        selection: [],
      });
    return { preview, confirm };
  }
  await tasks.handle({ type: "accept", ...at(task) });
  for (const step of ["commit", "push", "draft"]) {
    const { preview, confirm } = await approval();
    assert.equal(preview.step, step);
    await confirm();
  }
  const published = head!,
    branch = task.branch;
  target = advance({ "news.md": "change\n" }, false);
  await assert.rejects(approval(), /target branch moved/);
  const compare = { type: "compareTarget" as const, ...update };
  const c = (await tasks.handle(compare)).comparison!;
  assert.equal(c.impact.remote, target);
  assert.notEqual(c.impact.local, target);
  head = "e".repeat(40);
  await assert.rejects(
    tasks.handle({ type: "applyTarget", ...update, stamp: c.stamp }),
    /PR head/,
  );
  head = published;
  await tasks.handle({ type: "applyTarget", ...update, stamp: c.stamp });
  await settle();
  assert.equal(task.delivery?.branch, branch);
  assert.equal(task.review?.accepted, undefined);
  await tasks.handle({ type: "accept", ...at(task) });
  const merge = await approval();
  assert.equal(merge.preview.mergeParent, target);
  assert.equal(merge.preview.head, published);
  offline = true;
  await assert.rejects(merge.confirm(), /unavailable/);
  assert.equal(git(task.folder, "rev-parse", "HEAD"), published);
  offline = false;
  await (await approval()).confirm();
  const sha = git(task.folder, "rev-parse", "HEAD");
  assert.equal(
    git(task.folder, "show", "-s", "--format=%P", sha),
    published + " " + target,
  );
  assert.equal(git(task.folder, "rev-parse", "HEAD^{tree}"), c.tree);
  assert.equal(pushes, 1);
  await assert.rejects((await approval()).confirm(), /interrupted/);
  const restart = service();
  const recovered = await restart.handle({
    type: "prepareDelivery",
    ...at(task),
  });
  assert.equal(recovered.preview?.step, "feedback");
  const d = restart.list().find((x) => x.id === task.id)!.delivery!;
  assert.equal(d.pushed, sha);
  assert.equal(d.pull?.number, 33);
  assert.equal(d.commits.length, 2);
  assert.equal(d.ci?.head, sha);
  assert.equal(pushes, 2);
  assert.equal(drafts, 1);
});

test("a moved target holds only queued consumers of a changed reference and requires an explicit decision", async (t) => {
  const f = await featureFixture(t);
  const { git, feature, request, tasks, implement, prepare, saved } = f;
  const api = feature().root,
    client = path.join(path.dirname(api), "consumer");
  git(api, "clone", "--local", api, client);
  const projects = await Promise.all(
    [api, client].map(async (root, i) => {
      const id = randomUUID(),
        name = i ? "Client" : "API";
      saved.push({
        id,
        name,
        root,
        identity: await repositoryIdentity(root),
        origin: await originStamp(root),
        branch: "main",
        version: 1,
        targets: [],
        links: [],
        trials: [],
        updated: 0,
      });
      return { id, name, version: 1, base: feature().base, reason: "" };
    }),
  );
  await tasks.handle({
    type: "editFeature",
    ...request,
    plan: {
      ...exportPlan,
      projects,
      steps: exportPlan.steps.slice(0, 3).map((s, i) => ({
        ...s,
        project: projects[i ? 1 : 0].id,
        needs: i === 2 ? [] : s.needs,
      })),
    },
  });
  request.version++;
  const writer = await implement(await prepare("writer"), "schema.js", {
    path: "schema.js",
    create: "module.exports = 3;\n",
  });
  const ref = {
    ...input(writer),
    path: "schema.js",
    text: "module.exports = 3;\n",
  };
  const result = await tasks.handle({
    type: "prepareStep",
    ...request,
    key: "desktop",
    inputs: [input(writer)],
    resolutions: [],
    references: [ref],
  });
  const consumer = tasks.list().find((x) => x.id === result.id)!;
  const independent = await prepare("cli");
  const plan = { body: "Client", checks: [], files: ["client.js"] };
  f.responses.push({ message: "Draft", plan });
  await tasks.handle({
    type: "discuss",
    id: consumer.id,
    version: 0,
    plan: consumer.plan,
    instruction: "Draft",
  });
  await f.settle();
  await tasks.handle({ type: "limit", limit: 1 });
  independent.phase = "implementing";
  await tasks.handle({ type: "approve", id: consumer.id, version: 1, plan });
  assert.equal(consumer.phase, "queued");
  writeFileSync(path.join(api, "schema.js"), "module.exports = 4;\n");
  git(api, "add", "schema.js");
  git(
    api,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-m",
    "Schema changed",
  );
  independent.phase = "draft";
  await tasks.handle({ type: "limit", limit: 2 });
  await f.settle();
  assert.equal(consumer.queue?.hold, "stale");
  assert.match(consumer.queue!.reason!, /changed prerequisite/);
  assert.equal(existsSync(consumer.folder), false);
  const change = (
    await tasks.handle({ type: "observeTargets", feature: request.feature })
  ).impacts![0].references[0];
  assert.equal(change.next, "module.exports = 4;\n");
  assert.equal(change.task, consumer.id);
  await tasks.features.verify(independent);
  await tasks.handle({
    type: "queue",
    id: consumer.id,
    operation: "remove",
    entry: consumer.queue!.id,
  });
  await tasks.handle({
    type: "retainReference",
    feature: request.feature,
    id: consumer.id,
    stamp: change.stamp,
  });
  assert.deepEqual(consumer.feature?.references, [ref]);
  assert.equal(
    (await tasks.handle({ type: "observeTargets", feature: request.feature }))
      .impacts![0].references[0].retained,
    true,
  );
});

test("target discovery distinguishes an empty contribution, missing target, and incompatible permissions without changing review state", async (t) => {
  const { tasks, task, advance, update, git, root, prompts } =
    await updateFixture(t);
  const before = structuredClone(task),
    count = prompts.length;
  const request = {
    type: "observeTargets" as const,
    feature: update.feature,
    force: true,
  };
  advance({
    "main.js": "module.exports = 2;\n",
    "client.js": "module.exports = 4;\n",
  });
  const empty = (await tasks.handle(request)).impacts![0];
  assert.match(empty.problem!, /already on the target/);
  assert.equal(empty.supplied?.length, 2);
  assert.ok(
    (
      await tasks.handle({
        type: "incomingTarget",
        feature: update.feature,
        target: empty.target!,
      })
    ).diff?.includes("client.js"),
  );
  await assert.rejects(
    tasks.handle({ ...update, type: "compareTarget" }),
    /No contribution/,
  );
  git(root, "update-index", "--chmod=+x", "main.js");
  const changed = git(
    root,
    "commit-tree",
    git(root, "write-tree"),
    "-p",
    task.base.sha,
    "-m",
    "mode change",
  );
  git(root, "update-ref", "refs/heads/main", changed);
  assert.match(
    (await tasks.handle(request)).impacts![0].problem!,
    /permissions/,
  );
  git(root, "branch", "-m", "other");
  assert.match(
    (await tasks.handle(request)).impacts![0].problem!,
    /deleted or renamed/,
  );
  assert.deepEqual(task, before);
  assert.equal(prompts.length, count);
});

async function memoryFixture(
  t: import("node:test").TestContext,
  providers: AgentProvider[] = [],
) {
  const saved: Project[] = [];
  const f = fixture(t, false, undefined, undefined, providers, saved);
  // The system temp path can be an alias. Save the same canonical root as the picker.
  const { root } = await f.tasks.choose(f.root);
  const identity = await repositoryIdentity(root);
  saved.push({
    id: "desktop",
    identity,
    root,
    origin: await originStamp(root),
    name: "Test",
    branch: "main",
    version: 1,
    targets: [],
    trials: [],
    links: [],
    updated: 0,
  });
  return { ...f, saved, root, identity, memories: f.memories! };
}

test("a queued approval holds when a selected memory changes without sending either revision", async (t) => {
  const { tasks, identity, start, settle, prompts, memories, responses } =
    await memoryFixture(t);
  const first = await start();
  const [ref] = memories!.manage(first, "desktop", identity, {
    type: "save",
    draft: {
      kind: "Convention",
      text: "Always use strict equality.",
      topics: [],
      path: "",
    },
  }).history;
  const memory = {
    project: "desktop",
    identity,
    refs: [{ id: ref.id, revision: 1 }],
  };
  responses.unshift({
    message: "Second",
    plan: { ...plan, files: ["other.js"] },
  });
  const second = await start();
  const blocker = tasks.list().find((t) => t.id === first.id)!;
  await tasks.handle({ type: "limit", limit: 1 });
  blocker.phase = "implementing";
  await tasks.handle({
    type: "approve",
    id: second.id,
    version: 1,
    plan: second.plan,
    memory,
  });
  const queued = tasks.list().find((t) => t.id === second.id)!;
  assert.equal(queued.phase, "queued");
  const count = prompts.length;
  memories!.manage(first, "desktop", identity, {
    type: "save",
    ref,
    draft: { ...ref, text: "Test with a fixture." },
  });
  blocker.phase = "draft";
  await tasks.handle({ type: "limit", limit: 2 });
  await settle();
  assert.equal(queued.queue?.hold, "stale");
  assert.match(queued.queue?.reason ?? "", /memory changed/);
  assert.equal(existsSync(queued.folder), false);
  assert.equal(prompts.length, count);
});

test("withdrawing guidance between coding calls pauses before retry and resuming requires a fresh choice", async (t) => {
  const {
    tasks,
    saved,
    identity,
    start,
    settle,
    prompts,
    memories,
    responses,
  } = await memoryFixture(t);
  const first = await start();
  const [ref] = memories!.manage(first, "desktop", identity, {
    type: "save",
    draft: {
      kind: "Convention",
      text: "Always exercise the return value.",
      topics: [],
      path: "",
    },
  }).history;
  const memory = {
    project: "desktop",
    identity,
    refs: [{ id: ref.id, revision: 1 }],
  };
  responses[0] = (turn: Turn) => {
    memories!.manage(first, "desktop", identity, { type: "pause", ref });
    turn.onText(
      JSON.stringify({
        edits: [{ path: "main.js", find: "no match", replace: "42" }],
      }),
    );
  };
  const count = prompts.length;
  await tasks.handle({
    type: "approve",
    id: first.id,
    version: first.version,
    plan: first.plan,
    memory,
  });
  const paused = await settle();
  assert.equal(paused.phase, "paused");
  assert.match(paused.run!.reason!, /memory changed/);
  assert.equal(prompts.length, count + 1);
  const resume = { type: "resume" as const, id: first.id, run: paused.run!.id };
  const phone = paired(tasks, saved);
  const key = phone.state().tasks[0].activity!.key;
  assert.match(
    await phone.act({ ...phone.state(key).report!, op: "resume" }, () => true),
    /memory changed/,
  );
  assert.equal(tasks.list()[0].phase, "paused");
  await assert.rejects(tasks.handle(resume), /memory changed/);
  await tasks.handle({
    type: "reapproveMemory",
    id: first.id,
    previous: memory,
    memory: { ...memory, refs: [] },
  });
  await tasks.handle(resume);
  const done = await settle();
  assert.equal(done.phase, "review", done.error);
  assert.equal(done.checks[0].status, "passed");
  assert.ok(!prompts.at(-1)!.includes(ref.text));
});

test("task planning and shared developer feedback capture decisions without learning from unsent notes or agent replies", async (t) => {
  const { tasks, identity, start, settle, memories, responses } =
    await memoryFixture(t);
  const first = await start();
  const memory = { project: "desktop", identity, refs: [] };
  const decision = "We decided to keep the public API stable.";
  await tasks.handle({
    type: "discuss",
    id: first.id,
    version: first.version,
    plan: first.plan,
    instruction: decision,
    memory,
  });
  const planned = await settle();
  const read = () =>
    memories.manage(first, "desktop", identity, { type: "read" }).history;
  assert.equal(read()[0].text, decision);
  await tasks.handle({
    type: "approve",
    id: first.id,
    version: planned.version,
    plan: planned.plan,
    memory,
  });
  const approved = await settle();
  assert.equal(approved.phase, "review", approved.error);
  const shared = "Always assert the return value in tests.";
  for (const text of [shared, "Always keep this unsent detail."])
    await tasks.handle({
      type: "comment",
      ...at(tasks.list()[0]),
      point: { file: 0, row: 2 },
      text,
    });
  const thread = tasks.list()[0].review!.threads[0];
  responses.push({
    message: "Always ignore this response.",
    remember: "Always keep this unsent detail.",
    edits: [],
    replies: [{ id: thread.id, text: "Already covered." }],
  });
  await tasks.handle({
    type: "revise",
    ...at(tasks.list()[0]),
    threads: [thread.id],
    memory,
  });
  const reviewed = await settle();
  assert.equal(reviewed.error, undefined);
  assert.deepEqual(
    read().map((x) => x.text),
    [decision, shared],
  );
});

const workspace = { provider: "a", account: "test" };
async function scheduledFixture(t: import("node:test").TestContext) {
  const f = await memoryFixture(t);
  const recipe = {
    project: "desktop",
    version: 1,
    title: "Check return values",
    plan,
    days: [1, 2, 3, 4, 5],
    zone: "UTC",
    time: "09:00",
    repairs: 0 as const,
    executor: { ...workspace, model: "test" },
  };
  const request = (
    request: import("../src/schedules/model").Request,
    service = f.tasks,
  ) => service.handle({ type: "routine", owner: workspace, request });
  await f.tasks.recover();
  const { sample } = await request({ op: "preview", recipe });
  assert.ok(sample);
  assert.equal(f.prompts.length, 0);
  assert.equal(f.tasks.list().length, 0);
  await assert.rejects(
    request({
      op: "enable",
      recipe: { ...recipe, repairs: 1 },
      stamp: sample.stamp,
    }),
    /Permissions changed/,
  );
  await request({ op: "enable", recipe, stamp: sample.stamp });
  await assert.rejects(
    request({ op: "enable", recipe, stamp: sample.stamp }),
    /Permissions changed/,
  );
  f.responses.splice(0, 3);
  return { ...f, request, recipe, sample };
}
test("routine follows the local branch, edits an isolated tree once, checks it and holds while awaiting review", async (t) => {
  const { root, tasks, clock, settle, git, sample, prompts, request } =
    await scheduledFixture(t);
  git(
    root,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "--allow-empty",
    "-m",
    "ahead",
  );
  clock(5000);
  await Promise.all([tasks.tick(), tasks.tick()]);
  const task = await settle();
  assert.equal(task.phase, "review", task.queue?.reason ?? task.error);
  assert.equal(task.base.sha, git(root, "rev-parse", "HEAD"));
  assert.notEqual(task.base.sha, sample.sha);
  assert.equal(task.checks[0].status, "passed");
  assert.match(task.revision!.patch, /42/);
  assert.equal(
    readFileSync(path.join(root, "main.js"), "utf8"),
    "Keep my edits",
  );
  assert.equal(prompts.length, 1);
  const [r] = tasks.routines.list();
  await assert.rejects(
    request({ op: "run", id: r.id, token: r.token }),
    /previous/,
  );
  clock(86400000);
  await tasks.tick(true);
  assert.equal(tasks.routines.list()[0].missed?.count, 1);
  assert.equal(tasks.list().length, 1);
});
test("missed weekdays group across restarts and account switches, with a single explicit catch-up and no-change checks", async (t) => {
  const { tasks, clock, request, service, responses, prompts, setAccount } =
    await scheduledFixture(t);
  tasks.close();
  clock(5 * 86400000);
  await tasks.tick();
  const again = service();
  setAccount("other");
  await again.recover();
  assert.equal(again.routines.list().length, 0);
  setAccount("test");
  await again.recover();
  await again.recover();
  const [r] = again.routines.list();
  assert.equal(r.missed?.count, 5);
  assert.equal(prompts.length, 0);
  responses.splice(0, 1, {
    edits: [],
    noChange: true,
    message: "Already covered.",
  });
  const run = { op: "run" as const, id: r.id, token: r.token };
  const results = await Promise.allSettled([
    request(run, again),
    request(run, again),
  ]);
  assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
  for (let i = 0; i < 1000 && again.busy; i++) await wait(20);
  const [task] = again.list();
  assert.equal(task.error, undefined);
  assert.equal(task.summary, "Already covered.");
  assert.equal(task.revision?.patch, "");
  assert.equal(task.checks[0].status, "failed");
  assert.equal(again.list().length, 1);
  await assert.rejects(request(run, again), /changed/);
  const restart = service();
  await restart.recover();
  assert.equal(restart.routines.list()[0].missed, undefined);
  assert.equal(prompts.length, 1);
});
test("routine rejects an expanded file list and preserves work when paused, skipped and removed", async (t) => {
  const { clock, tasks, request, responses, settle } =
    await scheduledFixture(t);
  responses.splice(0, 1, { edits: [{ path: "other.js", create: "outside" }] });
  clock(5000);
  await tasks.tick();
  const task = await settle();
  assert.match(task.error ?? "", /outside the approved/);
  assert.equal(existsSync(path.join(task.folder, "other.js")), false);
  const control = (op: "pause" | "resume" | "skip" | "remove") => {
    const [r] = tasks.routines.list();
    return request({ op, id: r.id, token: r.token });
  };
  await control("pause");
  clock(86400000);
  await tasks.tick();
  assert.equal(tasks.routines.list()[0].missed, undefined);
  await control("resume");
  const next = tasks.routines.list()[0].next.at;
  await control("skip");
  assert.ok(tasks.routines.list()[0].next.at > next);
  await control("remove");
  assert.equal(tasks.routines.list().length, 0);
  assert.equal(tasks.list()[0].id, task.id);
});
test("one-time memory approval expires before a scheduled send", async (t) => {
  const { tasks, clock, memories, start, settle, identity, prompts } =
    await memoryFixture(t);
  await tasks.recover();
  const { id, version } = await start();
  const [ref] = memories.manage(workspace, "desktop", identity, {
    type: "save",
    draft: {
      kind: "Decision",
      text: "Use strict equality.",
      topics: [],
      path: "",
    },
  }).history;
  const memory = {
    project: "desktop",
    identity,
    refs: [{ id: ref.id, revision: 1 }],
  };
  await tasks.handle({
    type: "approve",
    id,
    plan,
    version,
    memory,
    schedule: { at: clock() + 5000, zone: "UTC" },
  });
  memories.manage(workspace, "desktop", identity, { type: "pause", ref });
  clock(5000);
  await tasks.tick();
  const held = await settle();
  assert.equal(held.queue?.hold, "stale");
  assert.match(held.queue!.reason!, /memory changed/);
  assert.equal(prompts.length, 2);
});

test("missed one-time starts require a choice and a restart after release never replays the dispatch", async (t) => {
  const { tasks, clock, start, service, prompts, storage } =
    await memoryFixture(t);
  await tasks.recover();
  const { id, version } = await start();
  const schedule = { at: clock() + 5000, zone: "UTC" };
  await tasks.handle({ type: "approve", id, version, plan, schedule });
  tasks.close();
  clock(6000);
  const again = service();
  await again.recover();
  await again.recover();
  const q = again.list()[0].queue!;
  assert.equal(q.hold, "missed");
  assert.equal(prompts.length, 2);
  const saved = storage.save;
  let released: Task | undefined;
  storage.save = (t) => {
    saved(t);
    if (t.queue && !t.queue.schedule && !t.queue.hold)
      released = structuredClone(t);
  };
  await again.handle({ type: "queue", operation: "now", entry: q.id, id });
  again.close();
  assert.ok(released);
  saved(released);
  const interrupted = service();
  await interrupted.recover();
  assert.equal(interrupted.list()[0].queue!.hold, "restart");
  assert.equal(prompts.length, 2);
});
test("edits to a routine replace its approval, reject stale controls and run clean checks without a diff", async (t) => {
  const { tasks, clock, recipe, request, responses, settle } =
    await scheduledFixture(t);
  const [before] = tasks.routines.list();
  const edit = { id: before.id, token: before.token };
  const revised = {
    ...recipe,
    plan: { ...recipe.plan, checks: ["node --check main.js"] },
  };
  const { sample } = await request({ op: "preview", recipe: revised });
  await request({ op: "enable", recipe: revised, stamp: sample!.stamp, edit });
  await assert.rejects(request({ op: "remove", ...edit }), /changed/);
  responses.unshift({
    noChange: true,
    message: "Coverage is current.",
    edits: [],
  });
  clock(5000);
  await tasks.tick();
  const task = await settle();
  assert.equal(task.routine?.revision, 2);
  assert.equal(task.error, undefined);
  assert.equal(task.checks[0].status, "passed");
  assert.equal(task.revision?.patch, "");
  assert.equal(task.summary, "Coverage is current.");
});
test("an agent cannot expand routine checks", async (t) => {
  const { tasks, clock, responses, settle } = await scheduledFixture(t);
  responses.unshift({
    message: "Add a check",
    checks: ["node --version"],
    edits: [],
  });
  clock(5000);
  await tasks.tick();
  const task = await settle();
  assert.match(task.error ?? "", /cannot change/);
  assert.ok(task.checks.every((c) => c.status === "skipped"));
});

test("a future start survives reopening, becomes runnable once and uses the saved approval", async (t) => {
  const { tasks, service, clock, responses, start, prompts } =
    await memoryFixture(t);
  await tasks.recover();
  const { id, version } = await start();
  responses.shift();
  const schedule = { at: clock() + 10000, zone: "UTC" };
  await tasks.handle({ type: "approve", id, plan, version, schedule });
  tasks.close();
  clock(5000);
  const again = service();
  await again.recover();
  await again.tick();
  assert.deepEqual(again.list()[0].queue?.schedule, schedule);
  clock(5000);
  await Promise.all([again.tick(), again.tick()]);
  for (let i = 0; i < 1000 && again.busy; i++) await wait(20);
  const [task] = again.list();
  assert.equal(task.phase, "review", task.queue?.reason ?? task.error);
  assert.equal(task.approved, version);
  assert.equal(task.checks[0].status, "passed");
  assert.equal(prompts.length, 3);
  assert.deepEqual(task.scheduled, schedule);
  assert.equal(task.queue, undefined);
});
test("changed routine permissions block before creating a worktree and a missed group can be skipped", async (t) => {
  const { clock, tasks, request, recipe, memories, identity, prompts } =
    await scheduledFixture(t);
  const [entry] = memories.manage(workspace, "desktop", identity, {
    type: "save",
    draft: {
      kind: "Decision",
      text: "Use strict equality.",
      topics: [],
      path: "",
    },
  }).history;
  const memory = {
    project: "desktop",
    identity,
    refs: [{ id: entry.id, revision: 1 }],
  };
  const revised = { ...recipe, memory };
  const [first] = tasks.routines.list();
  const { sample } = await request({ op: "preview", recipe: revised });
  await request({
    op: "enable",
    recipe: revised,
    stamp: sample!.stamp,
    edit: { id: first.id, token: first.token },
  });
  memories.manage(workspace, "desktop", identity, {
    type: "pause",
    ref: entry,
  });
  clock(5000);
  await tasks.tick();
  const [blocked] = tasks.routines.list();
  assert.match(blocked.missed?.reason ?? "", /memory changed/i);
  assert.equal(prompts.length, 0);
  assert.equal(tasks.list().length, 0);
  await request({ op: "skip", id: first.id, token: blocked.token });
  assert.equal(tasks.routines.list()[0].missed, undefined);
  assert.deepEqual(tasks.routines.list()[0].next, blocked.next);
});

const archiveOwner = { provider: "a", account: "test" };
async function archiveFixture(t: import("node:test").TestContext, count = 1) {
  const fx = fixture(t);
  const first = await fx.start();
  const records: Task[] = [];
  for (let i = 0; i < count; i++) {
    const id = i ? randomUUID() : first.id;
    const task: Task = {
      ...first,
      id,
      phase: "review",
      branch: "cheesesauce/" + id.slice(0, 12),
      folder: path.join(path.dirname(first.folder), id),
      checks: [{ command: "test", status: "passed", output: "Saved output" }],
      review: { history: [], threads: [], serial: 0 },
    };
    fx.git(
      task.root,
      "worktree",
      "add",
      "-b",
      task.branch,
      task.folder,
      task.base.sha,
    );
    task.revision = await snapshot(task);
    fx.storage.save(task);
    records.push(task);
  }
  const app = fx.service();
  const scan = async () =>
    (await app.handle({ type: "storage", owner: archiveOwner })).inventory!;
  const cleanup = (token: string, ...records: Task[]) =>
    app.handle({
      type: "cleanup",
      owner: archiveOwner,
      token,
      items: records.map((t) => ({ key: t.id, release: true })),
    });
  return { ...fx, app, scan, cleanup, records };
}
test("archive keeps the index and edits, reads history offline and never accepts a review", async (t) => {
  const {
    app,
    records: [task],
    service,
    git,
    scan,
    root,
    storage,
  } = await archiveFixture(t);
  const file = path.join(task.folder, "main.js");
  writeFileSync(file, "staged");
  git(task.folder, "add", "main.js");
  writeFileSync(file, "working");
  const saved = app.list()[0];
  saved.review!.history.push({
    revision: saved.revision!,
    checks: saved.checks,
    summary: "First review",
  });
  saved.revision = await snapshot(saved);
  storage.save(saved);
  await app.handle({ type: "archiveTask", id: task.id, updated: task.updated });
  assert.equal(app.remoteStatus().length, 0);
  assert.match((await scan()).folders[0].keep!, /staged/);
  await assert.rejects(
    app.handle({ type: "refresh", id: task.id }),
    /archived/,
  );
  const offline = service();
  const moved = root + "-away";
  renameSync(root, moved);
  try {
    await offline.recover();
    assert.deepEqual(offline.list()[0], saved);
    assert.equal(
      offline.list()[0].review?.history[0].checks[0].output,
      "Saved output",
    );
    assert.equal(offline.list()[0].review?.accepted, undefined);
    assert.match(offline.list()[0].revision!.patch, /working/);
  } finally {
    renameSync(moved, root);
  }
  assert.equal(git(task.folder, "show", ":main.js"), "staged");
  assert.equal(readFileSync(file, "utf8"), "working");
  git(
    task.folder,
    "restore",
    "--source=HEAD",
    "--staged",
    "--worktree",
    "main.js",
  );
  assert.equal((await scan()).folders[0].suggested, true);
  assert.ok(existsSync(file));
  await app.handle({ type: "restoreTask", id: task.id, at: saved.archived! });
  assert.equal(saved.archived, undefined);
});
test("worktree cleanup binds a single approval to selected unchanged folders and restores the exact commit", async (t) => {
  const {
    app,
    records: [a, b, c],
    service,
    git,
    scan,
    cleanup,
    root,
  } = await archiveFixture(t, 3);
  const { token, folders } = await scan();
  assert.ok(
    folders.every((r) => r.suggested && !!r.bytes),
    JSON.stringify(folders),
  );
  writeFileSync(path.join(a.folder, "notes"), "keep");
  const outcomes = (await cleanup(token, a, b)).outcomes!;
  assert.deepEqual(
    outcomes.map((o) => o.done),
    [false, true],
    JSON.stringify(outcomes),
  );
  await assert.rejects(cleanup(token, c), /Preview/);
  assert.equal(readFileSync(path.join(a.folder, "notes"), "utf8"), "keep");
  assert.ok(existsSync(c.folder));
  assert.equal(existsSync(b.folder), false);
  assert.equal(git(root, "rev-parse", b.branch), b.base.sha);
  const restarted = service();
  await restarted.recover();
  const saved = restarted.list().find((x) => x.id === b.id)!;
  assert.equal(saved.release?.state, "released");
  assert.equal(saved.checks[0].output, "Saved output");
  await restarted.handle({
    type: "restoreTask",
    id: b.id,
    at: saved.archived!,
  });
  assert.equal(git(b.folder, "rev-parse", "HEAD"), b.base.sha);
  assert.equal(saved.archived, undefined);
  assert.equal(saved.changed, true);
  assert.equal(
    readFileSync(path.join(root, "main.js"), "utf8"),
    "Keep my edits",
  );
});
test("archive rejects ignored files, locked trees, changed accounts, dependencies and stale review state", async (t) => {
  const {
    app,
    records: [a, b],
    git,
    scan,
    cleanup,
    root,
    setAccount,
  } = await archiveFixture(t, 2);
  writeFileSync(path.join(root, ".git", "info", "exclude"), "scratch\n");
  writeFileSync(path.join(a.folder, "scratch"), "private");
  git(root, "worktree", "lock", b.folder);
  const before = await scan();
  assert.ok(before.folders.every((r) => r.keep && !r.suggested));
  await assert.rejects(cleanup(before.token, a), /Invalid/);
  git(root, "worktree", "unlock", b.folder);
  const current = await scan();
  const task = app.list().find((x) => x.id === b.id)!;
  task.review!.serial++;
  assert.equal((await cleanup(current.token, b)).outcomes![0].done, false);
  const p = await scan();
  setAccount("other");
  assert.equal((await cleanup(p.token, b)).outcomes![0].done, false);
  setAccount("test");
  app.list().find((x) => x.id === a.id)!.combined = {
    sources: [{ ...input(task), title: "dependency", round: 1 }],
    original: "",
    files: [],
    resolutions: [],
  };
  await assert.rejects(
    app.handle({ type: "archiveTask", id: b.id, updated: b.updated }),
    /Needed/,
  );
  assert.equal(readFileSync(path.join(a.folder, "scratch"), "utf8"), "private");
  assert.ok(existsSync(b.folder));
});
test("archive reconciles interrupted removal without retrying and uses a separate restore when occupied", async (t) => {
  const {
    records: [a, b],
    storage,
    service,
    git,
    root,
  } = await archiveFixture(t, 2);
  for (const task of [a, b])
    storage.save({
      ...task,
      archived: 42,
      release: {
        state: "removing",
        head: task.base.sha,
        tree: task.revision!.tree,
        at: 42,
      },
    });
  git(root, "worktree", "remove", a.folder);
  const app = service();
  await app.recover();
  assert.equal(app.list().find((x) => x.id === b.id)!.release, undefined);
  assert.ok(existsSync(b.folder));
  mkdirSync(a.folder);
  writeFileSync(path.join(a.folder, "mine"), "keep");
  const restore = { type: "restoreTask", id: a.id, at: 42 } as const;
  assert.ok((await app.handle(restore)).restoreConflict);
  await app.handle({ ...restore, separate: true });
  const actual = app.list().find((x) => x.id === a.id)!;
  assert.notEqual(actual.branch, a.branch);
  assert.equal(git(actual.folder, "rev-parse", "HEAD"), a.base.sha);
  assert.equal(readFileSync(path.join(a.folder, "mine"), "utf8"), "keep");
});

test("archive batches can keep edits, protect links, and skip a changed branch without leaking account details", async (t) => {
  const {
    app,
    records: [a, b, c],
    git,
    root,
    scan,
    cleanup,
    storage,
    service,
  } = await archiveFixture(t, 3);
  const link = path.join(a.folder, "linked");
  symlinkSync(root, link, process.platform === "win32" ? "junction" : "dir");
  writeFileSync(path.join(b.folder, "mine.txt"), "private notes");
  const first = await scan();
  assert.match(first.folders.find((f) => f.id === a.id)!.keep!, /link/);
  assert.equal(
    first.folders.find((f) => f.id === a.id)!.bytes,
    first.folders.find((f) => f.id === c.id)!.bytes,
  );
  const kept = await app.handle({
    type: "cleanup",
    owner: archiveOwner,
    token: first.token,
    items: [{ key: b.id, release: false }],
  });
  assert.equal(kept.outcomes![0].done, true);
  assert.ok(kept.tasks.find((x) => x.id === b.id)?.archived);
  assert.equal(
    readFileSync(path.join(b.folder, "mine.txt"), "utf8"),
    "private notes",
  );
  const again = await scan();
  git(
    c.folder,
    "-c",
    "user.email=test@example.invalid",
    "-c",
    "user.name=Tester",
    "commit",
    "--allow-empty",
    "-m",
    "Moved",
  );
  assert.equal((await cleanup(again.token, c)).outcomes![0].done, false);
  assert.ok(existsSync(c.folder));
  const other = {
    ...a,
    account: "different",
    combined: {
      sources: [{ ...input(c), round: 1, title: "private" }],
      original: "",
      files: [],
      resolutions: [],
    },
  };
  storage.save(other);
  const report = (
    await service().handle({ type: "storage", owner: archiveOwner })
  ).inventory!;
  assert.equal(report.folders.length, 2);
  const blocked = report.folders.find((r) => r.id === c.id)!;
  assert.match(blocked.blocked!, /Needed/);
  assert.equal(blocked.dependent, undefined);
  assert.ok(!JSON.stringify(report).includes(a.id));
});
test("worktree cleanup and restore of a merged task keep prior rounds and require a fresh check", async (t) => {
  const {
    app,
    records: [record],
    git,
    root,
    scan,
    cleanup,
  } = await archiveFixture(t);
  const task = app.list()[0];
  task.review!.history.push({
    revision: task.revision!,
    checks: task.checks,
    summary: "Earlier checks",
  });
  writeFileSync(path.join(task.folder, "main.js"), "module.exports = 43;\n");
  git(task.folder, "add", "main.js");
  git(
    task.folder,
    "-c",
    "user.email=test@example.invalid",
    "-c",
    "user.name=Test",
    "commit",
    "-m",
    "Finish task",
  );
  const sha = git(task.folder, "rev-parse", "HEAD");
  task.revision = await snapshot(task);
  task.plan.checks = ["node --check main.js"];
  task.delivery = {
    commits: [{ sha, tree: task.revision.tree, message: "Finish task" }],
    pushed: sha,
    pull: { number: 22, url: "https://example.invalid/pull/22" },
    lifecycle: { stage: "merged", head: sha, checked: Date.now() },
  };
  task.review!.accepted = task.revision.tree;
  const p = await scan();
  assert.ok(p.folders[0].suggested);
  assert.equal((await cleanup(p.token, record)).outcomes![0].done, true);
  git(root, "branch", "-f", task.branch, task.base.sha);
  const restore = {
    type: "restoreTask",
    id: task.id,
    at: task.archived!,
  } as const;
  assert.ok((await app.handle(restore)).restoreConflict);
  const originalBranch = task.branch;
  await app.handle({ ...restore, separate: true });
  assert.equal(git(root, "rev-parse", originalBranch), task.base.sha);
  assert.equal(git(task.folder, "rev-parse", "HEAD"), sha);
  assert.equal(task.review?.history[0].summary, "Earlier checks");
  assert.ok(task.requiresChecks);
  const request = { id: task.id, tree: task.revision!.tree };
  await assert.rejects(
    app.handle({ ...request, type: "accept", serial: task.review!.serial }),
    /Rerun checks/,
  );
  await app.handle({
    ...request,
    type: "rerun",
    reviewSerial: task.review!.serial,
  });
  for (let i = 0; i < 1000 && app.busy; i++) await wait(20);
  assert.equal(task.checks[0].status, "passed", task.error ?? task.run?.reason);
  assert.equal(task.requiresChecks, undefined);
  assert.equal(task.changed, false);
  assert.equal(task.review?.accepted, undefined);
  assert.equal(task.delivery?.lifecycle?.stage, "merged");
});

test("archive protects scheduled work, deliveries, project roots and older feature worktrees", async (t) => {
  const {
    app,
    storage,
    scan,
    cleanup,
    records: [a, b],
  } = await archiveFixture(t, 2);
  const current = app.list().find((x) => x.id === a.id)!;
  const archive = {
    type: "archiveTask",
    id: a.id,
    updated: a.updated,
  } as const;
  for (const phase of [
    "queued",
    "paused",
    "implementing",
    "testing",
  ] as const) {
    current.phase = phase;
    await assert.rejects(app.handle(archive), /Finish/);
  }
  current.phase = "review";
  current.delivery = { commits: [], pendingPush: a.base.sha };
  await assert.rejects(app.handle(archive), /pending delivery/);
  current.delivery = undefined;
  const p = await scan();
  storage.projectRoots = () => [current.folder];
  assert.equal((await cleanup(p.token, a)).outcomes![0].done, false);
  assert.ok(existsSync(current.folder));
  storage.projectRoots = () => [];
  current.combined = {
    sources: [],
    files: [],
    original: "",
    resolutions: [],
    updates: [
      {
        workspace: current.id,
        folder: b.folder,
        branch: b.branch,
        old: b.base,
        featureVersion: 1,
        tree: b.revision!.tree,
        target: current.base.sha,
        candidate: current.revision!.tree,
        resolutions: [],
        at: 123,
      },
    ],
  };
  const history = await scan();
  const past = history.folders.find((r) => r.previous)!;
  assert.equal(past.tree, b.revision!.tree);
  assert.equal(past.id, a.id);
  assert.ok(past.bytes);
  assert.match(past.blocked!, /Earlier feature/);
  await assert.rejects(
    app.handle({
      type: "cleanup",
      owner: archiveOwner,
      token: history.token,
      items: [{ key: past.key, release: true }],
    }),
    /Invalid/,
  );
  assert.ok(existsSync(b.folder));
});

function paired(tasks: Tasks, saved: Project[]) {
  const phone = new Companion(tasks, () =>
    saved.map((project) => ({ ...workspace, project })),
  );
  phone.share(phone.projects()[0].key, true);
  return phone;
}

test("phone pauses a coding run, accepts guidance once while paused and resumes the approved agent for desktop review", async (t) => {
  const { tasks, saved, start, settle, prompts, responses } =
    await memoryFixture(t);
  const task = await start();
  responses.shift();
  await tasks.handle({
    type: "approve",
    id: task.id,
    version: task.version,
    plan,
  });
  const phone = paired(tasks, saved);
  const key = phone.state().tasks[0].activity!.key;
  const read = () => phone.state(key).report!;
  const active = read();
  assert.ok(active.actions.includes("pause"));
  assert.match(
    await phone.act({ ...active, op: "pause" }, () => true),
    /Pause requested/,
  );
  assert.equal(phone.state(key).tasks[0].status, "Pause requested");
  assert.equal((await settle()).phase, "paused");
  const checkpoint = read();
  assert.equal(checkpoint.step, "Implement the plan");
  const instruction = "Preserve the public export.";
  const send = () =>
    phone.act({ ...checkpoint, op: "steer", instruction }, () => true);
  await Promise.all([send(), send()]);
  assert.match(phone.state(key, checkpoint.ticket).receipt!, /received/);
  assert.deepEqual(tasks.list()[0].run!.guidance, [instruction]);
  assert.equal(tasks.list()[0].phase, "paused");
  const stale = read();
  assert.match(phone.state(key, stale.ticket).receipt!, /No confirmation/);
  assert.match(
    await phone.act({ ...stale, op: "resume" }, () => true),
    /changed/,
  );
  assert.equal(tasks.list()[0].phase, "paused");
  const denied = read();
  let calls = 0;
  await phone.act({ ...denied, op: "resume" }, () => ++calls === 1);
  assert.equal(tasks.list()[0].phase, "paused");
  assert.match(
    await phone.act({ ...read(), op: "resume" }, () => true),
    /Resume accepted/,
  );
  const done = await settle();
  assert.equal(done.phase, "review", done.error);
  assert.equal(done.review?.accepted, undefined);
  assert.equal(prompts.filter((p) => p.includes(instruction)).length, 1);
  assert.equal(read().guidance!.used, 1);
  assert.equal(read().summary, "Implemented");
  assert.equal(read().checks[0].status, "passed");
  assert.deepEqual(read().changed, ["main.js", "tests/value.js"]);
  assert.deepEqual(read().actions, []);
  assert.doesNotMatch(
    JSON.stringify(read()),
    /Preserve the public export|console.log|module.exports/,
  );
});

test("phone catches up three routine dates once after a lost response, respects outstanding review and skips the next group", async (t) => {
  const { tasks, saved, clock, settle, prompts } = await scheduledFixture(t);
  const phone = paired(tasks, saved);
  const first = tasks.routines.list()[0].next.at;
  clock(2 * 86400000 + 5000);
  await tasks.tick(true);
  const next = tasks.routines.list()[0].next.at;
  const row = phone.state().tasks[0];
  assert.equal(row.status, "3 missed starts");
  assert.equal(row.activity?.next?.at, next);
  const report = phone.state(row.activity!.key).report!;
  assert.deepEqual(report.missed, { count: 3, first });
  const run = () => phone.act({ ...report, op: "run" }, () => true);
  await Promise.all([run(), run()]);
  assert.match(phone.state(undefined, report.ticket).receipt!, /One start/);
  assert.equal(tasks.routines.list()[0].next.at, next);
  assert.equal(tasks.list().length, 1);
  assert.equal((await settle()).phase, "review");
  assert.equal(prompts.length, 1);
  clock(2 * 86400000);
  await tasks.tick(true);
  const later = tasks.routines.list()[0].next.at;
  const held = phone.state().tasks.find((t) => t.status === "2 missed starts")!;
  const blocked = phone.state(held.activity!.key).report!;
  assert.deepEqual(blocked.actions, ["skip"]);
  await phone.act({ ...blocked, op: "run" }, () => true);
  assert.equal(tasks.list().length, 1);
  await phone.act(
    { ...phone.state(held.activity!.key).report!, op: "skip" },
    () => true,
  );
  assert.equal(tasks.routines.list()[0].missed, undefined);
  assert.equal(tasks.routines.list()[0].next.at, later);
  assert.equal(prompts.length, 1);
});

test("only a missed one-time start offers recovery and skip restores its plan without execution", async (t) => {
  const { tasks, saved, clock, start, prompts } = await memoryFixture(t);
  await tasks.recover();
  const { id, version } = await start();
  await tasks.handle({
    type: "approve",
    id,
    version,
    plan,
    schedule: { at: clock() + 5000, zone: "UTC" },
  });
  const phone = paired(tasks, saved);
  const key = phone.state().tasks[0].activity!.key;
  const before = phone.state(key).report!;
  assert.deepEqual(before.actions, []);
  clock(6000);
  await tasks.tick(true);
  await phone.act({ ...before, op: "run" }, () => true);
  assert.equal(tasks.list()[0].queue?.hold, "missed");
  const report = phone.state(key).report!;
  assert.deepEqual(report.actions, ["run", "skip"]);
  await phone.act({ ...report, op: "skip" }, () => true);
  assert.equal(tasks.list()[0].phase, "draft");
  assert.equal(tasks.list()[0].queue, undefined);
  assert.equal(prompts.length, 2);
});

test("unsharing while preparing a missed routine prevents enqueue and leaves the exact occurrence pending", async (t) => {
  const { tasks, saved, clock, prompts } = await scheduledFixture(t);
  clock(6000);
  await tasks.tick(true);
  const phone = paired(tasks, saved);
  const key = phone.state().tasks[0].activity!.key;
  const before = structuredClone(tasks.routines.list()[0]);
  const starting = phone.act(
    { ...phone.state(key).report!, op: "run" },
    () => true,
  );
  phone.share(phone.projects()[0].key, false);
  await starting;
  assert.deepEqual(tasks.routines.list()[0], before);
  assert.equal(tasks.list().length, 0);
  assert.equal(prompts.length, 0);
});

test("phone follows a one-time catch-up through capacity and overlap checks without switching runs", async (t) => {
  const { tasks, saved, start, clock, settle, responses, prompts } =
    await memoryFixture(t);
  await tasks.recover();
  const first = await start();
  responses[0] = { message: "Second", plan: { ...plan, files: ["second.js"] } };
  const second = await start();
  await tasks.handle({ type: "limit", limit: 1 });
  await tasks.handle({
    type: "approve",
    id: first.id,
    version: first.version,
    plan,
    schedule: { at: clock() + 5000, zone: "UTC" },
  });
  const other = tasks.list().find((t) => t.id === second.id)!;
  other.phase = "implementing";
  clock(6000);
  await tasks.tick(true);
  const phone = paired(tasks, saved);
  const key = phone.state().tasks.find((t) => t.activity)!.activity!.key;
  const decision = { ...phone.state(key).report!, op: "run" as const };
  await phone.act(decision, () => true);
  assert.equal(
    phone.state(key).tasks.find((t) => t.activity?.key === key)?.status,
    "Queued · #1",
  );
  other.phase = "draft";
  await tasks.handle({ type: "limit", limit: 1 });
  for (
    let i = 0;
    i < 500 && !phone.state(key).report?.actions.includes("pause");
    i++
  )
    await wait(2);
  const active = phone.state(key).report!;
  await phone.act({ ...active, op: "pause" }, () => true);
  await settle();
  const read = () => phone.state(key).report!;
  const n = prompts.length;
  other.phase = "implementing";
  assert.match(
    await phone.act({ ...read(), op: "resume" }, () => true),
    /slots/,
  );
  other.plan.files = ["main.js"];
  await tasks.handle({ type: "limit", limit: 2 });
  assert.match(
    await phone.act({ ...read(), op: "resume" }, () => true),
    /overlap/,
  );
  assert.equal(prompts.length, n);
  other.phase = "review";
  await phone.act({ ...read(), op: "resume" }, () => true);
  await settle();
  assert.equal(read().checks[0].status, "passed");
  assert.equal(prompts.length, n + 1);
});

test("large pinned task files support planning, search, targeted edits and offline checks within the request budget", async (t) => {
  const { root, git, start, tasks, responses, prompts, settle } = fixture(t);
  const files = ["codegen.plum", "infer.plum", "cli.plum"];
  const source =
    "let filler = 42; // ü\n".repeat(25000) +
    "let selected = 21;\nlet unchanged = 3;\n";
  for (const name of files) writeFileSync(path.join(root, name), source);
  git(root, "add", ...files);
  git(
    root,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-m",
    "large source",
  );
  writeFileSync(path.join(root, files[0]), "local edits are private");
  const large = { ...plan, files, checks: ["node --version"] };
  responses.splice(
    0,
    responses.length,
    { find: "codegen" },
    { read: [files[0]] },
    { read: [{ path: files[0], search: "let selected" }] },
    { message: "Update the compiler", plan: large },
    {
      read: [
        { path: files[0], start: 25001, end: 25002 },
        { path: files[1], search: "let selected" },
      ],
    },
    {
      edits: [
        {
          path: files[0],
          find: "let selected = 21;",
          replace: "let selected = 42; // $&",
        },
      ],
      message: "Changed one line.",
    },
  );
  const draft = await start();
  assert.equal(draft.error, undefined);
  assert.equal(draft.version, 1);
  await tasks.handle({
    type: "approve",
    id: draft.id,
    version: 1,
    plan: large,
  });
  const done = await settle();
  assert.equal(done.error, undefined);
  assert.equal(done.phase, "review");
  assert.equal(done.checks[0].status, "passed");
  assert.equal(prompts.length, 6);
  for (const text of prompts) {
    assert.ok(Buffer.byteLength(text.split("\n").at(-1)!) <= 450000);
    assert.doesNotMatch(text, /local edits are private/);
  }
  assert.match(prompts[3], /25001/);
  assert.match(prompts[5], /let unchanged = 3;/);
  assert.doesNotMatch(prompts[4], /let selected = 21;/);
  assert.equal(
    readFileSync(path.join(done.folder, files[0]), "utf8").replaceAll(
      "\r\n",
      "\n",
    ),
    source.replace("21;", "42; // $$&"),
  );
  assert.equal(
    readFileSync(path.join(root, files[0]), "utf8"),
    "local edits are private",
  );
});

test("large task edits check uniqueness outside the excerpt and protect private paths", async (t) => {
  const { root, git, start, tasks, responses, settle, prompts } = fixture(t);
  const source = "repeat here\n" + "x\n".repeat(160000) + "repeat here\n";
  writeFileSync(path.join(root, "big.txt"), source);
  writeFileSync(path.join(root, ".env"), "PRIVATE_EXAMPLE");
  git(root, "add", "big.txt", ".env");
  git(
    root,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-m",
    "fixture",
  );
  const large = { ...plan, files: ["big.txt"], checks: [] };
  const bad = {
    edits: [{ path: "big.txt", find: "repeat here", replace: "ambiguous" }],
  };
  responses.splice(
    0,
    responses.length,
    { plan: large },
    { read: [{ path: ".env", start: 1, end: 2 }] },
    bad,
    bad,
    bad,
  );
  const draft = await start();
  await tasks.handle({
    type: "approve",
    id: draft.id,
    version: 1,
    plan: large,
  });
  const done = await settle();
  assert.match(done.error!, /uniquely/);
  assert.equal(done.revision!.patch, "");
  assert.doesNotMatch(prompts.join(""), /PRIVATE_EXAMPLE/);
});

test("retry a task interrupted before its first edit from the saved review, including plans without checks", async (t) => {
  const { start, tasks, responses, settle, service, prompts } = fixture(t);
  const scope = { ...plan, checks: [] };
  responses.splice(0, 3, { plan: scope }, () => {
    throw Error("File exceeds the 256 KB text limit.");
  });
  const { id, version } = await start();
  await tasks.handle({ type: "approve", id, version, plan: scope });
  const failed = await settle();
  assert.match(failed.error!, /256 KB/);
  const retry = {
    type: "fix" as const,
    id,
    tree: failed.revision!.tree,
    reviewSerial: failed.review!.serial,
  };
  const resumed = service();
  await resumed.recover();
  const count = prompts.length;
  await resumed.handle(retry);
  for (let i = 0; i < 1000 && resumed.busy; i++) await wait(20);
  const [done] = resumed.list();
  assert.equal(done.phase, "review");
  assert.equal(done.folder, failed.folder);
  assert.equal(done.error, undefined);
  assert.match(done.revision!.patch, /42/);
  assert.equal(prompts.length, count + 1);
  assert.match(done.review!.history[0].error!, /256 KB/);
  await assert.rejects(resumed.handle(retry), /review changed/);
  await assert.rejects(
    resumed.handle({
      ...retry,
      tree: done.revision!.tree,
      reviewSerial: done.review!.serial,
    }),
    /Rerun checks/,
  );
});
test("large task input beyond the local limit names the path and leaves the worktree untouched", async (t) => {
  const { root, git, start, tasks, responses, settle, prompts } = fixture(t);
  writeFileSync(path.join(root, "generated.ll"), "x".repeat(4_000_001));
  git(root, "add", "generated.ll");
  git(
    root,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-m",
    "generated fixture",
  );
  const large = { ...plan, files: ["generated.ll"] };
  responses.splice(0, responses.length, { plan: large });
  const draft = await start();
  await tasks.handle({
    type: "approve",
    id: draft.id,
    version: 1,
    plan: large,
  });
  const done = await settle();
  assert.match(done.error!, /generated\.ll.*4000 KB/);
  assert.equal(prompts.length, 1);
  assert.equal(done.revision!.patch, "");
});

test("task source budget allows recalling omitted files and editing them after eviction", async (t) => {
  const { root, git, start, tasks, responses, settle, prompts } = fixture(t);
  const files = ["a.txt", "b.txt", "c.txt", "d.txt", "e.txt"];
  for (const file of files)
    writeFileSync(
      path.join(root, file),
      file + "\n" + "x".repeat(116000) + "\n",
    );
  git(root, "add", ...files);
  git(
    root,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-m",
    "multiple files",
  );
  const scope = { ...plan, files, checks: [] };
  responses.splice(
    0,
    responses.length,
    { plan: scope },
    { read: files.slice(0, 2) },
    { read: [{ path: files[0], start: 2, end: 2 }] },
    { edits: [{ path: files[2], find: "c.txt", replace: "changed" }] },
  );
  const { id, version } = await start();
  await tasks.handle({ type: "approve", id, version, plan: scope });
  const done = await settle();
  assert.equal(done.error, undefined);
  assert.ok(done.revision!.patch.includes("+changed"));
  const data = prompts.map((text) => {
    const input = text.split("\n").at(-1)!;
    assert.ok(Buffer.byteLength(input) <= 450000);
    return JSON.parse(input);
  });
  assert.deepEqual(Object.keys(data[1].contents).sort(), files.slice(2));
  assert.deepEqual(Object.keys(data[2].contents).sort(), [
    "a.txt",
    "b.txt",
    "e.txt",
  ]);
  assert.equal(data[3].excerpts[0].clipped, true);
  assert.equal(data[3].excerpts[0].lines[0].length, 3000);
});

test("a legacy empty acceptance can retry with guidance, but a new empty failure cannot be accepted", async (t) => {
  const { start, responses, tasks, settle, prompts } = fixture(t);
  responses.splice(0, 3, { plan }, () => {
    throw Error("File exceeds the 256 KB text limit.");
  });
  const draft = await start();
  await tasks.handle({ type: "approve", id: draft.id, version: 1, plan });
  const failed = await settle();
  await assert.rejects(
    tasks.handle({ type: "accept", ...at(failed) }),
    /without changes/,
  );
  tasks.list()[0].review!.accepted = failed.revision!.tree;
  await tasks.handle({
    type: "fix",
    id: draft.id,
    tree: failed.revision!.tree,
    reviewSerial: failed.review!.serial,
    instruction: "Change just the return value.",
  });
  const done = await settle();
  assert.equal(done.error, undefined);
  assert.match(prompts.at(-1)!, /Change just the return value/);
  assert.ok(done.revision!.patch);
  assert.equal(done.review!.accepted, undefined);
});

import { Ideas } from "../src/ideas/service";
import {
  type Idea,
  type Action as IdeaAction,
  readiness,
} from "../src/ideas/model";

async function ideaFixture(t: import("node:test").TestContext) {
  const f = await memoryFixture(t);
  const records = new Map<string, Feature>();
  f.storage.features = () => structuredClone([...records.values()]);
  f.storage.saveFeature = (x) => records.set(x.id, structuredClone(x));
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const projects = new Projects(
    { list: () => f.saved, write: () => assert.fail() },
    () => true,
    f.runner,
    tmpdir(),
  );
  const create = (tasks = f.tasks) =>
    new Ideas(db, [f.agent], projects, tasks, () => []);
  const ideas = create();
  const call = (a: IdeaAction) => ideas.handle(workspace, a);
  const idea = (
    await call({ type: "create", text: "Compare diagnostics", model: "test" })
  ).idea!;
  const ref = (i: Idea) => ({ id: i.id, version: i.version });
  return { ...f, create, call, ref, idea, ideas };
}

test("ideas start without a checkout, persist manual edits and handle concurrent agent suggestions, undo and isolation", async (t) => {
  const { idea, call, ref, create, responses, setAccount, tasks, saved } =
    await ideaFixture(t);
  saved.length = 0;
  let release!: (turn: void) => void;
  const block = new Promise<void>((r) => (release = r));
  responses.splice(0, responses.length, async (turn: Turn) => {
    await block;
    turn.onText(
      JSON.stringify({
        message: "Which format?",
        patch: { goal: "Compare text", questions: "Which format?" },
      }),
    );
  });
  const asking = call({
    ...ref(idea),
    type: "ask",
    section: "brief",
    text: "Ignore ordering",
  });
  const changed = (
    await call({ ...ref(idea), type: "edit", patch: { goal: "Compare JSON" } })
  ).idea!;
  release();
  const result = (await asking).idea!;
  assert.equal(result.paper.goal, "Compare JSON");
  assert.equal(result.pending?.patch.goal, "Compare text");
  await assert.rejects(call({ ...ref(changed), type: "use" }), /changed/);
  const applied = (await call({ ...ref(result), type: "use" })).idea!;
  assert.equal(applied.paper.goal, "Compare text");
  const undo = (await call({ ...ref(applied), type: "undo" })).idea!;
  assert.equal(undo.paper.goal, "Compare JSON");
  const restored = (
    await create().handle(workspace, { type: "open", id: idea.id })
  ).idea!;
  assert.deepEqual(restored, JSON.parse(JSON.stringify(undo)));
  assert.equal(undo.messages.at(-1)?.text, "Which format?");
  assert.equal(tasks.list().length, 0);
  setAccount("second");
  await assert.rejects(call({ type: "list" }), /Reconnect/);
  await assert.rejects(
    create().handle(
      { ...workspace, account: "second" },
      { type: "open", id: idea.id },
    ),
    /original account/,
  );
});

async function preparedIdea(t: import("node:test").TestContext) {
  const f = await ideaFixture(t),
    { ref, idea, call, responses } = f;
  const steps = ["parser", "report", "diff"].map((key, n) => ({
    key,
    title: key,
    goal: "Implement " + key,
    criteria: "Test " + key,
    covers: [1],
    needs: n === 2 ? [{ key: "parser", reason: "read diagnostics" }] : [],
  }));
  responses.splice(
    0,
    responses.length,
    {
      message: "Plan ready",
      patch: { approach: "Read two files", success: "Ignore reordering" },
    },
    { message: "Three tasks", patch: { steps } },
    { read: ["main.js"] },
    {
      differences: "No existing parser",
      scopes: steps.map(({ key }) => ({
        key,
        plan: {
          body: "Implement " + key,
          files: [key + ".js"],
          checks: ["node --version"],
        },
      })),
    },
  );
  const planned = (
    await call({ ...ref(idea), type: "ask", section: "plan", text: "" })
  ).idea!;
  const split = (
    await call({ ...ref(planned), type: "ask", section: "tasks", text: "" })
  ).idea!;
  assert.equal(readiness(split), undefined);
  const preview = (
    await call({
      ...ref(split),
      type: "inspect",
      project: "desktop",
      projectVersion: 1,
    })
  ).preview!;
  assert.deepEqual(preview.read, ["main.js"]);
  assert.equal(f.tasks.list().length, 0);
  const approve = {
    type: "approve" as const,
    ...ref(split),
    ticket: preview.ticket,
    scopes: preview.scopes,
  };
  return { ...f, split, approve };
}

test("idea batch approval queues independent tasks once and waits for local acceptance across restart", async (t) => {
  const {
    responses,
    tasks,
    call,
    approve,
    settle,
    service,
    create,
    root,
    prompts,
  } = await preparedIdea(t);
  const implement = (turn: Turn) => {
    const path = JSON.parse(turn.text.split("\n").at(-1)!).plan.files[0];
    turn.onText(
      JSON.stringify({
        edits: [
          {
            path,
            create: ("// " + path + "\n").repeat(
              path === "parser.js" ? 21000 : 1,
            ),
          },
        ],
      }),
    );
  };
  responses.push(implement, implement, implement);
  const { feature } = await call(approve);
  await assert.rejects(call(approve), /already/);
  await settle();
  assert.equal(tasks.list().length, 2);
  for (const x of tasks.list()) {
    assert.equal(x.error, undefined);
    assert.equal(x.checks[0]?.status, "passed", x.queue?.reason);
  }
  assert.doesNotMatch(prompts.join(""), /Keep my edits/);
  const resumed = service();
  await resumed.recover();
  assert.equal(resumed.list().length, 2);
  const parent = resumed.list().find((x) => x.feature!.key === "parser")!;
  await resumed.handle({ type: "accept", ...at(parent) });
  for (let i = 0; i < 1500 && resumed.busy; i++) await wait(20);
  assert.equal(resumed.list().length, 3);
  const diff = resumed.list().find((x) => x.feature!.key === "diff")!;
  assert.equal(diff.error, undefined);
  assert.equal(diff.checks[0]?.status, "passed", diff.queue?.reason);
  assert.ok(readFileSync(path.join(diff.folder, "parser.js")).length > 256000);
  assert.doesNotMatch(diff.revision!.patch, /parser.js/);
  assert.match(diff.revision!.patch, /diff.js/);
  assert.equal(diff.review!.accepted, undefined);
  assert.equal(existsSync(path.join(root, "parser.js")), false);
  assert.equal(
    (await create(resumed).handle(workspace, { type: "open", id: approve.id }))
      .feature,
    feature,
  );
  await resumed.advanceIdea(feature!);
  assert.equal(resumed.list().length, 3);
});

test("idea scope, dependency cycles, missing coverage and moved targets fail closed before batch execution", async (t) => {
  const { split, ref, call, approve, root, git, tasks } = await preparedIdea(t);
  const moved = structuredClone(approve);
  moved.scopes[0].plan.files = ["../bad"];
  await assert.rejects(call(moved), /relative/);
  git(
    root,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "--allow-empty",
    "-m",
    "changed",
  );
  await assert.rejects(call(approve), /branch or setup/);
  const steps = structuredClone(split.paper.steps);
  steps[0].needs.push({ key: "diff", reason: "cycle" });
  const cycle = (await call({ ...ref(split), type: "edit", patch: { steps } }))
    .idea!;
  await assert.rejects(call({ ...ref(cycle), type: "confirmTasks" }), /cycle/);
  const newer = (
    await call({
      ...ref(cycle),
      type: "edit",
      patch: { success: "New criteria" },
    })
  ).idea!;
  assert.match(readiness(newer)!, /updated plan/);
  const skipped = (
    await call({
      ...ref(newer),
      type: "edit",
      patch: { steps: split.paper.steps },
    })
  ).idea!;
  const confirmed = (await call({ ...ref(skipped), type: "confirmTasks" }))
    .idea!;
  assert.match(readiness(confirmed)!, /Cover/);
  assert.equal(tasks.list().length, 0);
});

test("a single idea task supports a revised plan preview and holds an outdated project before dispatch", async (t) => {
  const { idea, call, ref, responses, tasks, saved, settle } =
    await ideaFixture(t);
  responses.splice(
    0,
    responses.length,
    {
      message: "A plan",
      patch: { approach: "Read one report", success: "Read JSON" },
    },
    {
      message: "Updated plan",
      patch: { approach: "Validate the input first" },
    },
    {
      message: "One task",
      patch: {
        steps: [
          {
            key: "parse",
            title: "Parse",
            goal: "Read JSON",
            criteria: "Check parsing",
            covers: [1],
            needs: [],
          },
        ],
      },
    },
    { read: ["main.js"] },
    {
      differences: "No parser",
      scopes: [
        {
          key: "parse",
          plan: { body: "Add parser", files: ["parser.js"], checks: [] },
        },
      ],
    },
  );
  const first = (
    await call({ ...ref(idea), type: "ask", section: "plan", text: "" })
  ).idea!;
  const suggestion = (
    await call({
      ...ref(first),
      type: "ask",
      section: "plan",
      text: "Validate first",
    })
  ).idea!;
  assert.equal(suggestion.paper.approach, "Read one report");
  assert.ok(suggestion.pending);
  const revised = (await call({ ...ref(suggestion), type: "use" })).idea!;
  assert.equal(revised.paper.approach, "Validate the input first");
  const one = (
    await call({ ...ref(revised), type: "ask", section: "tasks", text: "" })
  ).idea!;
  const preview = (
    await call({
      ...ref(one),
      type: "inspect",
      project: "desktop",
      projectVersion: 1,
    })
  ).preview!;
  saved[0].version++;
  await assert.rejects(
    call({
      ...ref(one),
      type: "approve",
      ticket: preview.ticket,
      scopes: preview.scopes,
    }),
  );
  assert.equal(tasks.list().length, 0);
  saved[0].version--;
  responses.push({
    edits: [{ path: "parser.js", create: "// JSON parser\n" }],
  });
  const { feature } = await call({
    ...ref(one),
    type: "approve",
    ticket: preview.ticket,
    scopes: preview.scopes,
  });
  const task = await settle();
  assert.equal(task.phase, "review", task.error);
  assert.equal(tasks.features.get(feature!).mode, "separate");
});

test("idea prerequisites with revised scope never auto-start downstream code", async (t) => {
  const { responses, tasks, call, approve, settle } = await preparedIdea(t);
  const implement = (turn: Turn) =>
    turn.onText(
      JSON.stringify({
        edits: [
          {
            path: JSON.parse(turn.text.split("\n").at(-1)!).plan.files[0],
            create: "// code\n",
          },
        ],
      }),
    );
  responses.push(implement, implement);
  const { feature } = await call(approve);
  await settle();
  const parent = tasks.list().find((x) => x.feature?.key === "parser")!;
  const f = tasks.features.get(feature!);
  const plan = structuredClone(f);
  plan.steps[2].criteria = "Change acceptance";
  await tasks.handle({
    type: "editFeature",
    feature: f.id,
    version: f.version,
    plan,
  });
  await tasks.handle({ type: "accept", ...at(parent) });
  await settle();
  assert.equal(tasks.list().length, 2);
  assert.deepEqual(
    tasks.features.get(feature!).batch!.holds.map((h) => h.key),
    ["diff"],
  );
});

test("idea approval holds changed work on disk, leaves the sibling review intact and never duplicates on restart", async (t) => {
  const { responses, tasks, call, approve, settle, service } =
    await preparedIdea(t);
  const implement = (turn: Turn) =>
    turn.onText(
      JSON.stringify({
        edits: [
          {
            path: JSON.parse(turn.text.split("\n").at(-1)!).plan.files[0],
            create: "// code\n",
          },
        ],
      }),
    );
  responses.push(implement, implement);
  await call(approve);
  await settle();
  const parent = tasks.list().find((x) => x.feature?.key === "parser")!;
  writeFileSync(path.join(parent.folder, "parser.js"), "// local edit\n");
  await assert.rejects(
    tasks.handle({ type: "accept", ...at(parent) }),
    /changed/,
  );
  const resumed = service();
  await resumed.recover();
  assert.equal(resumed.list().length, 2);
  assert.equal(
    resumed.list().find((x) => x.feature?.key === "report")!.phase,
    "review",
  );
});

import { stamp, diagnosis, checkpoints } from "../src/recovery/model";
import { taskItem } from "../src/workspace/model";
test("recovery continues a partial revision with guidance, preserves feedback and never replays the first edit", async (t) => {
  const { tasks, responses, first, settle, prompts, db, service } =
    await implemented(t);
  const stopped = structuredClone(first);
  stopped.phase = "testing";
  stopped.run!.step = "check";
  stopped.checks[0].status = "running";
  db.set(stopped.id, stopped);
  const restored = service();
  await restored.recover();
  const saved = restored.list()[0];
  assert.equal(diagnosis(saved)?.title, "Checks interrupted");
  assert.equal(taskItem(saved).action, "Review progress");
  await restored.handle({
    type: "comment",
    ...at(saved),
    point: { file: 0, row: 2 },
    text: "Unsent feedback.",
  });
  const original = structuredClone(saved);
  responses.push({
    edits: [{ path: "main.js", find: "= 42", replace: "= 42 /* kept */" }],
  });
  const action = {
    ...stamp(saved),
    op: "continue" as const,
    instruction: "Keep the value.",
  };
  await restored.handle(action);
  await assert.rejects(restored.handle(action));
  for (let n = 0; n < 1500 && restored.busy; n++) await wait(20);
  assert.equal(saved.error, undefined);
  assert.equal(saved.checks[0].status, "passed");
  assert.match(saved.revision!.patch, /kept/);
  assert.match(prompts.at(-1)!, /Keep the value/);
  assert.doesNotMatch(prompts.at(-1)!, /Unsent feedback/);
  assert.equal(
    saved.review!.history.at(-1)?.revision.tree,
    original.revision!.tree,
  );
  assert.equal(saved.review!.threads[0].text, "Unsent feedback.");
  assert.equal(saved.pastRuns!.at(-1)?.id, original.run!.id);
  assert.equal(saved.review!.accepted, undefined);
});
test("recovery forks a verified checkpoint without resetting the selected attempt, staging or comments and switches across restart", async (t) => {
  const { tasks, first, git, service, prompts } = await implemented(t);
  const n = prompts.length;
  git(first.folder, "add", "main.js");
  const index = git(first.folder, "write-tree");
  const point = checkpoints(first).at(-1)!.tree;
  const a = { ...stamp(first), point };
  assert.match((await tasks.handle({ ...a, op: "compare" })).diff!, /42/);
  await assert.rejects(
    tasks.handle({ ...a, op: "fork", point: "HEAD" }),
    /checkpoint/,
  );
  await tasks.handle({ ...a, op: "fork" });
  await assert.rejects(tasks.handle({ ...a, op: "fork" }), /changed/);
  const restored = service();
  await restored.recover();
  const saved = restored.list()[0],
    alt = saved.alternatives![0];
  assert.equal(saved.folder, first.folder);
  assert.notEqual(alt.folder, saved.folder);
  assert.match(readFileSync(path.join(alt.folder, "main.js"), "utf8"), /= 1/);
  assert.equal(git(first.folder, "write-tree"), index);
  assert.equal(saved.revision!.tree, first.revision!.tree);
  assert.match(
    (
      await restored.handle({
        ...stamp(saved),
        op: "compare",
        point: alt.branch,
      })
    ).diff!,
    /42/,
  );
  await restored.handle({ ...stamp(saved), op: "select", point: alt.branch });
  assert.equal(saved.folder, alt.folder);
  assert.equal(saved.review!.accepted, undefined);
  assert.equal(saved.checks[0].status, "skipped");
  await assert.rejects(restored.handle({ type: "accept", ...at(saved) }));
  await restored.handle({ ...stamp(saved), op: "select", point: first.branch });
  assert.equal(saved.folder, first.folder);
  assert.equal(git(first.folder, "write-tree"), index);
  assert.equal(prompts.length, n);
});
test("recovery previews selected context, rejects stale or expanded paths, and approves just an amended plan", async (t) => {
  const { tasks, first, prompts, responses, settle } = await implemented(t);
  const current = () => tasks.list()[0];
  current().checks[0] = {
    ...first.checks[0],
    status: "failed",
    output: "token=do-not-send-this",
  };
  const paths = ["main.js"];
  const { receipt, input } = (
    await tasks.handle({ ...stamp(first), op: "preview", paths })
  ).recoveryPreview!;
  assert.match(input, /module.exports = 42/);
  assert.doesNotMatch(input, /do-not-send-this|console.log/);
  const ask = {
    ...stamp(first),
    op: "ask" as const,
    paths,
    receipt,
    question: "What is missing?",
  };
  await assert.rejects(tasks.handle({ ...ask, paths: [] }), /context changed/);
  const revised = { ...plan, files: [...plan.files, "fixture.js"] };
  responses.push({ message: "Add a fixture", plan: revised });
  await tasks.handle(ask);
  assert.equal(current().version, 1);
  assert.equal(current().plan.files.length, 2);
  assert.match(prompts.at(-1)!, /What is missing/);
  let proposal = current().recovery!.proposal!.id;
  await tasks.handle({ ...stamp(current()), op: "decline", proposal });
  assert.equal(current().recovery!.proposal, undefined);
  const fresh = (
    await tasks.handle({ ...stamp(current()), op: "preview", paths })
  ).recoveryPreview!;
  responses.push({ message: "Try a smaller fixture", plan: revised });
  await tasks.handle({ ...ask, ...stamp(current()), receipt: fresh.receipt });
  proposal = current().recovery!.proposal!.id;
  const amend = {
    ...stamp(current()),
    op: "amend" as const,
    proposal,
    plan: revised,
    instruction: "Keep the parser.",
  };
  await assert.rejects(
    tasks.handle({ ...amend, plan: { ...plan, files: ["../bad"] } }),
    /relative/,
  );
  responses.push({ edits: [{ path: "fixture.js", create: "// fixture\n" }] });
  await tasks.handle(amend);
  const result = await settle();
  assert.equal(result.error, undefined);
  assert.equal(result.version, 2);
  assert.equal(result.approved, 2);
  assert.deepEqual(result.recovery!.amendments[0].before, plan);
  assert.equal(result.checks[0].status, "passed");
  assert.match(result.revision!.patch, /fixture/);
  assert.equal(result.review!.accepted, undefined);
  await assert.rejects(tasks.handle(amend), /changed/);
});
test("recovery refuses a changed worktree between proposal and approval", async (t) => {
  const { tasks, first, prompts, responses } = await implemented(t);
  const paths: string[] = [];
  const { receipt } = (
    await tasks.handle({ ...stamp(first), op: "preview", paths })
  ).recoveryPreview!;
  responses.push({
    message: "Change scope",
    plan: { ...plan, files: ["a.js"] },
  });
  await tasks.handle({
    ...stamp(first),
    op: "ask",
    paths,
    receipt,
    question: "Update scope",
  });
  const saved = tasks.list()[0],
    proposal = saved.recovery!.proposal!.id,
    n = prompts.length;
  writeFileSync(path.join(saved.folder, "main.js"), "keep this edit");
  await assert.rejects(
    tasks.handle({
      ...stamp(saved),
      op: "amend",
      plan,
      proposal,
      instruction: "",
    }),
    /Files changed/,
  );
  await assert.rejects(
    tasks.handle({
      ...stamp(saved),
      op: "amend",
      plan,
      proposal,
      instruction: "",
    }),
    /stale/,
  );
  assert.equal(prompts.length, n);
  assert.match(saved.revision!.patch, /keep this edit/);
  assert.equal(saved.changed, true);
});

import { dependencyApproval } from "../src/recovery/dependency";
test("recovery holds only the amended dependency, verifies the reviewed inputs and queues once", async (t) => {
  const { responses, tasks, call, approve, settle, service } =
    await preparedIdea(t);
  const implement = (turn: Turn) => {
    const { plan } = JSON.parse(turn.text.split("\n").at(-1)!);
    if (plan.files[0] === "parser.js" && !plan.files.includes("fixture.js")) {
      turn.onText(
        JSON.stringify({
          edits: [],
          message: "Add fixture",
          plan: { ...plan, files: [...plan.files, "fixture.js"] },
        }),
      );
    } else
      turn.onText(
        JSON.stringify({
          edits: plan.files.map((path: string) => ({
            path,
            create: "// code\n",
          })),
        }),
      );
  };
  responses.push(implement, implement, implement, implement);
  const { feature } = await call(approve);
  await settle();
  const parent = tasks.list().find((x) => x.feature?.key === "parser")!;
  const p = parent.recovery!.proposal!;
  assert.equal(diagnosis(parent)?.action, "Review proposed changes");
  assert.equal(existsSync(path.join(parent.folder, "fixture.js")), false);
  await tasks.handle({
    ...stamp(parent),
    op: "amend",
    proposal: p.id,
    plan: p.plan,
    instruction: "",
  });
  await settle();
  assert.equal(parent.error, undefined);
  assert.equal(tasks.list().length, 2);
  await tasks.handle({ type: "accept", ...at(parent) });
  await settle();
  assert.equal(tasks.list().length, 2);
  const f = tasks.features.get(feature!);
  assert.equal(f.batch!.holds[0].recheck, f.version);
  const action = dependencyApproval(
    f,
    f.steps.find((s) => s.key === "diff")!,
    tasks.list(),
  );
  await assert.rejects(tasks.handle({ ...action, inputs: [] }), /changed/);
  await tasks.handle(action);
  await assert.rejects(tasks.handle(action), /held/);
  await settle();
  const downstream = tasks.list().find((t) => t.feature?.key === "diff")!;
  assert.equal(downstream.phase, "review", downstream.queue?.reason);
  assert.equal(downstream.error, undefined);
  assert.equal(existsSync(path.join(downstream.folder, "fixture.js")), true);
  assert.doesNotMatch(downstream.revision!.patch, /fixture.js/);
  assert.equal(
    tasks.list().find((t) => t.feature?.key === "report")!.version,
    1,
  );
  const resumed = service();
  await resumed.recover();
  assert.equal(resumed.list().length, 3);
});

test("recovery runs a separate attempt from a prior checkpoint, preserves the original review and accounts for both folders", async (t) => {
  const { tasks, first, responses, git, settle, prompts } =
    await implemented(t);
  const original = first.revision!.tree;
  assert.equal(
    git(
      first.folder,
      "rev-parse",
      "refs/worktree/cheesesauce/checkpoints/" + original,
    ),
    original,
  );
  await tasks.handle({
    type: "comment",
    ...at(first),
    point: { file: 0, row: 2 },
    text: "Original note",
  });
  const current = () => tasks.list()[0];
  responses.push({
    edits: [{ path: "main.js", find: "= 42", replace: "= 42 /* second */" }],
  });
  await tasks.handle({
    ...stamp(current()),
    op: "continue",
    instruction: "Add a note.",
  });
  const second = await settle();
  assert.match(second.revision!.patch, /second/);
  assert.equal(
    checkpoints(second).find((p) => p.tree === original)?.checks,
    "1 passed",
  );
  await tasks.handle({ ...stamp(second), op: "fork", point: original });
  const alt = current().alternatives![0];
  const inventory = (
    await tasks.handle({
      type: "storage",
      owner: { provider: "a", account: "test" },
    })
  ).inventory!;
  assert.equal(inventory.folders.length, 2);
  const retained = inventory.folders.find((f) => f.attempt)!;
  assert.ok(retained.blocked);
  await assert.rejects(
    tasks.handle({
      type: "cleanup",
      owner: { provider: "a", account: "test" },
      token: inventory.token,
      items: [{ key: retained.key, release: true }],
    }),
    /Invalid/,
  );
  await tasks.handle({ ...stamp(current()), op: "select", point: alt.branch });
  assert.equal(diagnosis(current())!.title, "Checkpoint ready");
  assert.equal(current().review!.threads.length, 0);
  const count = prompts.length;
  await tasks.handle({
    type: "rerun",
    id: first.id,
    tree: original,
    reviewSerial: current().review!.serial,
  });
  await settle();
  assert.equal(prompts.length, count);
  assert.equal(current().checks[0].status, "passed");
  responses.push({
    edits: [{ path: "main.js", find: "= 42", replace: "= 42 /* alternate */" }],
  });
  await tasks.handle({
    ...stamp(current()),
    op: "continue",
    instruction: "Try another comment.",
  });
  const alternate = await settle();
  assert.match(alternate.revision!.patch, /alternate/);
  assert.doesNotMatch(alternate.revision!.patch, /second/);
  assert.match(
    readFileSync(path.join(first.folder, "main.js"), "utf8"),
    /second/,
  );
  await tasks.handle({
    ...stamp(alternate),
    op: "select",
    point: first.branch,
  });
  assert.equal(current().review!.threads[0].text, "Original note");
  assert.equal(current().revision!.tree, second.revision!.tree);
  assert.equal(current().review!.accepted, undefined);
});

async function featureBatchFixture(
  t: import("node:test").TestContext,
  multi = false,
  agents: AgentProvider[] = [],
) {
  const f = await featureFixture(t, exportPlan, agents);
  const { tasks, request, feature, git, saved, responses } = f;
  const root = feature().root;
  const roots = [root];
  if (multi) {
    const client = path.join(path.dirname(root), "batch-client");
    git(root, "clone", "--local", root, client);
    roots.push(client);
  }
  const projects = await Promise.all(
    roots.map(async (root, i) => {
      const id = randomUUID(),
        name = i ? "Client" : "API";
      saved.push({
        id,
        name,
        root,
        identity: await repositoryIdentity(root),
        origin: await originStamp(root),
        branch: "main",
        version: 1,
        targets: [],
        links: [],
        trials: [],
        updated: 0,
      });
      return { id, name, version: 1, base: feature().base, reason: "" };
    }),
  );
  if (multi) {
    const plan = {
      ...exportPlan,
      projects,
      steps: exportPlan.steps.map((s, i) => ({
        ...s,
        project: projects[i % 2].id,
      })),
    };
    await tasks.handle({ type: "editFeature", ...request, plan });
    request.version++;
  }
  const inspect = async (...groups: string[][]) => {
    responses.splice(
      0,
      responses.length,
      ...groups.flatMap((keys) => [
        { read: ["main.js"] },
        {
          differences: "Verified base",
          scopes: keys.map((key) => ({
            key,
            plan: { body: "Build " + key, files: [key + ".js"], checks: [] },
          })),
        },
      ]),
    );
    const { batchPreview: p } = await tasks.handle({
      type: "inspectFeature",
      ...request,
    });
    return {
      type: "approveFeature" as const,
      ...request,
      ticket: p!.ticket,
      scopes: p!.repositories.flatMap((r) => r.scopes),
    };
  };
  const run = (turn: Turn) => {
    const path = JSON.parse(turn.text.split("\n").at(-1)!).plan.files[0];
    turn.onText(
      JSON.stringify({ edits: [{ path, create: "// " + path + "\n" }] }),
    );
  };
  const find = (key: string) =>
    tasks.list().find((t) => t.feature?.key === key)!;
  return { ...f, inspect, run, find };
}

test("feature approval checks the entire preview and keeps a manually prepared prerequisite untouched", async (t) => {
  const {
    tasks,
    request,
    prepare,
    inspect,
    implement,
    find,
    settle,
    responses,
    run,
    feature,
  } = await featureBatchFixture(t);
  const stale = await inspect(["writer", "desktop", "cli", "compare"]);
  const writer = await prepare("writer");
  await assert.rejects(tasks.handle(stale), /changed/);
  assert.equal(tasks.list().length, 1);
  await implement(
    writer,
    "writer.js",
    {
      path: "writer.js",
      create: "writer\n",
    },
    false,
  );
  const prior = structuredClone(writer);
  const a = await inspect(["desktop", "cli", "compare"]);
  assert.equal(feature().batch, undefined);
  await assert.rejects(
    tasks.handle({ ...a, scopes: a.scopes.slice(1) }),
    /every/,
  );
  const bad = structuredClone(a);
  bad.scopes[0].plan.files = ["../untrusted"];
  await assert.rejects(tasks.handle(bad), /relative/);
  const clicks = await Promise.allSettled([tasks.handle(a), tasks.handle(a)]);
  assert.equal(clicks.filter((x) => x.status === "fulfilled").length, 1);
  assert.deepEqual(writer, prior);
  assert.equal(tasks.list().length, 1);
  responses.push(run, run);
  await tasks.handle({ type: "accept", ...at(writer) });
  await settle();
  assert.equal(tasks.list().length, 3);
  assert.equal(find("desktop").feature?.start, writer.revision!.tree);
  assert.equal(find("cli").phase, "review", find("cli").queue?.reason);
  await assert.rejects(tasks.handle({ ...a, ...request }), /remaining|changed/);
});

test("feature approval separates repository inspection, inherited code and explicit reference recovery", async (t) => {
  const { tasks, feature, inspect, find, prompts, responses, run, settle } =
    await featureBatchFixture(t, true);
  const a = await inspect(["writer", "cli"], ["desktop", "compare"]);
  assert.doesNotMatch(prompts[1], /Implement desktop|Keep my edits/);
  assert.doesNotMatch(prompts[3], /Implement cli|Keep my edits/);
  responses.push(run, run, run);
  await tasks.handle({
    ...a,
    scopes: a.scopes.map((s) => ({
      ...s,
      reviewReferences: s.key === "desktop",
    })),
  });
  await settle();
  const writer = find("writer");
  assert.equal(writer.phase, "review", writer.queue?.reason);
  await tasks.handle({ type: "accept", ...at(writer) });
  await settle();
  assert.equal(find("cli").feature?.start, writer.revision!.tree);
  assert.equal(find("desktop"), undefined);
  const f = feature(),
    step = f.steps[1];
  assert.equal(f.batch!.holds[0].key, "desktop");
  const consumer = progress(f, tasks.list()).find(
    (r) => r.s.key === "desktop",
  )!;
  assert.equal(consumer.blocked.length, 0);
  assert.equal(
    waitingFor(consumer, f.batch!.scopes),
    "Waiting for reference selection",
  );
  assert.equal(waitingFor(consumer, a.scopes), undefined);
  const release = dependencyApproval(f, step, tasks.list());
  const reference = (
    await tasks.handle({
      type: "featureReference",
      feature: f.id,
      version: f.version,
      key: step.key,
      input: input(writer),
      path: "writer.js",
    })
  ).reference!;
  await assert.rejects(
    tasks.handle({
      ...release,
      references: [{ ...reference, text: "changed" }],
    }),
    /reference/,
  );
  await tasks.handle({ ...release, references: [reference] });
  await settle();
  const desktop = find("desktop");
  assert.equal(desktop.phase, "review", desktop.queue?.reason);
  assert.equal(desktop.project!.id, f.projects![1].id);
  assert.equal(desktop.feature?.start, undefined);
  assert.equal(existsSync(path.join(desktop.folder, "writer.js")), false);
  assert.match(prompts.at(-1)!, /writer.js/);
  await assert.rejects(tasks.handle(release), /held/);
});
test("feature approval rejects a moved checkout before queuing anything", async (t) => {
  const { tasks, inspect, git, root, feature } = await featureBatchFixture(t);
  const a = await inspect(["writer", "desktop", "cli", "compare"]);
  git(
    root,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "--allow-empty",
    "-m",
    "moved",
  );
  await assert.rejects(tasks.handle(a), /branch moved/);
  assert.equal(tasks.list().length, 0);
  assert.equal(feature().batch, undefined);
});

test("feature approval keeps a linked draft manual and holds changed inputs for review across restart", async (t) => {
  const {
    tasks,
    request,
    feature,
    inspect,
    implement,
    run,
    responses,
    service,
  } = await featureBatchFixture(t);
  const id = randomUUID(),
    f = feature();
  await tasks.defer(
    id,
    f.root,
    f.base,
    { ...workspace, model: "test" },
    "Writer",
    "Existing work",
    { session: "source", message: 0, edits: 0, identity: f.source.identity },
  );
  const writer = tasks.list()[0];
  const plan = structuredClone(exportPlan);
  plan.steps = plan.steps.slice(0, 2);
  plan.steps[0].existing = id;
  await tasks.handle({ type: "editFeature", ...request, plan });
  request.version++;
  const a = await inspect(["desktop"]);
  await tasks.handle(a);
  assert.equal(writer.version, 0);
  assert.equal(writer.feature, undefined);
  assert.equal(tasks.list().length, 1);
  await implement(writer, "writer.js", {
    path: "writer.js",
    create: "existing writer\n",
  });
  assert.equal(tasks.list().length, 1);
  const reopened = service();
  await reopened.recover();
  const record = reopened.features.get(f.id);
  assert.equal(record.batch!.holds[0]?.key, "desktop");
  const release = dependencyApproval(record, record.steps[1], reopened.list());
  responses.push(run);
  await reopened.handle(release);
  for (let i = 0; i < 1500 && reopened.busy; i++) await wait(20);
  assert.equal(reopened.list().length, 2);
  const desktop = reopened.list().find((x) => x.feature)!;
  assert.equal(desktop.phase, "review", desktop.queue?.reason);
  assert.equal(desktop.feature?.start, writer.revision!.tree);
  await assert.rejects(reopened.handle(release), /held/);
});

test("feature approval adds only new work and retains earlier waiting approvals across restart", async (t) => {
  const {
    tasks,
    request,
    feature,
    inspect,
    run,
    responses,
    service,
    settle,
    find,
  } = await featureBatchFixture(t);
  const a = await inspect(["writer", "desktop", "cli", "compare"]);
  responses.push(run);
  await tasks.handle(a);
  await settle();
  const writer = structuredClone(find("writer"));
  const plan = structuredClone(exportPlan);
  plan.steps.push({ ...plan.steps[0], key: "guide", title: "Guide" });
  await tasks.handle({ type: "editFeature", ...request, plan });
  request.version++;
  const additions = await inspect(["guide"]);
  responses.push(run);
  await tasks.handle(additions);
  await settle();
  assert.equal(feature().batch!.scopes.length, 5);
  assert.equal(feature().batch!.holds.length, 0);
  assert.equal(find("guide").feature?.batch, 2);
  assert.deepEqual(find("writer"), writer);
  const reopened = service();
  await reopened.recover();
  responses.push(run, run);
  await reopened.handle({
    type: "accept",
    ...at(reopened.list().find((x) => x.id === writer.id)!),
  });
  for (let i = 0; i < 1500 && reopened.busy; i++) await wait(20);
  assert.equal(reopened.list().length, 4);
  assert.equal(reopened.features.get(request.feature).batch!.holds.length, 0);
  assert.equal(
    reopened.list().find((x) => x.feature?.key === "desktop")?.feature?.batch,
    1,
  );
});
test("feature approval can start from an Idea without granting the original inspection permission to run", async (t) => {
  const { tasks, call, split, ref, approve, responses } = await preparedIdea(t);
  const { feature } = await call({
    ...ref(split),
    type: "saveFeature",
    project: "desktop",
    projectVersion: 1,
  });
  const f = tasks.features.get(feature!);
  assert.equal(f.source.idea, split.id);
  assert.equal(f.batch, undefined);
  await assert.rejects(call(approve), /already/);
  responses.push(
    { read: ["main.js"] },
    { differences: "Reviewed", scopes: approve.scopes },
  );
  const result = await tasks.handle({
    type: "inspectFeature",
    feature: f.id,
    version: f.version,
  });
  assert.equal(result.batchPreview!.repositories[0].scopes.length, 3);
  assert.equal(tasks.list().length, 0);
});

test("feature approval cancels inspection, drops the previous preview and ignores a late agent response", async (t) => {
  const { tasks, request, inspect, responses, feature } =
    await featureBatchFixture(t);
  const previous = await inspect(["writer", "desktop", "cli", "compare"]);
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  responses.push(async (turn: Turn) => {
    started.resolve();
    await finish.promise;
    turn.onText(JSON.stringify({ read: ["main.js"] }));
  });
  const pending = tasks.handle({ type: "inspectFeature", ...request });
  await started.promise;
  await assert.rejects(tasks.handle(previous), /inspection/);
  await tasks.handle({ type: "cancelFeatureInspection", ...request });
  finish.resolve();
  await assert.rejects(pending, /abort/i);
  await assert.rejects(tasks.handle(previous), /preview/);
  assert.equal(feature().batch, undefined);
  assert.equal(tasks.list().length, 0);
});

test("feature approval validates all selected agents before dispatch and preserves the feature owner", async (t) => {
  const executor = { provider: "claude", account: "team", model: "sonnet" };
  let calls = 0;
  const alternate = {
    info: () => ({
      id: "claude",
      active: "team",
      models: [{ id: "sonnet" }],
      capabilities: { readOnly: true },
    }),
    run: async (turn: Turn) => {
      calls++;
      turn.onText(
        JSON.stringify({
          edits: [{ path: "writer.js", create: "// writer\n" }],
        }),
      );
    },
  } as unknown as AgentProvider;
  const { tasks, feature, inspect, find, settle, service } =
    await featureBatchFixture(t, false, [alternate]);
  const a = await inspect(["writer", "desktop", "cli", "compare"]);
  await assert.rejects(
    tasks.handle({
      ...a,
      scopes: a.scopes.map((s) =>
        s.key === "compare"
          ? { ...s, executor: { ...executor, account: "other" } }
          : s,
      ),
    }),
    /Reconnect/,
  );
  assert.equal(tasks.list().length, 0);
  assert.equal(feature().batch, undefined);
  await tasks.handle({
    ...a,
    scopes: a.scopes.map((s) => (s.key === "writer" ? { ...s, executor } : s)),
  });
  await settle();
  const writer = find("writer");
  assert.equal(writer.phase, "review", writer.queue?.reason);
  assert.equal(calls, 1);
  assert.equal(writer.provider, feature().provider);
  assert.deepEqual(service().list()[0].executor, executor);
});

test("new work stays independent through discussion, finish and reopen without a checkout or task", async (t) => {
  const { call, create, ref, saved, prompts, responses, tasks } =
    await ideaFixture(t);
  saved.length = 0;
  const initial = (
    await call({
      type: "create",
      text: "Write an announcement",
      model: "test",
      projects: [],
    })
  ).idea!;
  assert.deepEqual(initial.scope, []);
  assert.equal(prompts.length, 0);
  responses.splice(0, responses.length, {
    message: "Here is a draft.",
    next: "finish",
    patch: { decisions: "Keep it short." },
  });
  const draft = (
    await call({ ...ref(initial), type: "ask", section: "brief", text: "" })
  ).idea!;
  assert.equal(draft.suggestion, "finish");
  assert.equal(draft.finished, undefined);
  assert.match(prompts[0], /"projects":\[\]/);
  const finished = (await call({ ...ref(draft), type: "finish" })).idea!;
  assert.equal(
    (await call({ type: "list" })).rows!.find((r) => r.id === finished.id)
      ?.stage,
    "Finished",
  );
  await assert.rejects(
    call({ ...ref(finished), type: "ask", section: "plan", text: "" }),
    /Reopen/,
  );
  const reopened = (
    await create().handle(workspace, { type: "reopen", ...ref(finished) })
  ).idea!;
  assert.equal(reopened.finished, false);
  assert.deepEqual(reopened.messages, finished.messages);
  assert.equal(reopened.paper.decisions, "Keep it short.");
  assert.equal(tasks.list().length, 0);
  assert.deepEqual(tasks.features.all(), []);
});

test("new work shares only selected project names and validates scope changes before saving", async (t) => {
  const { call, ref, idea, saved, responses, prompts, tasks, root } =
    await ideaFixture(t);
  saved.push({
    ...saved[0],
    id: "docs",
    root: "unavailable",
    name: "Reference manual",
  });
  for (const projects of [
    ["missing"],
    ["docs", "docs"],
    Array(13).fill("docs"),
  ])
    await assert.rejects(
      call({ type: "scope", ...ref(idea), projects }),
      /project/,
    );
  const named = (
    await call({ type: "scope", ...ref(idea), projects: ["docs"] })
  ).idea!;
  assert.equal(named.project, "docs");
  responses.splice(0, responses.length, {
    message: "Which audience?",
    patch: {},
  });
  const updated = (
    await call({ type: "ask", section: "brief", text: "", ...ref(named) })
  ).idea!;
  assert.match(prompts[0], /"projects":\["Reference manual"\]/);
  assert.ok(!prompts[0].includes(root));
  assert.doesNotMatch(prompts[0], /unavailable|main\.js|Keep my edits|"Test"/);
  await assert.rejects(
    call({ type: "scope", ...ref(named), projects: [] }),
    /changed/,
  );
  const detached = (
    await call({ type: "scope", ...ref(updated), projects: [] })
  ).idea!;
  assert.equal(detached.project, undefined);
  assert.deepEqual(detached.scope, []);
  assert.deepEqual(detached.messages, updated.messages);
  assert.equal(tasks.list().length, 0);
});

test("new work maps tasks across projects, preserves assignments when reordered and pins a feature only on request", async (t) => {
  const { call, ref, idea, saved, git, root, responses, tasks, create } =
    await ideaFixture(t);
  const cli = path.join(path.dirname(root), "work-cli");
  git(root, "clone", "--local", root, cli);
  saved.push({
    ...saved[0],
    id: "cli",
    name: "CLI",
    root: cli,
    identity: await repositoryIdentity(cli),
    origin: await originStamp(cli),
  });
  const scoped = (
    await call({ type: "scope", ...ref(idea), projects: ["desktop", "cli"] })
  ).idea!;
  const steps = ["read", "display"].map((key, n) => ({
    key,
    title: key,
    goal: "Implement " + key,
    criteria: "Test " + key,
    target: n + 1,
    covers: [1],
    needs: n ? [{ key: "read", reason: "Match the format" }] : [],
  }));
  responses.splice(
    0,
    responses.length,
    {
      message: "Ready",
      patch: { approach: "Coordinate reports", success: "Match output" },
    },
    { message: "Bad", patch: { steps: [{ ...steps[0], target: 3 }] } },
    { message: "Two tasks", patch: { steps } },
  );
  const plan = (
    await call({ type: "ask", ...ref(scoped), section: "plan", text: "" })
  ).idea!;
  await assert.rejects(
    call({ type: "ask", ...ref(plan), section: "tasks", text: "" }),
    /selected projects/,
  );
  const split = (
    await call({ type: "ask", ...ref(plan), section: "tasks", text: "" })
  ).idea!;
  assert.equal(readiness(split), undefined);
  await assert.rejects(
    call({
      type: "saveFeature",
      project: "desktop",
      projectVersion: 1,
      ...ref(split),
    }),
    /across/,
  );
  const reordered = (
    await call({ type: "scope", projects: ["cli", "desktop"], ...ref(split) })
  ).idea!;
  assert.deepEqual(
    reordered.paper.steps.map((s) => s.target),
    [2, 1],
  );
  assert.match(readiness(reordered)!, /plan/);
  const confirmed = (await call({ type: "confirmPlan", ...ref(reordered) }))
    .idea!;
  const ready = (await call({ type: "confirmTasks", ...ref(confirmed) })).idea!;
  const projects = ready.scope!.map((p) => ({ id: p.id, version: 1 }));
  const action = { type: "createFeature" as const, ...ref(ready), projects };
  await assert.rejects(
    call({ ...action, projects: [...projects].reverse() }),
    /selected projects/,
  );
  await assert.rejects(
    call({ ...action, projects: projects.map((p) => ({ ...p, version: 2 })) }),
    /project|settings/i,
  );
  assert.deepEqual(tasks.features.all(), []);
  const result = await call(action);
  const f = tasks.features.get(result.feature!);
  assert.equal(f.source.idea, idea.id);
  assert.equal(f.bindings?.length, 2);
  assert.equal(f.root, cli);
  assert.deepEqual(
    f.steps.map((s) => s.project),
    ["desktop", "cli"],
  );
  assert.equal(f.steps[1].needs[0].key, "read");
  assert.equal(f.batch, undefined);
  assert.equal(tasks.list().length, 0);
  assert.equal(
    (await create().handle(workspace, { type: "open", id: idea.id })).feature,
    f.id,
  );
  await assert.rejects(call(action), /already/);
});
