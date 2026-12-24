import { test } from "node:test";
import assert from "node:assert/strict";
import { GitHubHost } from "../src/delivery/github";
import type { Api } from "../src/issues/github";
const sha = "a".repeat(40),
  head = "b".repeat(40),
  later = "c".repeat(40);
const dest = {
  base: "main",
  repository: "example/demo",
  repositoryId: "21",
  host: "github",
  account: "me",
  visibility: "private",
};
const pull = { number: 123, url: "https://github.com/example/demo/pull/123" };
const merged = {
  number: 123,
  base: { repo: { id: 21 }, ref: "main" },
  head: { sha: head, ref: "topic", repo: null },
  state: "closed",
  merged: true,
  merged_at: "2026-01-01",
  merge_commit_sha: sha,
  merged_by: { login: "test" },
};
const release = {
  tag_name: "v1.0",
  published_at: "2026-02-01",
  draft: false,
  prerelease: false,
};
const check = (api: Api) =>
  new GitHubHost(async () => assert.fail(), api).lifecycle(dest, pull, "topic");
test("lifecycle distinguishes open, draft and closed PRs without treating GitHub's test merge SHA as shipped", async () => {
  for (const [state, draft, expected] of [
    ["open", false, "open"],
    ["open", true, "draft"],
    ["closed", false, "closed"],
  ]) {
    const result = await check(async (path) => {
      assert.match(path, /pulls\/123$/);
      return { ...merged, state, draft, merged: false };
    });
    assert.equal(result.stage, expected);
    assert.equal(result.mergeSha, undefined);
  }
  await assert.rejects(
    check(async () => ({ ...merged, number: 11 })),
    /verify/,
  );
  await assert.rejects(
    check(async () => ({ ...merged, base: { repo: { id: 33 }, ref: "main" } })),
    /verify/,
  );
});
test("deleted source branch, unrelated release, annotated stable tag and exact release link", async () => {
  const calls: string[] = [];
  let opened = "";
  const host = new GitHubHost(
    async (url) => {
      opened = url;
    },
    async (path, method) => {
      assert.ok(!method || method === "GET");
      const p = path.split("?")[0].replace("repos/example/demo/", "");
      calls.push(p);
      switch (p) {
        case "pulls/123":
          return merged;
        case "releases":
          return [
            { ...release, draft: true },
            { ...release, tag_name: "rc", prerelease: true },
            { ...release, tag_name: "wrong", published_at: "2026-03-01" },
            { ...release, tag_name: "app/v1.0" },
          ];
        case "git/ref/tags/wrong":
          return { object: { type: "commit", sha: head } };
        case "git/ref/tags/app%2Fv1.0":
          return { object: { type: "tag", sha: later } };
        case "git/tags/" + later:
          return { object: { type: "commit", sha: later } };
        case "compare/" + sha + "..." + head:
          return { merge_base_commit: { sha: head } };
        case "compare/" + sha + "..." + later:
          return { merge_base_commit: { sha } };
        default:
          throw Error(p);
      }
    },
  );
  const result = await host.lifecycle(dest, pull, "topic");
  assert.equal(result.stage, "merged");
  assert.equal(result.mergeSha, sha);
  assert.equal(result.release?.tag, "app/v1.0");
  assert.equal(result.incomplete, undefined);
  assert.equal(calls.length, 7);
  await host.openRelease(dest, result.release!.tag);
  assert.equal(
    opened,
    "https://github.com/example/demo/releases/tag/app%2Fv1.0",
  );
});
test("missing or inaccessible tags are inconclusive and a prerelease stays a prerelease", async () => {
  for (const scenario of ["denied", "empty", "missing", "preview", "limit"]) {
    let lookups = 0;
    const result = await check(async (path) => {
      if (path.includes("/pulls/")) return merged;
      if (path.includes("/releases?")) {
        if (scenario === "denied") throw Error("denied");
        if (scenario === "empty") return [];
        return Array(scenario === "limit" ? 14 : 1).fill({
          ...release,
          prerelease: true,
        });
      }
      lookups++;
      if (scenario === "preview") return { object: { type: "commit", sha } };
      throw Error("missing");
    });
    assert.equal(result.stage, "merged");
    assert.equal(
      !!result.incomplete,
      ["denied", "missing", "limit"].includes(scenario),
    );
    assert.equal(!!result.release?.prerelease, scenario === "preview");
    if (scenario === "limit") assert.equal(lookups, 12);
  }
});
