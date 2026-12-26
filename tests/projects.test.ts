import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { tmpdir } from "node:os";
import {
  mkdtemp,
  realpath,
  mkdir,
  readFile,
  rm,
  writeFile,
  rename,
  symlink,
} from "node:fs/promises";
import { git } from "../src/tasks/git";
import { repositoryIdentity } from "../src/explore/repository";
import { Projects } from "../src/projects/service";
import {
  scan,
  settings,
  validDir,
  validRequirements,
} from "../src/projects/discovery";
import {
  defaults,
  projectChecks,
  matches,
  mergeChecks,
  trialKey,
  type Request,
  type Project,
} from "../src/projects/model";
import { NpmToolchain } from "../src/tasks/toolchains";
import { projectCheck, verifyProject } from "../src/projects/runner";
import { inputs } from "../src/projects/stage";
import type { Task } from "../src/tasks/types";
import type { CheckRunner } from "../src/tasks/checks";
import type { Audience } from "../src/workspace/model";
import type { Scope } from "../src/issues/types";

const owner = { provider: "agent", account: "one" };
async function fixture(t: TestContext, runner?: CheckRunner) {
  const temp = await realpath(
    await mkdtemp(path.join(tmpdir(), "settings ü ")),
  );
  t.after(() => rm(temp, { recursive: true, force: true, maxRetries: 4 }));
  const root = path.join(temp, "demo repo");
  async function put(file: string, content: string) {
    const name = path.join(root, file);
    await mkdir(path.dirname(name), { recursive: true });
    await writeFile(name, content);
  }
  await put(
    "web/package.json",
    JSON.stringify({
      scripts: { test: "exit 4", lint: "lint", postinstall: "exit 8" },
    }),
  );
  await put(
    "web/package-lock.json",
    '{"lockfileVersion":3,"packages":{"":{}}}',
  );
  await put("web/.env", "private");
  await put("api/go.mod", "module test.invalid/app\n");
  await git(root, ["init", "-b", "main"]);
  async function commit() {
    await git(root, ["add", "-f", "."]);
    await git(root, [
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "-m",
      "snapshot",
    ]);
    return (await git(root, ["rev-parse", "HEAD"])).trim();
  }
  const tree = await commit();
  const data = new Map<string, Project[]>();
  const store = {
    list: (o: Audience) => structuredClone(data.get(o.account) ?? []),
    write: (o: Audience, p: Project[]) => {
      data.set(o.account, structuredClone(p));
    },
  };
  const service = () =>
    new Projects(
      store,
      () => true,
      runner ?? {
        run: async () => assert.fail("Discovery must never run commands"),
      },
      path.join(temp, "trials"),
    );
  const projects = service();
  const request = (r: Request, o = owner) =>
    projects.handle(o, r, async () => root);
  const preview = (await request({ type: "inspect" })).preview!;
  const config = {
    name: "Full stack",
    branch: "main",
    links: [],
    targets: defaults(preview.found),
  };
  const save = async () =>
    (await request({ type: "save", ticket: preview.ticket, settings: config }))
      .projects[0];
  return {
    temp,
    root,
    tree,
    put,
    commit,
    request,
    service,
    preview,
    config,
    save,
  };
}
test("discovery uses committed metadata, requires a manager choice and allows manual checks", async (t) => {
  const f = await fixture(t);
  await f.put("web/pnpm-lock.yaml", "lockfileVersion: '9.0'");
  const found = await scan(f.root, f.tree);
  assert.deepEqual(
    found.map((x) => x.manager),
    ["go", "npm"],
  );
  assert.deepEqual(found[1].checks, ["npm run lint", "npm test"]);
  assert.deepEqual(found[1].files, ["package-lock.json", "package.json"]);
  const next = await f.commit();
  const conflict = defaults(await scan(f.root, next))[1];
  assert.equal(conflict.manager, "manual");
  assert.equal(conflict.enabled, false);
  await assert.rejects(f.save, /changed/);
  for (const file of [
    "../out",
    "a/..",
    "-x",
    "a%PATH%",
    "x/$(command)",
    "x/.git",
    "C:/outside",
    "a\\b",
  ])
    assert.equal(validDir(file), false, file);
  assert.equal(validRequirements("demo>=1.0"), false);
  assert.equal(
    validRequirements("demo==1.0 --hash=sha256:" + "a".repeat(64)),
    true,
  );
  assert.throws(() =>
    settings({ ...f.config, targets: [{ ...conflict, dir: "../out" }] }, found),
  );
  assert.throws(() =>
    settings({ ...f.config, targets: [conflict, conflict] }, found),
  );
  assert.deepEqual(
    mergeChecks(["go test", "npm test"], ["npm test", "node test"]),
    ["go test", "npm test", "node test"],
  );
});
test("project settings survive restart, scope matches by account and ID, and existing plans keep their revision", async (t) => {
  const f = await fixture(t);
  const p = await f.save();
  const other = { ...owner, account: "two" };
  assert.deepEqual((await f.request({ type: "list" }, other)).projects, []);
  await assert.rejects(
    f.request({ type: "use", id: p.id, version: p.version }, other),
  );
  const restarted = f.service();
  const repo = await restarted.checkout(owner, p.id, p.version);
  const task = {
    ...owner,
    root: f.root,
    checkoutIdentity: await repositoryIdentity(f.root),
    base: repo.branches[0],
  } as Task;
  task.project = await restarted.resolve(task);
  task.plan = { body: "", files: [], checks: projectChecks(task.project) };
  assert.deepEqual(task.plan.checks, [
    'cd "api" && go test ./...',
    'cd "web" && npm run lint',
    'cd "web" && npm test',
  ]);
  await verifyProject(task);
  const v = (await f.request({ type: "inspect", id: p.id })).preview!;
  const link = {
    provider: "linear",
    project: "team-1",
    user: "alice",
    name: "Example",
  };
  const scope = {
    provider: "linear",
    user: { id: "alice" },
    project: { id: "team-1" },
  } as Scope;
  assert.ok(matches(link, scope));
  assert.ok(!matches({ ...link, user: "bob" }, scope));
  assert.ok(!matches({ ...link, project: "team-2" }, scope));
  f.config.targets[1].checks = ["npm test"];
  await f.request({
    type: "save",
    ticket: v.ticket,
    settings: { ...f.config, links: [link] },
  });
  await assert.rejects(restarted.checkout(owner, p.id, 1));
  assert.equal((await restarted.resolve(task))?.version, 2);
  assert.equal(task.project?.version, 1);
  assert.equal(projectChecks(task.project).length, 3);
  await verifyProject(task);
  await f.put("web/package-lock.json", "{}");
  const broken = await f.commit();
  await assert.rejects(verifyProject(task, broken), /Check package-lock.json/);
  await f.put(
    "web/package-lock.json",
    '{"lockfileVersion":2,"packages":{"":{}}}',
  );
  const latest = await f.commit();
  assert.equal((await restarted.checkout(owner, p.id)).branches[0].sha, latest);
  await verifyProject(task);
  await assert.rejects(verifyProject(task, latest), /metadata/);
  await git(f.root, [
    "remote",
    "add",
    "origin",
    "https://example.invalid/replaced",
  ]);
  await assert.rejects(restarted.checkout(owner, p.id), /changed/);
  await f.request({ type: "forget", id: p.id, version: 2 });
  assert.equal((await git(f.root, ["rev-parse", "HEAD"])).trim(), latest);
});
test("a replacement checkout and stale trial tickets cannot be used silently", async (t) => {
  const f = await fixture(t),
    p = await f.save();
  await rename(f.root, path.join(f.temp, "old"));
  await f.put("fresh", "other");
  await git(f.root, ["init", "-b", "main"]);
  await f.commit();
  await assert.rejects(f.service().checkout(owner, p.id), /changed/);
  await assert.rejects(f.request({ type: "inspect", id: p.id }), /Reconnect/);
  const v = (await f.request({ type: "inspect", id: p.id, reconnect: true }))
    .preview!;
  await assert.rejects(
    f.request(
      { type: "inputs", ticket: v.ticket },
      { ...owner, account: "other" },
    ),
  );
  assert.equal(v.repo.root, f.root);
});
test("a trial sees only committed files, forgets output and never modifies the checkout", async (t) => {
  let called = 0;
  const f = await fixture(t, {
    async run(folder, cmd, signal, log) {
      called++;
      assert.equal(cmd, "node test.js");
      assert.equal(signal.aborted, false);
      assert.match(
        await readFile(path.join(folder, "package.json"), "utf8"),
        /postinstall/,
      );
      await assert.rejects(readFile(path.join(folder, ".env")));
      await assert.rejects(readFile(path.join(folder, ".git")));
      await writeFile(path.join(folder, "generated"), "temporary");
      log("transient output");
      return { status: "passed", code: 0 };
    },
  });
  await f.put("web/package.json", "local edit");
  const target = f.config.targets[1];
  target.restore = false;
  target.checks = ["node test.js"];
  const r = {
    type: "trial" as const,
    ticket: f.preview.ticket,
    settings: f.config,
    dir: "web",
  };
  await assert.rejects(f.request({ ...r, download: true }), /missing npm/);
  const { trial } = await f.request(r);
  assert.equal(called, 1);
  assert.equal(trial?.status, "passed");
  assert.match(trial!.output, /transient/);
  assert.equal((await f.save()).trials[0].output, "");
  assert.equal(
    await readFile(path.join(f.root, "web/package.json"), "utf8"),
    "local edit",
  );
  await assert.rejects(readFile(path.join(f.root, "web/generated")));
  assert.notEqual(
    trial?.stamp,
    trialKey({ ...target, checks: ["other"] }, f.preview.found[1]),
  );
});
test("only dedicated regular wheel inputs contribute to the approved snapshot", async (t) => {
  const f = await fixture(t);
  const target = { ...f.config.targets[0], manager: "pip" as const };
  await f.put("wheels/demo.whl", "sample");
  const first = await inputs(target, f.root);
  await f.put("wheels/private.txt", "excluded");
  assert.equal(await inputs(target, f.root), first);
  await f.put("wheels/demo.whl", "updated");
  assert.notEqual(await inputs(target, f.root), first);
  if (process.platform !== "win32") {
    await symlink(path.join(f.root, "web"), path.join(f.root, "wheels/out"));
    await assert.rejects(inputs(target, f.root), /links/);
  }
});

import { CodingQueue } from "../src/tasks/queue";
import { setTimeout as delay } from "node:timers/promises";
test("queued plans keep approved defaults and detect any edit to the approved setup", async (t) => {
  const f = await fixture(t),
    p = await f.save();
  const base = f.preview.base;
  for (const altered of [false, true]) {
    const task = {
      ...owner,
      id: "planned",
      phase: "draft",
      root: f.root,
      checkoutIdentity: p.identity,
      base,
      folder: "work",
      plan: { checks: [], files: [], body: "approved" },
    } as unknown as Task;
    task.project = await f.service().resolve(task);
    task.plan.checks = projectChecks(task.project);
    const other = {
      id: "busy",
      phase: "testing",
      root: "another",
      folder: "elsewhere",
    } as Task;
    const list = [task, other];
    const started: string[][] = [];
    const queue = new CodingQueue(
      { list: () => list, save: () => {}, limit: () => 1 },
      () => list,
      () => {},
      async (current) => verifyProject(current),
      (current) => {
        current.phase = "testing";
        started.push(current.plan.checks);
      },
    );
    await queue.approve(task, { repairs: 0 }, true);
    assert.equal(task.phase, "queued");
    if (altered) task.project!.targets[0].restore = false;
    else {
      const v = (await f.request({ type: "inspect", id: p.id })).preview!;
      f.config.targets[0].checks = ["other command"];
      await f.request({ type: "save", ticket: v.ticket, settings: f.config });
    }
    other.phase = "review";
    queue.dispatch();
    while (queue.busy) await delay(5);
    if (altered) {
      assert.equal(task.queue?.hold, "stale");
      assert.deepEqual(started, []);
    } else {
      assert.equal(started.length, 1);
      assert.equal(started[0][0], 'cd "api" && go test ./...');
    }
  }
});
test("cancelling a trial cleans up and a missing runtime never runs the selected check", async (t) => {
  let ready!: () => void;
  const start = new Promise<void>((resolve) => {
    ready = resolve;
  });
  const commands: string[] = [];
  const f = await fixture(t, {
    async run(_folder, cmd, signal) {
      commands.push(cmd);
      if (commands.length === 1) {
        ready();
        await new Promise<void>((res) =>
          signal.addEventListener("abort", () => res(), { once: true }),
        );
        signal.throwIfAborted();
      }
      return { status: "failed", code: 127 };
    },
  });
  const ticket = f.preview.ticket;
  const action = {
    type: "trial" as const,
    ticket,
    settings: f.config,
    dir: "api",
  };
  const inFlight = f.request(action);
  await start;
  await assert.rejects(f.save, /trial/);
  await f.request({ type: "cancel", ticket });
  assert.equal((await inFlight).trial?.status, "cancelled");
  const trial = (await f.request(action)).trial!;
  assert.equal(trial.status, "failed");
  assert.match(trial.output, /Missing tool/);
  assert.deepEqual(commands, ["go version", "go version"]);
});

test("additional root checks in a multi-directory project use a clean disposable copy", async (t) => {
  const f = await fixture(t),
    p = await f.save();
  const task = {
    ...owner,
    root: f.root,
    folder: f.root,
    checkoutIdentity: p.identity,
    base: f.preview.base,
    run: { tree: f.tree },
    plan: { checks: ["generate"] },
  } as Task;
  task.project = await f.service().resolve(task);
  let folder = "";
  await projectCheck(
    task,
    {
      async run(cwd, command) {
        assert.equal(command, "generate");
        assert.notEqual(cwd, f.root);
        folder = cwd;
        await readFile(path.join(cwd, "api/go.mod"));
        await assert.rejects(readFile(path.join(cwd, "web/.env")));
        await writeFile(path.join(cwd, "generated"), "result");
        return { status: "passed", code: 0 };
      },
    },
    new NpmToolchain(),
    false,
    "generate",
    new AbortController().signal,
    () => {},
  );
  assert.ok(folder);
  await assert.rejects(readFile(path.join(folder, "generated")));
  await assert.rejects(readFile(path.join(f.root, "generated")));
});
