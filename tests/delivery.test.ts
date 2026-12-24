import { test } from "node:test";
import assert from "node:assert/strict";
import { GitHubHost } from "../src/delivery/github";
import { checkText } from "../src/delivery/git";
const target = {
  repository: "org/repo",
  base: "main",
  branch: "cheesesauce/12345678-abc",
  start: "base",
  head: "approved",
};
const pr = {
  number: 44,
  state: "open",
  draft: true,
  head: {
    ref: target.branch,
    sha: "approved",
    repo: { full_name: "org/repo" },
  },
  base: { ref: "main" },
};
test("GitHub binds draft creation to the published branch, PR and authenticated destination", async () => {
  let submitted: unknown;
  const host = new GitHubHost(
    async () => {},
    async (endpoint, method, body) => {
      if (endpoint === "user") return { id: 1, login: "dev" };
      if (endpoint === "repos/org/repo")
        return { id: 42, full_name: "org/repo", visibility: "public" };
      if (endpoint.endsWith("branches/main"))
        return { commit: { sha: "base" } };
      if (endpoint.includes("matching-refs"))
        return [
          { ref: "refs/heads/" + target.branch, object: { sha: "approved" } },
        ];
      if (endpoint.includes("pulls?state=all&head=org%3A")) return [pr];
      assert.equal(method, "POST");
      assert.equal(endpoint, "repos/org/repo/pulls");
      submitted = body;
      return pr;
    },
  );
  const remote = await host.inspect(target);
  assert.equal(remote.destination.visibility, "public");
  assert.equal(remote.remoteHead, "approved");
  assert.equal(remote.existing?.number, 44);
  const pull = await host.draft(target, "A title", "Details");
  assert.equal(pull.url, "https://github.com/org/repo/pull/44");
  assert.deepEqual(submitted, {
    head: target.branch,
    base: "main",
    draft: true,
    title: "A title",
    body: "Details",
  });
  await assert.rejects(
    host.open({ ...pull, url: "https://github.com.example.org/repo/pull/44" }),
  );
});
test("feedback collects failed job logs, annotations, statuses, reviews and both comment streams", async () => {
  const host = new GitHubHost(
    async () => {},
    async (endpoint) => {
      if (endpoint.includes("/check-runs?"))
        return {
          check_runs: [
            {
              id: 1,
              name: "linux",
              conclusion: "failure",
              app: { slug: "github-actions" },
              details_url: "https://github.com/org/repo/actions/runs/2/job/10",
              output: { annotations_count: 1 },
            },
            { id: 2, conclusion: "success" },
            { id: 3 },
          ],
        };
      if (endpoint.includes("/annotations"))
        return [{ path: "a.ts", start_line: 3, message: "type mismatch" }];
      if (endpoint.includes("/status?"))
        return {
          statuses: [
            {
              id: 7,
              context: "test",
              state: "error",
              description: "test failed",
            },
          ],
        };
      if (endpoint.includes("/reviews?"))
        return [{ id: 5, state: "CHANGES_REQUESTED", body: "Please revise" }];
      return [
        {
          id: 9,
          user: { login: "a" },
          body: "fix this",
          path: endpoint.includes("/pulls/") ? "a.ts" : undefined,
          line: 3,
        },
      ];
    },
    async (repo, job) => {
      assert.equal(job, "10");
      assert.equal(repo, "org/repo");
      return "build failed\nAuthorization: hidden-value";
    },
  );
  const data = await host.feedback(target, { number: 44, url: "" });
  assert.equal(data.passed, 1);
  assert.equal(data.running, 1);
  assert.equal(data.items.length, 5);
  assert.equal(new Set(data.items.map((i) => i.id)).size, 5);
  assert.match(data.items[0].text, /build failed.*a.ts:3 type mismatch/s);
  assert.doesNotMatch(data.items[0].text, /hidden-value/);
});
test("common embedded credentials block delivery previews", () => {
  assert.throws(() => checkText("password=" + "x".repeat(30)), /credential/);
  const url = new URL("https://example.invalid");
  url.username = "fixture";
  url.password = crypto.randomUUID();
  assert.throws(() => checkText(url.href), /credential/);
  checkText("No secrets in this message");
});
