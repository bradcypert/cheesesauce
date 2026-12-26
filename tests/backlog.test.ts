import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Backlog } from "../src/backlog/service";
import {
  validateProposal,
  reconcile,
  type Draft,
  type Request,
  type Proposal,
} from "../src/backlog/model";
import { Features } from "../src/features/service";
import type { Feature } from "../src/features/model";
import type { RecordData } from "../src/features/share-model";
import type { Issue, Scope } from "../src/issues/types";
import { NotFound, type Tracker } from "../src/issues/tracker";
import type { AgentProvider } from "../src/provider";
const owner = { provider: "fake", account: "alice", model: "local" };
function fixture(provider = "github") {
  const scope: Scope = {
    provider,
    user: { id: "1", name: "Pat" },
    project: { id: "2", name: "demo/test", private: true },
  };
  const issues: Issue[] = [
    "Desktop CSV",
    "CLI CSV",
    "Escaping",
    "Email reports",
  ].map((title, i) => ({
    id: "I" + i,
    key: String(i),
    display: "#" + i,
    title,
    body: "Private " + i,
    author: "Pat",
    version: "v1",
    updated: "yesterday",
    url: "https://example.invalid/" + i,
    state: "open",
    assignees: [],
    labels: [],
    comments: 2,
  }));
  const comments = ["Keep CRLF", "Do not send"].map((text) => ({
    author: "Sam",
    text,
    created: "today",
  }));
  const drafts = new Map<string, Draft>(),
    records: Feature[] = [],
    links = new Map<string, RecordData>();
  const flags = {
    access: true,
    partial: false,
    account: "1",
    reply: null as unknown,
    prompts: [] as string[],
  };
  const tracker = {
    info: { id: provider },
    identity: async () => ({ ...scope.user, id: flags.account }),
    project: async () => {
      if (!flags.access) throw Error("Offline");
      return scope.project;
    },
    get: async (_: unknown, k: string) => {
      const issue = issues.find((i) => i.key === k);
      if (!issue) throw new NotFound("Missing");
      return structuredClone(issue);
    },
    comments: async () => ({ items: structuredClone(comments) }),
    search: async (_: unknown, { text }: { text: string }) => ({
      items: structuredClone(issues.filter((i) => i.title.includes(text))),
      partial: flags.partial,
    }),
    validUrl: (u: string) => u.startsWith("https://example.invalid/"),
    publish: async () => assert.fail("unexpected write"),
  } as unknown as Tracker;
  const agent = {
    info: () => ({
      id: owner.provider,
      active: owner.account,
      capabilities: { readOnly: true },
    }),
    run: async ({
      text,
      onText,
    }: {
      text: string;
      onText: (s: string) => void;
    }) => {
      flags.prompts.push(text);
      onText(JSON.stringify(flags.reply));
    },
  } as unknown as AgentProvider;
  const start = () =>
    new Backlog(
      [tracker],
      [agent],
      {
        read: (key) => structuredClone(drafts.get(key)),
        write: (key, d) =>
          d ? drafts.set(key, structuredClone(d)) : drafts.delete(key),
        sharing: (id) => links.get(id),
      },
      new Features(
        {
          features: () => [...records],
          saveFeature: (f, l) => {
            records.push(f);
            links.set(f.id, l!);
          },
          list: () => [],
          save: () => assert.fail(),
        },
        () => [],
        () => true,
        async () => assert.fail(),
        () => assert.fail(),
      ),
      () => [],
    );
  let service = start(),
    d: Draft | undefined;
  async function call(r: Request, folder?: string) {
    const value = await service.handle(
      owner,
      scope,
      r,
      r.type === "open" ? undefined : d,
      async () => folder,
    );
    if (value.draft) d = value.draft;
    if (r.type === "edit")
      d = { ...d!, ...r.changes, revision: value.revision! };
    return value;
  }
  const proposal = (): Proposal => ({
    plan: {
      title: "Export",
      outcome: "Match CSV output",
      mode: "separate",
      checks: ["npm test"],
      steps: ["writer", "desktop", "cli", "local"].map((key) => ({
        key,
        title: key,
        goal: "Build " + key,
        criteria: "Check " + key,
        needs:
          key === "desktop"
            ? [{ key: "writer", reason: "Consumes the writer" }]
            : [],
      })),
    },
    coverage: d!.sources.map(({ issue: i }) => ({
      id: i.id,
      kind: "full",
      steps: i.key === "0" ? ["writer", "desktop"] : ["writer"],
      excerpt: i.title,
      note: "Scope",
    })),
    questions: ["Column order?"],
  });
  const add = (...items: Issue[]) => call({ type: "add", items });
  return {
    call,
    scope,
    flags,
    issues,
    add,
    comments,
    proposal,
    links,
    records,
    get draft() {
      return d!;
    },
    restart() {
      service = start();
      d = undefined;
    },
  };
}
for (const provider of ["github", "linear"])
  test(
    provider +
      " · search, explicit inclusion, restart and isolated agent context",
    async () => {
      const x = fixture(provider);
      await x.call({ type: "open" });
      await x.add(x.issues[0]);
      await x.call({ type: "edit", changes: { goal: "Same export" } });
      await x.call({ type: "search", text: "CLI" });
      await x.add(x.issues[1]);
      x.flags.partial = true;
      const page = await x.call({ type: "search", text: "" });
      assert.equal(page.partial, true);
      assert.equal(page.candidates!.length, 2);
      x.flags.reply = [{ id: "fake", related: "I1", reason: "Maybe" }];
      await assert.rejects(x.call({ type: "discover", ticket: page.ticket! }));
      x.flags.reply = [
        { id: "I2", related: "I1", reason: "Escaping in both clients" },
      ];
      const result = await x.call({ type: "discover", ticket: page.ticket! });
      assert.equal(x.draft.sources.length, 2);
      assert.doesNotMatch(x.flags.prompts[0], /Private|Keep CRLF/);
      await x.add(result.candidates![0].issue);
      await x.call({ type: "comments", id: "I1", selected: [x.comments[0]] });
      await assert.rejects(x.call({ type: "discover", ticket: page.ticket! }));
      x.restart();
      await x.call({ type: "open" });
      assert.equal(x.draft.goal, "Same export");
      assert.equal(x.draft.sources.length, 3);
      assert.equal(x.flags.prompts.length, 2);
      x.flags.reply = x.proposal();
      await x.call({ type: "plan" });
      const prompt = x.flags.prompts.at(-1)!;
      assert.match(prompt, /Keep CRLF/);
      assert.doesNotMatch(prompt, /Do not send|Email reports|Private 3/);
      const manual = x.proposal();
      manual.plan.title = "Hand edited";
      await x.call({
        type: "edit",
        changes: { goal: "Use CRLF", proposal: manual },
      });
      await x.call({ type: "plan" });
      assert.match(x.flags.prompts.at(-1)!, /Hand edited/);
      assert.equal(x.draft.proposal!.plan.title, "Hand edited");
      assert.equal(x.draft.next!.plan.title, "Export");
      await x.call({ type: "reject" });
      assert.equal(x.draft.proposal!.plan.title, "Hand edited");
    },
  );
test("unknown sources, fabricated excerpts, cycles, dropped mappings and removed tasks require a decision", async () => {
  const x = fixture();
  await x.add(...x.issues);
  const p = x.proposal(),
    sources = x.draft.sources;
  const check = (edit: (v: Proposal) => void) => {
    const value = structuredClone(p);
    edit(value);
    assert.throws(() => validateProposal(value, sources, true));
  };
  check((v) => (v.coverage[0].id = "unknown"));
  check((v) => (v.coverage[0].excerpt = "invented"));
  check((v) => v.coverage.pop());
  check((v) => v.coverage[0].steps.push("writer"));
  check((v) => v.plan.steps[0].needs.push({ key: "desktop", reason: "cycle" }));
  const after = reconcile(p, {
    ...p.plan,
    steps: p.plan.steps.filter((s) => s.key !== "desktop"),
  });
  assert.equal(after.coverage[0].kind, "review");
  assert.throws(() => validateProposal(after, sources), /Decide/);
  after.coverage[0].kind = "partial";
  assert.equal(validateProposal(after, sources).coverage[0].kind, "partial");
});
test("lost access hides drafts and edited comments stop planning until reselected", async () => {
  const x = fixture();
  await x.add(x.issues[0]);
  await x.call({ type: "comments", id: "I0", selected: [x.comments[0]] });
  x.flags.access = false;
  x.restart();
  await assert.rejects(x.call({ type: "open" }), /Offline/);
  x.flags.access = true;
  x.flags.account = "2";
  await assert.rejects(x.call({ type: "open" }), /original tracker/);
  x.flags.account = "1";
  x.comments[0].text = "Edited";
  const latest = await x.call({ type: "open" });
  assert.equal(latest.changed!.length, 1);
  await assert.rejects(x.call({ type: "plan" }), /backlog changed/);
  assert.equal(x.flags.prompts.length, 0);
  assert.equal(x.draft.sources[0].comments[0].text, "Keep CRLF");
});
test("checkout confirmation, stale sources, save replay and source navigation", async (t) => {
  const x = fixture("linear");
  const dir = await mkdtemp(join(tmpdir(), "cheese-backlog-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=test@example.invalid",
        ...args,
      ],
      { cwd: dir },
    );
  git("init", "-b", "main");
  git("commit", "--allow-empty", "-m", "Fixture");
  await x.add(...x.issues.slice(0, 2));
  x.flags.reply = x.proposal();
  await x.call({ type: "plan" });
  const repo = (await x.call({ type: "choose" }, dir)).repo!;
  const save = {
    type: "save",
    ticket: repo.ticket,
    branch: "main",
    sha: repo.branches[0].sha,
    acknowledge: true,
  } as const;
  await assert.rejects(x.call({ ...save, acknowledge: false }), /Confirm/);
  x.issues[0].body = "Scope changed";
  await assert.rejects(x.call(save), /changed/);
  x.issues[0].body = "Private 0";
  const saved = (await x.call(save)).saved!;
  assert.equal((await x.call(save)).saved, saved);
  assert.equal(x.records.length, 1);
  assert.equal(x.records[0].source.backlog, true);
  assert.equal(x.links.get(saved)!.links.length, 2);
  assert.equal(x.records[0].steps.length, 4);
  assert.equal(x.flags.prompts.length, 1);
  x.restart();
  assert.deepEqual((await x.call({ type: "index", issue: "I1" })).features, [
    saved,
  ]);
  assert.equal((await x.call({ type: "index" })).count, 0);
  assert.equal(
    git("worktree", "list", "--porcelain")
      .toString()
      .match(/^worktree /gm)!.length,
    1,
  );
});

test("a candidate title changed after preview cannot enter the agent prompt", async () => {
  const x = fixture();
  await x.add(x.issues[0]);
  const search = await x.call({ type: "search", text: "" });
  x.issues[1].title = "New requirements";
  await assert.rejects(
    x.call({ type: "discover", ticket: search.ticket! }),
    /Candidate changed/,
  );
  assert.equal(x.flags.prompts.length, 0);
});
test("offline edits acknowledge only the revision, and adopting a newer issue requires a fresh comparison", async () => {
  const x = fixture();
  await x.add(x.issues[0]);
  x.flags.access = false;
  const ack = await x.call({
    type: "edit",
    changes: { goal: "Offline guidance" },
  });
  assert.deepEqual(Object.keys(ack), ["revision"]);
  x.restart();
  x.flags.access = true;
  x.issues[0].body = "Update 1";
  const changed = await x.call({ type: "open" });
  assert.equal(changed.draft?.goal, "Offline guidance");
  x.issues[0].body = "Update 2";
  await assert.rejects(
    x.call({ type: "acceptSource", id: "I0", before: changed.changed![0] }),
    /changed/,
  );
  const next = await x.call({ type: "open" });
  await x.call({ type: "acceptSource", id: "I0", before: next.changed![0] });
  assert.equal(x.draft.sources[0].issue.body, "Update 2");
});

test("an unavailable issue hides all snapshots and is only omitted after explicit confirmation and a second read", async () => {
  const x = fixture();
  await x.add(...x.issues);
  const removed = x.issues.splice(1, 1)[0];
  const blocked = await x.call({ type: "open" });
  assert.deepEqual(blocked.missing?.positions, [2]);
  assert.equal(blocked.draft, undefined);
  assert.doesNotMatch(JSON.stringify(blocked), /Private|CSV|I0/);
  const omit = { type: "omitMissing" as const, positions: [2] };
  x.issues.push(removed);
  await assert.rejects(x.call(omit), /changed/);
  x.issues.pop();
  const result = await x.call(omit);
  assert.deepEqual(
    result.draft?.sources.map((s) => s.issue.id),
    ["I0", "I2", "I3"],
  );
});
test("selection limits are enforced before modifying the persisted draft", async () => {
  const x = fixture();
  await x.add(x.issues[0]);
  await assert.rejects(
    x.add(
      ...Array.from({ length: 30 }, (_, n) => ({
        ...x.issues[0],
        id: "extra" + n,
      })),
    ),
    /30 distinct/,
  );
  x.restart();
  assert.equal((await x.call({ type: "open" })).draft!.sources.length, 1);
});
