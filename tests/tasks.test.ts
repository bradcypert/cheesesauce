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
function fixture(t: import("node:test").TestContext) {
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
      async () => ({ title: "Fix the value", body: "Issue snapshot" }) as Issue,
      () => {},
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
