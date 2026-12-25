import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { journal } from "../src/workspace/journal";
import { GitHubReviews } from "../src/reading/github";
import { Reading } from "../src/reading/service";
import { anchor } from "../src/review/diff";
import { revision } from "../src/reading/publication";
import { Rejected } from "../src/issues/tracker";
import type {
  Launch,
  ReviewDraft,
  Verdict,
  PullKey,
} from "../src/reading/types";
const key: PullKey = {
  host: "github",
  account: "7",
  repository: "org/app",
  repositoryId: "8",
  number: 9,
};
const owner = { provider: "agent", account: "account" };
const head = "a".repeat(40),
  base = "b".repeat(40),
  merge = "c".repeat(40),
  next = "d".repeat(40);
const path = "repos/org/app/pulls/9";
type Body = {
  commit_id: string;
  body?: string;
  event: string;
  comments?: Record<string, unknown>[];
};
async function setup() {
  const db = new DatabaseSync(":memory:");
  const state = {
    head,
    base,
    merge,
    actor: 7,
    closed: false,
    pending: false,
    patch: "@@ -1,2 +1,2 @@\n-old\n-gone\n+new\n+last",
    lost: false,
    push: false,
    wrong: false,
    reject: false,
    diverged: false,
    writes: [] as Body[],
    reviews: [] as Record<string, unknown>[],
    comments: [] as Record<string, unknown>[],
  };
  const host = new GitHubReviews(async (url, method = "GET", body) => {
    const route = url.split("?")[0];
    if (method !== "GET") {
      assert.equal(route, path + "/reviews");
      assert.equal(method, "POST");
      const b = body as Body;
      state.writes.push(b);
      if (state.reject) throw new Rejected("Forbidden");
      const r = {
        id: 27,
        commit_id: b.commit_id,
        user: { id: 7, login: "dev" },
        state: (
          {
            APPROVE: "APPROVED",
            COMMENT: "COMMENTED",
            REQUEST_CHANGES: "CHANGES_REQUESTED",
          } as Record<string, string>
        )[b.event],
        body: b.body ?? "",
        html_url: "https://github.com/org/app/pull/9#pullrequestreview-27",
      };
      state.reviews.push(r);
      state.comments = b.comments ?? [];
      if (state.push) state.head = next;
      if (state.lost) throw Error("Connection lost");
      return state.wrong ? { ...r, user: { id: 10, login: "other" } } : r;
    }
    if (route === "user") return { id: state.actor, login: "dev" };
    if (route === path)
      return {
        state: state.closed ? "closed" : "open",
        number: 9,
        title: "Fix",
        user: { login: "other" },
        head: { sha: state.head, ref: "feature" },
        base: {
          sha: state.base,
          ref: "main",
          repo: { id: 8, full_name: "org/app" },
        },
        changed_files: 1,
      };
    if (route === path + "/reviews")
      return state.pending
        ? [{ id: 21, state: "PENDING", user: { id: 7, login: "dev" } }]
        : state.reviews;
    if (route === path + "/reviews/27/comments") return state.comments;
    if (route.includes("/compare/" + head + "..."))
      return {
        merge_base_commit: { sha: state.diverged ? merge : head },
        files: [
          {
            filename: "test.ts",
            patch: "@@ -1 +1 @@\n-x\n+y",
            additions: 1,
            deletions: 1,
          },
        ],
      };
    if (route.includes("/compare/"))
      return { merge_base_commit: { sha: state.merge } };
    if (route === path + "/files")
      return [
        {
          filename: "code.ts",
          previous_filename: "old.ts",
          patch: state.patch,
          additions: 2,
          deletions: 2,
        },
      ];
    if (route.endsWith("check-runs")) return { check_runs: [] };
    return [];
  });
  const make = () =>
    new Reading(
      new Map([["github", host]]),
      () => [],
      {
        async run() {
          throw Error("Unexpected execution");
        },
      },
      "unused",
      journal(db),
    );
  let service = make();
  const open = async () =>
    (await service.handle(owner, { type: "open", key })).launch!;
  let launch = await open();
  const start = launch;
  const notes: ReviewDraft[] = ["first", "next", "private", "ignored"].map(
    (id, i) => ({
      id,
      private: i === 2,
      text: id + " feedback",
      version: revision(launch.pull),
      point: anchor(
        launch.pull.files,
        { file: 0, row: i === 0 ? 1 : 3, end: i === 0 ? 2 : 3 },
        1,
      ),
    }),
  );
  const save = async () =>
    service.handle(owner, {
      source: launch.source,
      type: "save",
      key: "notes",
      value: JSON.stringify(notes),
    });
  await save();
  const preview = async (
    verdict: Verdict = "comment",
    ids = ["first", "next"],
    summary = "Summary",
  ) =>
    (
      await service.handle(owner, {
        type: "previewReview",
        source: launch.source,
        verdict,
        ids,
        summary,
      })
    ).submission!;
  const send = async (token: string) =>
    (
      await service.handle(owner, {
        type: "submitReview",
        source: launch.source,
        token,
      })
    ).publication!;
  const recover = async () =>
    (
      await service.handle(owner, {
        type: "recoverReview",
        source: launch.source,
      })
    ).publication!;
  const restart = async () => {
    service.close();
    service = make();
    return (launch = await open());
  };
  const since = async () =>
    (
      await service.handle(owner, {
        type: "sinceReview",
        source: launch.source,
      })
    ).launch!;
  return {
    state,
    start,
    notes,
    save,
    open,
    preview,
    send,
    recover,
    restart,
    since,
    service,
  };
}
for (const [decision, event] of [
  ["approve", "APPROVE"],
  ["comment", "COMMENT"],
  ["changes", "REQUEST_CHANGES"],
] as const) {
  test(
    "submit " +
      decision +
      " only on confirmation, pinned to the exact GitHub diff",
    async () => {
      const { state, preview, send, restart } = await setup();
      const p = await preview(decision);
      assert.equal(p.login, "dev");
      assert.equal(state.writes.length, 0);
      const result = await send(p.token);
      assert.equal(result.receipt?.id, 27);
      assert.deepEqual(state.writes, [
        {
          body: "Summary",
          event,
          commit_id: head,
          comments: [
            {
              body: "first feedback",
              path: "code.ts",
              line: 2,
              side: "LEFT",
              start_line: 1,
              start_side: "LEFT",
            },
            { body: "next feedback", path: "code.ts", line: 1, side: "RIGHT" },
          ],
        },
      ]);
      await assert.rejects(send(p.token), /Preview/);
      const again = await restart();
      assert.equal(again.publication?.baseline?.head, head);
      assert.deepEqual(
        JSON.parse(again.memory.notes).map((d: ReviewDraft) => d.id),
        ["private", "ignored"],
      );
      assert.equal(state.writes.length, 1);
    },
  );
}
test("lost response survives restart, verifies inline details and never posts twice", async () => {
  const { state, preview, send, recover, restart } = await setup();
  state.lost = true;
  const p = await preview();
  assert.ok((await send(p.token)).pending);
  state.head = next;
  assert.ok((await restart()).publication?.pending);
  await assert.rejects(preview("approve", []), /unconfirmed/);
  state.comments[0].body = "other";
  assert.ok((await recover()).pending);
  state.comments[0].body = "first feedback";
  assert.equal((await recover()).receipt?.head, head);
  assert.equal((await restart()).publication?.baseline?.head, head);
  assert.equal(state.writes.length, 1);
});
test("a pending GitHub review, private note, missing summary and changed selection all fail closed", async () => {
  const { preview, state, notes, save, send } = await setup();
  state.pending = true;
  await assert.rejects(preview(), /pending/);
  state.pending = false;
  await assert.rejects(preview("comment", ["private"]));
  await assert.rejects(preview("changes", [], " "));
  await assert.rejects(preview("comment", [], ""));
  const p = await preview();
  notes[0].text = "updated";
  await save();
  await assert.rejects(send(p.token), /changed/);
  assert.equal(state.writes.length, 0);
});
for (const field of [
  "actor",
  "closed",
  "head",
  "base",
  "merge",
  "patch",
  "pending",
] as const) {
  test(
    "invalidate a review when " + field + " changes before confirmation",
    async () => {
      const { state, preview, send, restart } = await setup();
      const p = await preview();
      if (field === "actor") state.actor = 11;
      else if (field === "closed" || field === "pending") state[field] = true;
      else if (field === "patch")
        state.patch = state.patch.replace("new", "wrong");
      else state[field] = next;
      await assert.rejects(send(p.token));
      assert.equal(state.writes.length, 0);
      state.actor = 7;
      state.closed = false;
      assert.equal(JSON.parse((await restart()).memory.notes).length, 4);
    },
  );
}
test("a concurrent push preserves the submitted head, return diff is read-only and rejects force-push divergence", async () => {
  const { state, preview, send, restart, since } = await setup();
  state.push = true;
  const receipt = await send((await preview()).token);
  assert.ok(receipt.changed);
  const full = await restart();
  assert.equal(full.pull.head, next);
  assert.equal(full.publication?.baseline?.head, head);
  const delta = await since();
  assert.equal(delta.pull.files[0].path, "test.ts");
  assert.equal(delta.pull.mergeBase, head);
  state.diverged = true;
  await assert.rejects(since(), /diverged/);
});
test("same-time confirmations, malformed responses and rejected writes cannot silently duplicate a review", async () => {
  const { preview, send, state, recover } = await setup();
  state.reject = true;
  await assert.rejects(send((await preview()).token), /rejected/);
  state.reject = false;
  state.wrong = true;
  const p = await preview("approve", [], "");
  const result = await Promise.allSettled([send(p.token), send(p.token)]);
  assert.equal(result.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(state.writes.length, 2);
  assert.equal((await recover()).receipt?.id, 27);
  await assert.rejects(preview("approve", [], ""), /already/);
});
test("Home rechecks recent PRs without an outstanding request, hides revoked access and preserves the explicit review point", async () => {
  const { service, start, state, open } = await setup();
  await service.handle(owner, { type: "markReviewed", source: start.source });
  state.head = next;
  const feeds = [{ name: "GitHub · Review requests", owner: "7", rows: [] }];
  const scan = async () =>
    (await service.recent.revisit(owner, feeds)).flatMap((s) => s.rows);
  assert.match((await scan())[0].reason!, /New commits/);
  assert.equal((await open()).publication?.baseline?.head, head);
  assert.match((await scan())[0].reason!, /New commits/);
  const cached = (await scan())[0];
  state.actor = 99;
  assert.deepEqual(await scan(), []);
  const afterRevocation = await service.recent.revisit(owner, [
    { ...feeds[0], rows: [cached] },
  ]);
  assert.deepEqual(
    afterRevocation.flatMap((feed) => feed.rows),
    [],
  );
});
test("a return comparison cannot write or outlive the full review", async () => {
  const { service, start, state, open } = await setup();
  await service.handle(owner, { type: "markReviewed", source: start.source });
  state.head = next;
  const reopened = await open();
  const { source } = (
    await service.handle(owner, {
      type: "sinceReview",
      source: reopened.source,
    })
  ).launch!;
  await assert.rejects(
    service.handle(owner, {
      type: "previewReview",
      source,
      ids: [],
      summary: "",
      verdict: "approve",
    }),
    /full comparison/,
  );
  await assert.rejects(
    service.handle(owner, { type: "save", source, key: "notes", value: "[]" }),
    /read-only/,
  );
  await service.handle(owner, { type: "close", source: reopened.source });
  await assert.rejects(
    service.handle(owner, { type: "verify", source }),
    /Reopen/,
  );
  assert.equal(state.writes.length, 0);
});
test("a matching review that predates a lost response cannot confirm the new submission", async () => {
  const { state, preview, send, recover } = await setup();
  state.reviews.push({
    id: 26,
    commit_id: head,
    user: { id: 7, login: "dev" },
    state: "APPROVED",
    body: "",
    html_url: "https://github.com/org/app/pull/9#pullrequestreview-26",
  });
  state.lost = true;
  const p = await preview("approve", [], "");
  assert.ok((await send(p.token)).pending);
  state.reviews.pop();
  assert.ok((await recover()).pending);
  assert.equal(state.writes.length, 1);
});
