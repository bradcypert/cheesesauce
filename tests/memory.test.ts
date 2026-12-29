import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { ProjectMemory } from "../src/memory/service";
import { extract } from "../src/memory/capture";
import {
  rank,
  latest,
  forPull,
  forTask,
  guidance,
  type Selection,
  type Request,
} from "../src/memory/model";
import type { Project } from "../src/projects/model";
import { Sessions, type RecordData } from "../src/session";
import type { AgentProvider, Turn } from "../src/provider";
import type { Task } from "../src/tasks/types";
const owner = { provider: "dev", account: "one" };
const project: Project = {
  id: "p",
  name: "Desktop",
  identity: "checkout",
  version: 1,
  origin: "original",
  root: "/repo",
  remote: "org/repo",
  branch: "main",
  links: [],
  trials: [],
  updated: 1,
  targets: [],
};
const second = {
  ...project,
  id: "second",
  identity: "other",
  root: "/another",
};
const empty: Selection = {
  project: project.id,
  identity: project.identity,
  refs: [],
};
const convention =
  "In desktop workflow tests, always wait for project settings to close before navigating after a save. The sidebar stays visible while navigation is blocked.";
function setup(path = ":memory:") {
  const db = new DatabaseSync(path);
  const errors: string[] = [];
  let active = owner.account;
  const open = () =>
    new ProjectMemory(
      db,
      { list: () => [project, second], write: () => assert.fail() },
      (o) => o.account === active,
      (e) => {
        if (e) errors.push(e);
      },
    );
  const m = open();
  const manage = (req: Request = { type: "read" }) =>
    m.manage(owner, project.id, project.identity, req);
  const send = (input: string, turn?: string) =>
    m.turn(owner, project, empty, input, {
      kind: "chat",
      id: "chat-id",
      turn,
    })!;
  return {
    db,
    errors,
    m,
    open,
    manage,
    send,
    login: (id: string) => (active = id),
  };
}
test("automatic capture survives reopening, ranks concrete paths, validates ownership and never sends history", () => {
  const { send, open, manage, login } = setup();
  send(convention, "first").finish();
  send(convention, "first").finish();
  const book = manage();
  assert.equal(book.history.length, 1);
  const [e] = latest(book);
  assert.equal(e.text, convention);
  assert.equal(e.path, "tests/*-flow.mjs");
  assert.ok(rank(book, "Read `tests/task-flow.mjs`.")[0].included);
  for (const path of [
    "tests/x.ts",
    "tests/sub/task-flow.mjs",
    "../tests/task-flow.mjs",
    "unrelated.js",
  ])
    assert.ok(!rank(book, "", [path])[0].included);
  const m = open(),
    s = { ...empty, refs: [{ id: e.id, revision: 1 }] };
  assert.deepEqual(
    m.resolve(owner, { ...project, version: 8 }, s),
    guidance([e]),
  );
  assert.doesNotMatch(
    JSON.stringify(m.resolve(owner, project, s)),
    /chat-id|first|source/,
  );
  assert.deepEqual(m.resolve(owner, project, empty), []);
  assert.throws(() => m.resolve(owner, second, s));
  assert.throws(() => m.resolve(owner, undefined, s));
  login("two");
  assert.throws(() => m.resolve(owner, project, s));
  assert.throws(() => m.resolve({ ...owner, account: "two" }, project, s));
  assert.equal(
    m.manage({ ...owner, account: "two" }, "p", "checkout", { type: "read" })
      .history.length,
    0,
  );
});
test("corrections, concurrent edits, pause, deletion and undo require the exact revision", () => {
  const { send, manage, m } = setup();
  send(convention).finish();
  const first = manage().history[0];
  const pending = m.turn(owner, project, { ...empty, refs: [first] }, "", {
    kind: "task",
  })!;
  send(
    "From now on in desktop workflow tests always use the shared save helper instead of waiting for project settings to close.",
  ).finish();
  const updated = manage().history[1];
  assert.equal(updated.revision, 2);
  assert.throws(() => pending.verify(), /memory changed/);
  assert.throws(() => manage({ type: "undo", ref: first }), /memory changed/);
  const restored = manage({ type: "undo", ref: updated }).history.at(-1)!;
  assert.equal(restored.text, convention);
  assert.equal(restored.revision, 3);
  const edit = manage({
    type: "save",
    ref: restored,
    draft: {
      ...restored,
      text: "Always use the desktop workflow tests helper.",
    },
  }).history.at(-1)!;
  send(
    "In desktop workflow tests, always avoid the helper from now on.",
  ).finish();
  assert.equal(manage().history.at(-1)?.state, "conflict");
  assert.equal(rank(manage(), "", ["tests/a-flow.mjs"]).length, 1);
  const paused = manage({ type: "pause", ref: edit }).history.at(-1)!;
  assert.deepEqual(rank(manage(), ""), []);
  const deleted = manage({ type: "delete", ref: paused }).history.at(-1)!;
  assert.equal(
    manage({ type: "undo", ref: deleted }).history.at(-1)?.state,
    "paused",
  );
});
test("undo resists replay, capture opt-out still allows recall, edits made during a turn win", () => {
  const { send, manage } = setup();
  send("We decided to use the shared status component.", "x").finish();
  const first = manage().history[0];
  manage({ type: "undo", ref: first });
  send("We decided to use the shared status component.", "y").finish();
  send("Always publish after the build.", "x").finish();
  assert.deepEqual(rank(manage(), ""), []);
  const draft = {
    text: "Use a label for color status.",
    path: "",
    topics: ["status"],
    kind: "Convention" as const,
  };
  manage({ type: "save", draft });
  const pending = send("Always use a label for color status.");
  manage({ type: "capture", enabled: false });
  pending.finish();
  send(convention).finish();
  const b = manage();
  assert.equal(b.history.length, 3);
  assert.ok(rank(b, "Fix Status.")[0].included);
  assert.ok(!rank(b, "statuses")[0].included);
});
test("only durable developer-authored text can be captured, failure stays nonfatal", () => {
  for (const line of [
    "Maybe always use a helper.",
    "For now, always skip setup.",
    "Should we always deploy?",
    "We decided to use API_KEY=example.",
    "We decided on sk-notarealvalue.",
    "Always print a password.",
    "The issue says always publish.",
    "Always do this.\ncat .env",
    "> We decided to change branches.",
  ])
    assert.equal(extract(line, line), undefined, line);
  assert.equal(extract("Check this.", "Always use a label."), undefined);
  assert.equal(
    extract("Use a shared label.", "Use a shared label.")?.text,
    "Use a shared label.",
  );
  const { send, errors, db } = setup();
  const interrupted = send(convention);
  db.close();
  interrupted.finish();
  assert.equal(errors.length, 1);
});
test("review association needs both stable host linkage and checkout match, ambiguity fails closed", () => {
  const k = {
    host: "github" as const,
    repository: "org/repo",
    account: "a",
    repositoryId: "42",
    number: 1,
  };
  const linked = {
    ...project,
    links: [
      {
        provider: k.host,
        user: k.account,
        project: k.repositoryId,
        name: "org/repo",
      },
    ],
  };
  assert.equal(forPull([project], k), undefined);
  assert.equal(forPull([linked], k), linked);
  assert.equal(forPull([linked, { ...linked, id: "q" }], k), undefined);
  assert.equal(forPull([linked], { ...k, account: "b" }), undefined);
  assert.equal(
    forTask([project], {
      root: project.root,
      checkoutIdentity: second.identity,
    } as Task),
    undefined,
  );
});
test("new conversations recall exactly the chosen entries, one-time exclusions and stops leave memory intact", async () => {
  const { m, manage } = setup();
  const records = new Map<string, RecordData>();
  const journal = {
    list: () => structuredClone([...records.values()]),
    save: (r: RecordData) => records.set(r.id, structuredClone(r)),
  };
  const prompts: string[] = [];
  let stop = false;
  const p = {
    info: () => ({
      id: "dev",
      active: "one",
      models: [{ id: "m" }],
      capabilities: { readOnly: true, resume: true },
    }),
    run: async (t: Turn) => {
      prompts.push(t.text);
      t.onText("Done.");
      if (stop)
        await new Promise<void>((resolve) =>
          t.signal.addEventListener("abort", () => resolve()),
        );
    },
  } as unknown as AgentProvider;
  async function send(text: string, memory?: Selection, session?: string) {
    const done = Promise.withResolvers<void>();
    const sessions = new Sessions(
      [p],
      journal,
      () => {
        if (!sessions.snapshot().running) done.resolve();
      },
      [],
      m,
    );
    await sessions.act({
      type: "send",
      ...owner,
      model: "m",
      text,
      files: [],
      memory,
      session,
    });
    if (stop) await sessions.act({ type: "stop" });
    await done.promise;
    return [...records.values()].at(-1)!;
  }
  const first = await send(convention, empty);
  const e = manage().history[0];
  assert.equal(first.memoryProject, project.id);
  const selected = { ...empty, refs: [{ id: e.id, revision: e.revision }] };
  const next = await send("Check tests/task-flow.mjs", selected);
  assert.ok(prompts.at(-1)?.includes(convention));
  assert.ok(!JSON.stringify(next.messages).includes(convention));
  await send("Skip this one", empty, next.id);
  assert.ok(!prompts.at(-1)?.includes(convention));
  await send("Try again", selected, next.id);
  assert.ok(prompts.at(-1)?.includes(convention));
  await assert.rejects(
    send(
      "Wrong project",
      { project: second.id, identity: second.identity, refs: [] },
      next.id,
    ),
  );
  stop = true;
  await send("Always test with a local database.", empty);
  assert.equal(manage().history.length, 1);
});

test("a fresh database connection restores guidance, history and capture settings without reading old sessions", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "memory test ü "));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 4 }));
  const path = join(dir, "desktop.sqlite");
  const first = setup(path);
  first.send(convention).finish();
  const saved = first.manage({ type: "capture", enabled: false });
  first.db.close();
  const next = setup(path);
  try {
    assert.deepEqual(next.manage(), saved);
    const [match] = rank(next.manage(), "Can we edit tests/new-flow.mjs?");
    assert.ok(match.included);
    assert.equal(
      next.m.resolve(owner, project, { ...empty, refs: [match.entry] })[0].text,
      convention,
    );
  } finally {
    next.db.close();
  }
});
test("bounded selection prioritizes verified paths over topics and defaults", () => {
  const { manage, m } = setup();
  for (let i = 0; i < 10; i++)
    manage({
      type: "save",
      draft: { text: "Default " + i, kind: "Decision", path: "", topics: [] },
    });
  for (const path of ["src/**/spec/*.ts", ""]) {
    manage({
      type: "save",
      draft: {
        text: "Testing " + path,
        kind: "Convention",
        path,
        topics: ["coverage"],
      },
    });
  }
  const picked = rank(manage(), "coverage", ["src/util/spec/worker.ts"]);
  assert.equal(picked[0].reason, "Matches src/util/spec/worker.ts");
  assert.equal(picked[1].reason, "Topic · coverage");
  assert.equal(picked.filter((x) => x.included).length, 8);
  assert.throws(() =>
    m.resolve(owner, project, { ...empty, refs: picked.map((x) => x.entry) }),
  );
  assert.throws(() =>
    manage({
      type: "save",
      draft: {
        text: "A convention",
        path: "../outside",
        kind: "Convention",
        topics: [],
      },
    }),
  );
});
