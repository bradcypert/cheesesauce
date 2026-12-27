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
test("missing annotations, statuses and later comment pages preserve verified feedback", async () => {
  const host = new GitHubHost(
    async () => {},
    async (endpoint) => {
      if (endpoint.includes("/check-runs?"))
        return {
          check_runs: [
            {
              id: 1,
              name: "Linux",
              conclusion: "failure",
              output: { annotations_count: 1, title: "Compilation failed" },
            },
          ],
        };
      if (endpoint.includes("/annotations") || endpoint.includes("/status?"))
        throw Error("Unavailable");
      if (endpoint.includes("/reviews"))
        return [{ id: 11, body: "Please add tests" }];
      if (endpoint.includes("/pulls/44/comments")) {
        if (endpoint.endsWith("page=2")) throw Error("Timeout");
        return Array.from({ length: 100 }, (_, id) => ({ id, body: "Inline" }));
      }
      return [];
    },
  );
  const result = await host.feedback(target, { number: 44, url: "" });
  assert.equal(result.items.length, 102);
  assert.equal(
    result.items.find((s) => s.id === "review-11")?.text,
    "Please add tests",
  );
  assert.equal(
    result.items.find((s) => s.id === "check-1")?.text,
    "Compilation failed",
  );
  assert.equal(result.warnings.length, 3);
  assert.match(result.warnings.join(" "), /annotations/);
});
test("exactly 1,000 comments are complete and additional pages are explicitly limited", async () => {
  let extra = false;
  const host = new GitHubHost(
    async () => {},
    async (url) => {
      if (url.includes("/status?")) return { statuses: [] };
      if (url.includes("/check-runs?")) return { check_runs: [] };
      if (!url.includes("/issues/44/comments")) return [];
      const page = Number(new URLSearchParams(url.split("?")[1]).get("page"));
      if (page === 11) return extra ? [{ id: 1001, body: "Extra" }] : [];
      return Array.from({ length: 100 }, (_, i) => ({
        id: 100 * (page - 1) + i,
        body: "Comment",
      }));
    },
  );
  const pull = { number: 44, url: "" };
  const exact = await host.feedback(target, pull);
  assert.equal(exact.items.length, 1000);
  assert.deepEqual(exact.warnings, []);
  extra = true;
  const limited = await host.feedback(target, pull);
  assert.equal(limited.items.length, 1000);
  assert.match(limited.warnings[0], /limited/);
});
test("common embedded credentials block delivery previews", () => {
  assert.throws(() => checkText("password=" + "x".repeat(30)), /credential/);
  const url = new URL("https://example.invalid");
  url.username = "fixture";
  url.password = crypto.randomUUID();
  assert.throws(() => checkText(url.href), /credential/);
  checkText("No secrets in this message");
});

test("GitHub verifies the exact authored PR and its source without treating the PR tip as a fork of the target tip", async () => {
  const head = "a".repeat(40),
    base = "b".repeat(40);
  const source = {
    ...target,
    start: head,
    head,
    branch: "feature/ci#1",
    existingPull: 44,
  };
  const current = {
    ...pr,
    user: { id: 1 },
    head: {
      ref: source.branch,
      repo: { id: 42, full_name: "org/repo" },
      sha: head,
    },
    base: { ref: "main", repo: { id: 42 } },
  };
  const host = new GitHubHost(
    async () => {},
    async (path, method) => {
      assert.notEqual(method, "POST");
      if (path === "user") return { id: 1, login: "dev" };
      if (path === "repos/org/repo")
        return { id: 42, full_name: "org/repo", visibility: "private" };
      if (path.endsWith("/branches/main")) return { commit: { sha: base } };
      if (path.includes("/matching-refs/heads/feature/ci%231?"))
        return [{ ref: "refs/heads/" + source.branch, object: { sha: head } }];
      if (path === "repos/org/repo/pulls/44") return current;
      assert.fail("Unexpected endpoint " + path);
    },
  );
  const remote = await host.inspect(source);
  assert.equal(remote.baseHead, base);
  assert.equal(remote.remoteHead, head);
  assert.equal(remote.existing?.number, 44);
  await assert.rejects(host.draft(source, "New PR", ""), /already/);
  current.head.repo.id = 4;
  await assert.rejects(host.inspect(source), /source branch/);
  current.head.repo.id = 42;
  current.user.id = 11;
  await assert.rejects(host.inspect(source), /author/);
  current.user.id = 1;
  current.state = "closed";
  await assert.rejects(host.inspect(source), /closed/);
  current.state = "open";
  current.head.sha = base;
  await assert.rejects(host.inspect(source), /updating/);
});

test("target-only GitHub observations skip PR discovery, explain missing branches and respect rate limits", async () => {
  const { NotFound, RateLimited } = await import("../src/issues/tracker");
  const { Deliveries } = await import("../src/delivery/service");
  let reads = 0;
  const sha = "a".repeat(40);
  const host = new GitHubHost(
    async () => assert.fail(),
    async (path, method) => {
      assert.ok(!method || method === "GET");
      if (path === "user") return { id: 1, login: "dev" };
      if (path === "repos/org/repo")
        return { id: 42, full_name: "org/repo", visibility: "private" };
      assert.equal(path, "repos/org/repo/branches/release%2Fnext");
      if (++reads === 1) return { commit: { sha } };
      if (reads === 2) throw new NotFound();
      throw new RateLimited("rate limit");
    },
  );
  const service = new Deliveries(host);
  const observe = () =>
    service.observe(
      { ...target, start: sha, head: sha, base: "release/next", branch: "" },
      "unused",
    );
  assert.equal((await observe()).baseHead, sha);
  await assert.rejects(observe(), /missing on GitHub/);
  await assert.rejects(observe(), /rate limit/);
  await assert.rejects(observe(), /rate limit/);
  assert.equal(reads, 3);
});
