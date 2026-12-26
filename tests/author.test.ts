import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { journal } from "../src/workspace/journal";
import { GitHub } from "../src/issues/github";
import { GitHubAuthor, authoredPage } from "../src/reading/github-author";
import { Discovery } from "../src/workspace/discovery";
import { Replies } from "../src/reading/replies";
import { combine, taskItem } from "../src/workspace/model";
import { replyKey } from "../src/reading/author";
import { parsePatch } from "../src/review/diff";
import type { Task } from "../src/tasks/types";
import type { PullData, Source } from "../src/reading/types";
import type { AgentProvider, Turn } from "../src/provider";
import type { Api } from "../src/issues/github";
import { Rejected } from "../src/issues/tracker";
const owner = { provider: "agent", account: "local" };
const user = { name: "dev", id: "8" };
const source: Source = { kind: "pull", ticket: "open" };
const head = "a".repeat(40),
  base = "b".repeat(40);
const key = {
  host: "github",
  account: "8",
  repository: "org/example",
  repositoryId: "9",
  number: 7,
};
const url = "https://github.com/org/example/pull/7";
function fixture() {
  const comment = (id: number, mine = false, body = "Please add a test") => ({
    fullDatabaseId: String(id),
    viewerDidAuthor: mine,
    author: { login: mine ? "dev" : "amy" },
    body,
    updatedAt: "2026-01-01",
  });
  const t = {
    id: "thread",
    path: "x.ts",
    line: 1,
    diffSide: "RIGHT",
    isResolved: false,
    isOutdated: false,
    comments: {
      totalCount: 2,
      nodes: [comment(11), comment(12, false, "How about a blank key?")],
    },
  };
  const checks = {
    totalCount: 3,
    nodes: [
      {
        name: "Windows",
        conclusion: "FAILURE",
        isRequired: false,
        detailsUrl: "https://github.com/org/example/actions/runs/5/job/99",
      },
      { context: "Coverage", state: "PENDING" },
      { context: "Style", state: "SUCCESS" },
    ],
  };
  const commit = { oid: head, statusCheckRollup: { contexts: checks } };
  const pr = {
    title: "Open elsewhere",
    number: 7,
    state: "OPEN",
    viewerDidAuthor: true,
    updatedAt: "2026-05-01",
    headRefOid: head,
    baseRefOid: base,
    isDraft: true,
    mergeable: "CONFLICTING",
    mergeStateStatus: "DIRTY",
    reviewDecision: "CHANGES_REQUESTED",
    repository: {
      databaseId: 9,
      nameWithOwner: "org/example",
      isPrivate: true,
    },
    commits: { nodes: [{ commit }] },
    reviewThreads: {
      totalCount: 3,
      nodes: [
        t,
        { ...t, id: "resolved", isResolved: true },
        {
          ...t,
          id: "waiting",
          comments: { totalCount: 1, nodes: [comment(50, true, "waiting")] },
        },
      ],
    },
  };
  const state = {
    pr,
    comment,
    t,
    commit,
    checks,
    account: 8,
    denied: false,
    lost: false,
    reject: false,
    logs: [] as string[],
    sent: [] as { path: string; body: unknown }[],
    turns: [] as string[],
  };
  const api: Api = async (path, method, body) => {
    if (path === "user") return { id: state.account, login: "dev" };
    if (path === "repos/org/example/pulls/7")
      return {
        state: "open",
        number: 7,
        user: { id: 8 },
        base: { repo: { id: 9, full_name: key.repository } },
      };
    if (path === "graphql") {
      if (state.denied) throw new Rejected("denied");
      const query = (body as { query: string }).query;
      assert.match(query, /^query /);
      return structuredClone({
        data: {
          viewer: {
            databaseId: state.account,
            login: "dev",
            pullRequests: { nodes: [pr], pageInfo: { hasNextPage: false } },
          },
          repository: { pullRequest: pr },
        },
      });
    }
    if (path.startsWith("search/issues")) return { items: [], total_count: 0 };
    assert.equal(method, "POST");
    state.sent.push({ path, body });
    if (state.reject) throw new Rejected("denied");
    const text = (body as { body: string }).body;
    t.comments.nodes.push(comment(13, true, text));
    t.comments.totalCount++;
    if (state.lost) throw Error("Network");
    return { user: { id: 8 }, id: 13, in_reply_to_id: 11, body: text };
  };
  const host = new GitHubAuthor(api, async (repo, job) => {
    state.logs.push(repo + job);
    return "failed step";
  });
  const agent = {
    info: () => ({
      id: owner.provider,
      active: owner.account,
      models: [{ id: "m" }],
      capabilities: { readOnly: true },
    }),
    run: async (turn: Turn) => {
      state.turns.push(turn.text);
      turn.onText(JSON.stringify({ reply: "We should cover that case." }));
    },
  } as unknown as AgentProvider;
  const book = journal(new DatabaseSync(":memory:"));
  const store = { provider: "review", account: "private" };
  const open = async () => {
    const pull = {
      key,
      head: pr.headRefOid,
      base,
      mine: true,
      files: parsePatch(
        "diff --git a/x.ts b/x.ts\n@@ -1 +1 @@\n-old()\n+trim()",
      ),
      body: "private description",
    } as PullData;
    pull.authorDetails = await host.details(pull);
    const r = new Replies(pull, host, book, store, owner, [agent], () => true);
    const preview = async () =>
      (
        await r.handle({
          type: "previewReply",
          source,
          body: "I agree",
          thread: t.id,
        })
      ).replyPreview!.token;
    const send = (token: string) =>
      r.handle({ type: "sendReply", source, token });
    return { r, preview, send, pull };
  };
  return { api, host, state, open, book, store };
}
test("Home discovers external PRs with independent CI, thread and merge signals and drops inaccessible rows", async () => {
  const { api, state } = fixture();
  const discovery = new Discovery([new GitHub(api)], () => []);
  const scan = async () =>
    (await discovery.discover(false)).flatMap((s) => s.rows);
  const [row] = await scan();
  assert.equal(row.url, url);
  assert.deepEqual(row.authored, {
    draft: true,
    failed: ["Windows"],
    blockers: ["Merge conflicts"],
    review: "Changes requested",
    running: 1,
    unanswered: 1,
    waiting: 1,
    warnings: [],
  });
  state.t.isOutdated = true;
  assert.equal((await scan())[0].authored?.unanswered, 1);
  state.t.isResolved = true;
  state.commit.oid = base;
  const result = (await scan())[0].authored!;
  assert.equal(result.unanswered, 0);
  assert.deepEqual(result.failed, []);
  assert.match(result.warnings.join(" "), /unavailable/);
  state.denied = true;
  assert.deepEqual(await scan(), []);
});
test("a linked delivery and a discovered PR share one row only for the same account and repository", async () => {
  const { api } = fixture();
  const row = (await authoredPage(api, user)).items[0];
  const task = {
    id: "task",
    scope: row.scope,
    phase: "review",
    issue: { display: "Local", title: "Linked" },
    updated: 0,
    delivery: {
      pull: { url, number: 7 },
      destination: { account: "8", repositoryId: "9" },
    },
  } as unknown as Task;
  const items = () =>
    combine(
      [taskItem(task)],
      [task],
      [row, { ...row, id: "duplicate", authored: undefined }],
      {},
    );
  assert.equal(items().length, 1);
  assert.equal(items()[0].source?.task, "task");
  task.delivery!.destination!.account = "dev (8)";
  assert.equal(items().length, 1);
  task.delivery!.destination!.account = "other";
  assert.equal(items().length, 2);
});
test("URL and log access require ownership, current head and a matching failed job", async () => {
  const { host, state, open } = fixture();
  assert.deepEqual(await host.resolve(url), key);
  await assert.rejects(host.resolve(url.replace("github.com", "other.com")));
  const { r } = await open();
  await assert.rejects(r.handle({ type: "failedLog", source, job: "100" }));
  assert.equal(
    (await r.handle({ type: "failedLog", source, job: "99" })).text,
    "failed step",
  );
  state.account = 13;
  await assert.rejects(host.resolve(url));
  await assert.rejects(r.handle({ type: "failedLog", source, job: "99" }));
  assert.deepEqual(state.logs, ["org/example99"]);
});
test("agent gets only the selected conversation and opted-in line and cannot submit", async () => {
  const { state, open, book, store } = fixture();
  book.save(store, replyKey("thread"), "private draft");
  const { r } = await open();
  for (const includeLine of [false, true]) {
    const answer = await r.handle({
      type: "suggestReply",
      source,
      thread: "thread",
      model: "m",
      guidance: "Be brief",
      includeLine,
    });
    assert.match(answer.suggestion!, /cover/);
    const prompt = state.turns.at(-1)!;
    assert.equal(prompt.includes("trim()"), includeLine);
    assert.match(prompt, /How about a blank/);
    assert.doesNotMatch(prompt, /private draft|private description|waiting/);
  }
  assert.equal(state.sent.length, 0);
  assert.equal(book.read(store)[replyKey("thread")], "private draft");
});
for (const field of [
  "head",
  "base",
  "comment",
  "resolution",
  "account",
  "author",
  "access",
  "closed",
]) {
  test("confirmed reply refuses changed " + field, async () => {
    const { state, open } = fixture();
    const { preview, send } = await open();
    const token = await preview();
    if (field === "head") state.pr.headRefOid = base;
    if (field === "base") state.pr.baseRefOid = head;
    if (field === "comment")
      state.t.comments.nodes[1].body = "Another question";
    if (field === "resolution") state.t.isResolved = true;
    if (field === "account") state.account = 2;
    if (field === "author") state.pr.viewerDidAuthor = false;
    if (field === "access") state.denied = true;
    if (field === "closed") state.pr.state = "CLOSED";
    await assert.rejects(send(token));
    assert.equal(state.sent.length, 0);
  });
}
test("preview pins the top-level comment and body, and a confirmation is single use", async () => {
  const { state, open } = fixture();
  const { preview, send } = await open();
  const token = await preview();
  assert.equal(state.sent.length, 0);
  const results = await Promise.allSettled([send(token), send(token)]);
  assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
  await assert.rejects(send(token));
  assert.deepEqual(state.sent, [
    {
      path: "repos/org/example/pulls/7/comments/11/replies",
      body: { body: "I agree" },
    },
  ]);
});
test("lost reply blocks duplicates across restart, verifies the exact author and text and keeps a newer draft", async () => {
  const { state, open, book, store } = fixture();
  state.lost = true;
  const { preview, send } = await open();
  assert.ok((await send(await preview())).pendingReply);
  book.save(store, replyKey("thread"), "newer draft");
  const next = await open();
  await assert.rejects(next.preview(), /unconfirmed/);
  const last = state.t.comments.nodes.at(-1)!;
  const recover = () => next.r.handle({ type: "recoverReply", source });
  last.viewerDidAuthor = false;
  assert.ok((await recover()).pendingReply);
  last.viewerDidAuthor = true;
  last.body = "other";
  assert.ok((await recover()).pendingReply);
  last.body = "I agree";
  assert.ok((await recover()).replied);
  assert.equal(book.read(store)[replyKey("thread")], "newer draft");
  assert.equal(state.sent.length, 1);
});
test("incomplete threads cannot be posted to and a definitive rejection permits a fresh preview", async () => {
  const { state, open } = fixture();
  state.t.comments.totalCount++;
  await assert.rejects((await open()).preview(), /complete/);
  state.t.comments.totalCount--;
  state.reject = true;
  const { preview, send } = await open();
  await assert.rejects(send(await preview()), /rejected/);
  assert.ok(await preview());
});
test("a delayed GitHub refresh cannot post the same confirmed reply twice", async () => {
  const { state, open } = fixture();
  const first = await open(),
    second = await open();
  const p = await first.preview(),
    q = await second.preview();
  await first.send(p);
  state.t.comments.nodes.pop();
  state.t.comments.totalCount--;
  await assert.rejects(second.send(q), /already sent/);
  assert.equal(state.sent.length, 1);
});
test("required and optional CI failures are distinct, with explicit gaps in coverage", async () => {
  const { state, open } = fixture();
  state.pr.mergeable = "MERGEABLE";
  state.pr.mergeStateStatus = "CLEAN";
  state.checks.totalCount = 123;
  const optional = (await open()).pull.authorDetails!;
  assert.deepEqual(optional.summary.blockers, []);
  assert.equal(optional.checks[0].required, false);
  assert.match(optional.summary.warnings.join(" "), /100 checks/);
  state.checks.nodes[0].isRequired = true;
  assert.deepEqual((await open()).pull.authorDetails!.summary.blockers, [
    "Required check failed",
  ]);
});
