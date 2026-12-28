import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { GitHubMerges } from "../src/delivery/github-merges";
import { FeatureMerges } from "../src/features/merge-service";
import { Features } from "../src/features/service";
import type { Feature } from "../src/features/model";
import { integrationInputs } from "../src/features/repositories";
import {
  eligible,
  mergeSummary,
  type MergeHost,
  type MergeObservation,
  type MergeTarget,
  type MergeWrite,
} from "../src/features/merges";
import type { Task } from "../src/tasks/types";
import { RateLimited } from "../src/issues/tracker";

const head = "a".repeat(40),
  base = "b".repeat(40),
  tree = "c".repeat(40),
  sha = "d".repeat(40);
const target: MergeTarget = {
  destination: {
    host: "GitHub",
    account: "owner (1)",
    repository: "org/api",
    repositoryId: "9",
    visibility: "private",
    base: "main",
  },
  pull: { number: 42, url: "https://github.com/org/api/pull/42" },
  branch: "feature",
};
function github() {
  const contexts = {
    totalCount: 1,
    nodes: [
      {
        id: "check",
        name: "test",
        status: "COMPLETED",
        conclusion: "SUCCESS",
        isRequired: true,
      },
    ],
  };
  const pr = {
    id: "pr",
    number: 42,
    title: "API",
    viewerDidAuthor: true,
    state: "OPEN",
    isDraft: false,
    baseRefName: "main",
    headRefName: "feature",
    headRefOid: head,
    baseRefOid: base,
    baseRef: { target: { oid: base } },
    headRepository: { databaseId: 9 },
    mergeable: "MERGEABLE",
    mergeStateStatus: "CLEAN",
    reviewDecision: "APPROVED",
    latestReviews: { totalCount: 0, nodes: [] },
    reviewThreads: { totalCount: 0, nodes: [] },
    mergeQueue: null as null | {
      id: string;
      configuration: { mergeMethod: string };
    },
    mergeQueueEntry: null as MergeObservation["entry"] | null,
    autoMergeRequest: null,
    commits: {
      nodes: [{ commit: { oid: head, statusCheckRollup: { contexts } } }],
    },
  };
  const repository = {
    pullRequest: pr,
    nameWithOwner: "org/api",
    databaseId: 9,
    visibility: "PRIVATE",
    viewerPermission: "WRITE",
    isArchived: false,
    mergeCommitAllowed: true,
    squashMergeAllowed: true,
    rebaseMergeAllowed: false,
  };
  const data = { viewer: { login: "owner", databaseId: 1 }, repository };
  const host = new GitHubMerges(async (path, method, body) => {
    assert.equal(path, "graphql");
    assert.equal(method, "POST");
    assert.match((body as { query: string }).query, /query FeatureReadiness/);
    return { data };
  });
  return { data, pr, contexts, read: () => host.readiness(target) };
}
test("GitHub readiness separates advisory checks, missing reviews, drafts, branch rules and partial requirements", async () => {
  const { pr, read, contexts, data } = github();
  const initial = await read();
  assert.deepEqual(initial.methods, ["MERGE", "SQUASH"]);
  assert.deepEqual(initial.blockers, []);
  contexts.nodes[0].conclusion = "FAILURE";
  pr.mergeStateStatus = "UNSTABLE";
  assert.match((await read()).blockers.join(), /test · failure/);
  contexts.nodes[0].isRequired = false;
  const advisory = await read();
  assert.deepEqual(advisory.blockers, []);
  assert.match(advisory.warnings.join(), /failure/);
  assert.notEqual(advisory.evidence, initial.evidence);
  pr.reviewDecision = "REVIEW_REQUIRED";
  assert.match((await read()).blockers.join(), /approval/);
  pr.isDraft = true;
  assert.ok((await read()).canReady);
  contexts.totalCount++;
  assert.match((await read()).blockers.join(), /incomplete/);
  data.repository.viewerPermission = "READ";
  assert.equal((await read()).canReady, false);
  data.viewer.databaseId = 2;
  await assert.rejects(read(), /account/);
});
test("GitHub queue progress leaves approval evidence intact and a failed entry blocks", async () => {
  const { pr, read } = github();
  pr.mergeQueue = { id: "q", configuration: { mergeMethod: "SQUASH" } };
  const first = await read();
  assert.deepEqual(first.methods, ["QUEUE"]);
  pr.mergeQueueEntry = { id: "e", state: "AWAITING_CHECKS", position: 2 };
  pr.mergeStateStatus = "BLOCKED";
  assert.equal((await read()).evidence, first.evidence);
  pr.mergeQueueEntry.state = "UNMERGEABLE";
  assert.match((await read()).blockers.join(), /Queue checks/);
});
test("GitHub mutations bind the reviewed head and never request queue jumping or admin bypass", async () => {
  const inputs: unknown[] = [];
  const host = new GitHubMerges(async (_path, _method, body) => {
    const { variables, query } = body as {
      variables: { input: unknown };
      query: string;
    };
    inputs.push(variables.input);
    assert.match(query, /^mutation Feature/);
    return {
      data: {
        action: {
          pullRequest: {
            id: "pr",
            isDraft: false,
            merged: true,
            mergeCommit: { oid: sha },
          },
          mergeQueueEntry: { id: "entry" },
        },
      },
    };
  });
  const write = { node: "pr", head };
  await host.submit({ ...write, method: "READY" });
  assert.deepEqual(await host.submit({ ...write, method: "QUEUE" }), {
    entry: "entry",
  });
  assert.deepEqual(
    await host.submit({
      ...write,
      method: "SQUASH",
      headline: "Title",
      body: "",
    }),
    { sha },
  );
  assert.deepEqual(inputs, [
    { pullRequestId: "pr" },
    { pullRequestId: "pr", expectedHeadOid: head },
    {
      pullRequestId: "pr",
      expectedHeadOid: head,
      mergeMethod: "SQUASH",
      commitHeadline: "Title",
      commitBody: "",
    },
  ]);
});

function scenario(t: TestContext) {
  const ids = ["web", "api"];
  const projects = ids.map((id) => ({
    id,
    name: id,
    base: { name: "main", sha: base },
    version: 1,
    reason: "",
  }));
  const f = {
    id: "feature",
    version: 1,
    mode: "one",
    projects,
    checks: [],
    steps: ids.map((id) => ({ key: id, project: id, existing: id, needs: [] })),
  } as unknown as Feature;
  const tasks = projects.flatMap((p, i) => {
    const common = {
      phase: "review",
      base: p.base,
      review: { accepted: tree, serial: 1 },
      revision: { tree, patch: "diff" },
      plan: { checks: [] },
      checks: [],
      project: p,
    };
    return [
      { ...common, id: p.id },
      {
        ...common,
        id: "combined" + i,
        branch: "feature",
        combined: { feature: f.id, sources: [{ id: p.id, tree }] },
        delivery: {
          pull: { number: i + 1, url: "test" },
          commits: [{ sha: head, tree }],
          pushed: head,
          destination: {
            ...target.destination,
            repository: "org/" + p.id,
            repositoryId: String(i + 1),
          },
        },
      },
    ];
  }) as unknown as Task[];
  f.history = [
    { at: 1, passed: true, inputs: integrationInputs(f, tasks)! },
  ] as Feature["history"];
  assert.ok(f.history![0].inputs);
  let saved = structuredClone(f);
  const rows: MergeObservation[] = ids.map((id, i) => ({
    node: id,
    head,
    title: id,
    stage: "open",
    base,
    evidence: id,
    methods: i ? ["SQUASH"] : ["QUEUE"],
    queueMethod: i ? undefined : "MERGE",
    blockers: [],
    warnings: [],
    checks: ["Passed"],
    review: "Approved",
    canReady: false,
  }));
  const writes: MergeWrite[] = [];
  let calls = 0;
  const sim = { lose: false, offline: false, limited: false, local: true };
  const host: MergeHost = {
    async readiness({ pull }) {
      calls++;
      if (sim.offline) throw Error("Offline");
      if (sim.limited) throw new RateLimited("Rate limit");
      return structuredClone(rows[pull.number - 1]);
    },
    async submit(w) {
      if (w.method !== "READY")
        assert.ok(
          saved.merge?.steps.find((x) => x.node === w.node)?.sent,
          "persist intent first",
        );
      writes.push(w);
      if (w.method === "QUEUE")
        rows[0].entry = { id: "q", position: 2, state: "QUEUED" };
      else if (w.method === "READY")
        Object.assign(rows[0], {
          stage: "open",
          canReady: false,
          blockers: [],
        });
      else merge(1);
      if (sim.lose) throw Error("Lost reply");
      return w.method === "QUEUE" ? { entry: "q" } : { sha };
    },
  };
  function merge(i = 0) {
    Object.assign(rows[i], {
      stage: "merged",
      entry: undefined,
      result: { sha, tree, at: new Date().toISOString() },
    });
  }
  function start() {
    const features = new Features(
      {
        list: () => tasks,
        save: () => {},
        features: () => [structuredClone(saved)],
        saveFeature: (x) => {
          saved = structuredClone(x);
        },
      },
      () => tasks,
      () => true,
      async () => assert.fail(),
      () => {},
    );
    const coordinator = new FeatureMerges(
      features,
      () => tasks,
      host,
      async () => {
        if (!sim.local) throw Error("Changed on disk");
      },
      () => {},
    );
    t.after(() => coordinator.close());
    return coordinator;
  }
  let service = start();
  const request = { type: "featureMerges" as const, feature: f.id };
  const choices = [
    { project: "web", method: "QUEUE" as const },
    { project: "api", method: "SQUASH" as const },
  ];
  const preview = async (selection = choices) =>
    (await service.handle({ ...request, op: "preview", choices: selection }))
      .mergePreview!;
  const approve = async (token?: string) =>
    service.handle({
      ...request,
      op: "approve",
      token: token ?? (await preview()).token,
    });
  return {
    rows,
    sim,
    tasks,
    writes,
    merge,
    preview,
    approve,
    choices,
    requests: () => calls,
    changeAccount: () => service.changeAccount(),
    inspect: () =>
      service.handle({ ...request, op: "inspected", batch: saved.merge!.id }),
    stop: () =>
      service.handle({ ...request, op: "stop", batch: saved.merge!.id }),
    ready: () => service.handle({ ...request, op: "ready", project: "web" }),
    report: async () =>
      (await service.handle({ ...request, op: "status", force: true })).merges!,
    next: () => service.tick(f.id),
    batch: () => saved.merge!,
    restart() {
      service.close();
      service = start();
    },
  };
}
test("readiness, separate draft confirmation and preview cannot merge, skip order or reuse approval", async (t) => {
  const s = scenario(t);
  Object.assign(s.rows[0], {
    stage: "draft",
    canReady: true,
    blockers: ["Draft PR"],
  });
  assert.equal(eligible((await s.report()).rows).length, 0);
  await assert.rejects(s.preview(s.choices.slice(1)), /changed/);
  const r = await s.ready();
  assert.equal(s.writes.length, 0);
  await s.approve(r.mergePreview!.token);
  assert.deepEqual(
    s.writes.map((x) => x.method),
    ["READY"],
  );
  await assert.rejects(s.approve(r.mergePreview!.token), /changed/);
  const p = await s.preview();
  s.rows[1].evidence = "review withdrawn";
  await assert.rejects(s.approve(p.token), /changed/);
  assert.equal(s.writes.length, 1);
});
test("one approval enqueues then squashes only after a matching merge, recording actual results", async (t) => {
  const s = scenario(t);
  const p = await s.preview();
  assert.equal(p.steps[1].headline, "api (#2)");
  await s.approve(p.token);
  await assert.rejects(s.approve(p.token), /changed/);
  s.rows[0].entry!.position = 1;
  await s.next();
  assert.match(mergeSummary(await s.report())!, /Queued #1/);
  assert.equal(s.writes.length, 1);
  s.merge();
  await s.next();
  assert.equal(s.batch().steps[0].result, sha);
  await s.next();
  await s.next();
  assert.deepEqual(
    s.writes.map((w) => w.method),
    ["QUEUE", "SQUASH"],
  );
  assert.equal(s.batch().steps[1].result, sha);
  assert.equal(s.tasks[3].delivery?.lifecycle?.mergeSha, sha);
  assert.equal(s.tasks[3].delivery?.lifecycle?.release, undefined);
});
for (const reason of [
  "head",
  "target",
  "withdrawn",
  "failed",
  "removed",
  "stop",
  "access",
  "external",
  "wrong tree",
  "disk",
]) {
  test(
    "ordered batch pauses on " + reason + " without any later submission",
    async (t) => {
      const s = scenario(t);
      await s.approve();
      switch (reason) {
        case "head":
          s.rows[1].head = "e".repeat(40);
          break;
        case "target":
          s.rows[1].base = "e".repeat(40);
          break;
        case "withdrawn":
          s.rows[1].evidence = "new reviewer";
          break;
        case "failed":
          s.rows[1].blockers.push("Failed check");
          break;
        case "removed":
          s.rows[0].entry = undefined;
          break;
        case "stop":
          await s.stop();
          break;
        case "access":
          s.sim.offline = true;
          break;
        case "external":
          s.merge(1);
          s.rows[1].head = "e".repeat(40);
          break;
        case "wrong tree":
          s.merge();
          s.rows[0].result!.tree = "e".repeat(40);
          break;
        case "disk":
          s.merge();
          s.sim.local = false;
          break;
      }
      await s.next();
      await s.next();
      assert.ok(s.batch().paused);
      if (reason === "head") {
        s.merge();
        await s.next();
        assert.equal(s.batch().steps[0].result, sha);
      }
      assert.equal(s.writes.length, 1);
    },
  );
}
test("restart reconciles lost queue and direct replies without replaying or advancing unsent steps", async (t) => {
  const s = scenario(t);
  s.sim.lose = true;
  await s.approve();
  s.restart();
  await s.next();
  assert.equal(s.batch().steps[0].entry, "q");
  s.merge();
  await s.next();
  await s.next();
  assert.equal(s.writes.length, 1);
  assert.ok(s.batch().paused);
  const p = await s.preview(s.choices.slice(1));
  await s.approve(p.token);
  s.restart();
  await s.next();
  await s.next();
  assert.equal(s.writes.length, 2);
  assert.equal(s.batch().steps[0].result, sha);
});
test("rate-limited reads back off even on explicit refresh", async (t) => {
  const s = scenario(t);
  s.sim.limited = true;
  await s.report();
  const calls = s.requests();
  await s.report();
  assert.equal(s.requests(), calls);
});

test("an unconfirmed submission needs inspection before another preview and never silently rejoins", async (t) => {
  const s = scenario(t);
  await s.approve();
  await s.stop();
  await assert.rejects(s.inspect(), /current PR/);
  s.rows[0].entry = undefined;
  await assert.rejects(s.preview(), /Inspect the previous/);
  await s.inspect();
  await s.preview();
  assert.equal(s.writes.length, 1);
});
test("switching accounts revokes previews and any remaining submissions", async (t) => {
  const s = scenario(t);
  const p = await s.preview();
  s.changeAccount();
  await assert.rejects(s.approve(p.token), /changed/);
  await s.approve();
  s.changeAccount();
  s.merge();
  await s.next();
  await s.next();
  assert.equal(s.writes.length, 1);
  assert.match(s.batch().paused!, /Account changed/);
});
test("an approved prefix ends at the selected repository even when the next one is ready", async (t) => {
  const s = scenario(t);
  await s.approve((await s.preview(s.choices.slice(0, 1))).token);
  s.merge();
  await s.next();
  await s.next();
  assert.equal(s.writes.length, 1);
  assert.equal(eligible((await s.report()).rows)[0].project, "api");
});

test("restart during an acknowledged queue entry tracks the merge but requires fresh approval for the rest", async (t) => {
  const s = scenario(t);
  await s.approve();
  s.restart();
  await s.next();
  assert.match(s.batch().paused!, /restarted/);
  s.merge();
  await s.next();
  await s.next();
  assert.equal(s.batch().steps[0].result, sha);
  assert.equal(s.writes.length, 1);
  assert.deepEqual(
    (await s.preview(s.choices.slice(1))).steps.map((x) => x.node),
    ["api"],
  );
});
test("an interrupted ready request reconciles the open PR without a repeat mutation", async (t) => {
  const s = scenario(t);
  Object.assign(s.rows[0], {
    stage: "draft",
    canReady: true,
    blockers: ["Draft PR"],
  });
  const preview = await s.ready();
  s.sim.lose = true;
  await s.approve(preview.mergePreview!.token);
  assert.equal(s.tasks[1].delivery?.pendingReady, undefined);
  assert.equal(s.tasks[1].delivery?.lifecycle?.stage, "open");
  assert.deepEqual(
    s.writes.map((w) => w.method),
    ["READY"],
  );
});
test("a queue check failure blocks even before GitHub removes the entry", async () => {
  const { pr, read } = github();
  pr.mergeQueue = { id: "queue", configuration: { mergeMethod: "MERGE" } };
  pr.mergeQueueEntry = Object.assign(
    { id: "entry", position: 1, state: "AWAITING_CHECKS" },
    { headCommit: { oid: sha, statusCheckRollup: { state: "FAILURE" } } },
  );
  const observed = await read();
  assert.equal(observed.queueChecks, "FAILURE");
  assert.match(observed.blockers.join(), /Queue checks failed/);
});
