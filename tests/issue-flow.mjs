import { testBacklog } from "./backlog-flow.mjs";
import { testLinear } from "./linear-flow.mjs";
import { testTask } from "./task-flow.mjs";
import assert from "node:assert/strict";

// Replace only gh's transport in the temporary Electron test process.
export async function mockGitHub(app) {
  await app.evaluate(() => {
    const cp = process.getBuiltinModule("node:child_process");
    const original = cp.execFile;
    const projects = [
      {
        id: 451,
        full_name: "northstar/orbit",
        private: false,
        has_issues: true,
      },
      {
        id: 452,
        full_name: "northstar/studio",
        private: true,
        has_issues: true,
      },
    ];
    const names = [
      "Session history disappears after a restart",
      "Keep keyboard focus in the editor after saving",
      "Add a recovery path for expired sessions",
      "Reduce flicker when opening a large diff",
      "Document keyboard shortcuts",
      "Empty states need a clear next action",
      "Cache project metadata between sessions",
    ];
    const issues = names.map((title, i) => ({
      id: i + 200,
      number: 87 - i,
      title,
      html_url: "https://github.com/northstar/orbit/issues/" + (87 - i),
      state: "open",
      comments: i === 0 ? 1 : 0,
      user: { login: ["alex", "sam", "morgan"][i % 3] },
      updated_at: new Date(Date.now() - (i + 1) ** 3 * 1100000).toISOString(),
      labels: [
        {
          name: [
            "bug",
            "accessibility",
            "enhancement",
            "performance",
            "documentation",
            "design",
            "enhancement",
          ][i],
        },
      ],
      assignees: i ? [] : [{ login: "sam" }],
      body: "### What happened\nAfter updating the desktop app, my previous sessions disappeared from the sidebar. The files are still on disk.\n\n### Steps to reproduce\n1. Start a conversation and close the app.\n2. Install an update and reopen it.\n3. Check the recent sessions list.",
    }));
    const code = [
      "// Keyboard commands\n\nexport function shortcut(key: string) {\n  return key.trim().toLowerCase()\n}\n",
      "import { shortcut } from './palette'\nexport const open = shortcut('Open')\n",
      "import { shortcut } from './palette'\ntest('trims spaces', () => expect(shortcut(' K ')).toBe('k'))\n",
    ];
    const files = ["src/palette.ts", "src/commands.ts", "src/palette.test.ts"];
    globalThis.writes = [];
    globalThis.checkSharedTask = () => {
      const issue = issues.find((i) => i.number === 87);
      issue.body =
        issue.body.replace(
          "- [ ] Shared CSV writer",
          "- [x] Shared CSV writer",
        ) + "\nTeam note";
      issue.updated_at = new Date().toISOString();
    };
    globalThis.reviewSearches = 0;
    cp.execFile = (bin, args, opts, callback) => {
      if (!/(^|[\\/])gh(\.exe)?$/.test(bin))
        return original(bin, args, opts, callback);
      return {
        stdin: {
          on() {},
          end(input) {
            const path = args[5].split("?")[0],
              method = args[4],
              body = input ? JSON.parse(input) : null;
            if (method !== "GET" && path !== "graphql")
              globalThis.writes.push({ path, method, body });
            const id = Number(path.split("/")[4]);
            const target = issues.find((i) => i.number === id);
            let data;
            if (path === "graphql") {
              if (!body.query.startsWith("query "))
                throw Error("Unexpected mutation");
              const viewer = {
                login: "avery",
                databaseId: globalThis.trackerUser ?? 35,
              };
              const comments = [
                {
                  fullDatabaseId: "733",
                  viewerDidAuthor: false,
                  author: { login: "sam" },
                  body: "Can an empty shortcut reach the lookup?",
                  updatedAt: "2026-01-01T00:00:00Z",
                },
                ...(globalThis.authorReply
                  ? [
                      {
                        fullDatabaseId: "734",
                        viewerDidAuthor: true,
                        author: { login: "avery" },
                        body: globalThis.authorReply,
                        updatedAt: "2026-01-02T00:00:00Z",
                      },
                    ]
                  : []),
              ];
              const pr = {
                title: "Normalize keyboard shortcuts",
                number: 92,
                state: "OPEN",
                viewerDidAuthor: true,
                headRefOid: "a".repeat(40),
                baseRefOid: "b".repeat(40),
                updatedAt: "2026-01-01T00:00:00Z",
                repository: {
                  databaseId: 452,
                  nameWithOwner: "northstar/studio",
                  isPrivate: true,
                },
                isDraft: true,
                mergeable: "MERGEABLE",
                mergeStateStatus: "BLOCKED",
                reviewDecision: "CHANGES_REQUESTED",
                commits: {
                  nodes: [
                    {
                      commit: {
                        oid: "a".repeat(40),
                        statusCheckRollup: {
                          contexts: {
                            totalCount: 2,
                            nodes: [
                              {
                                name: "Windows",
                                status: "COMPLETED",
                                conclusion: "FAILURE",
                                summary:
                                  "Expected an empty shortcut to be ignored.",
                                isRequired: true,
                              },
                              {
                                context: "Lint",
                                state: "SUCCESS",
                                isRequired: false,
                              },
                            ],
                          },
                        },
                      },
                    },
                  ],
                },
                reviewThreads: {
                  totalCount: 2,
                  nodes: [
                    {
                      id: "previous",
                      path: "src/palette.ts",
                      line: 3,
                      diffSide: "RIGHT",
                      isOutdated: true,
                      isResolved: true,
                      comments: {
                        totalCount: 1,
                        nodes: [
                          {
                            fullDatabaseId: "732",
                            viewerDidAuthor: false,
                            author: { login: "jo" },
                            body: "Previously resolved note",
                            updatedAt: "2025-01-01T00:00:00Z",
                          },
                        ],
                      },
                    },
                    {
                      id: "thread-1",
                      path: "src/palette.ts",
                      line: 4,
                      diffSide: "RIGHT",
                      isResolved: false,
                      isOutdated: false,
                      comments: {
                        totalCount: comments.length,
                        nodes: comments,
                      },
                    },
                  ],
                },
              };
              data = body.query.includes("query MyPulls")
                ? {
                    data: {
                      viewer: {
                        ...viewer,
                        pullRequests: {
                          pageInfo: { hasNextPage: false },
                          nodes: [pr],
                        },
                      },
                    },
                  }
                : { data: { viewer, repository: { pullRequest: pr } } };
            } else if (
              path.endsWith("/pulls/92/comments/733/replies") &&
              method === "POST"
            ) {
              globalThis.authorReply = body.body;
              setTimeout(
                () =>
                  callback(Error("lost reply"), "", "connection interrupted"),
                10,
              );
              return;
            } else if (path === "user")
              data = { id: globalThis.trackerUser ?? 35, login: "avery" };
            else if (path === "user/repos") data = projects;
            else if (path === "repos/northstar/orbit") data = projects[0];
            else if (path.endsWith("/labels"))
              data = [
                { name: "bug" },
                { name: "enhancement" },
                { name: "accessibility" },
              ];
            else if (path.endsWith("/assignees"))
              data = [{ login: "sam" }, { login: "alex" }];
            else if (path === "repos/northstar/studio") data = projects[1];
            else if (
              path === "search/issues" &&
              args[5].includes("review-requested")
            ) {
              const team = args[5].includes("-user-review-requested");
              if (!team) globalThis.reviewSearches++;
              data = {
                total_count: 1,
                items: [
                  {
                    ...issues.find((i) => i.number === 86),
                    id: team ? 998 : 999,
                    number: team ? 85 : 86,
                    title: team
                      ? "Team shortcut review"
                      : "Fix the shortcut palette",
                    pull_request: {},
                    html_url:
                      "https://github.com/northstar/studio/pull/" +
                      (team ? 85 : 86),
                    repository_url:
                      "https://api.github.com/repos/northstar/studio",
                  },
                ],
              };
            } else if (
              path === "repos/northstar/studio/pulls/92" ||
              path === "repos/northstar/studio/pulls/86" ||
              path === "repos/northstar/studio/pulls/85"
            )
              data = {
                state: "open",
                number: id,
                title:
                  id === 92
                    ? "Normalize keyboard shortcuts"
                    : "Fix the shortcut palette",
                body: "Normalize shortcuts before looking up the command.",
                changed_files: globalThis.largeReview ? 82 : 2,
                additions: 3,
                deletions: 1,
                user:
                  id === 92
                    ? { id: 35, login: "avery" }
                    : { id: 99, login: "mia" },
                head: {
                  sha: (globalThis.largeReview ? "e" : "a").repeat(40),
                  ref: "fix/shortcut-palette",
                  repo: projects[1],
                },
                base: { repo: projects[1], sha: "b".repeat(40), ref: "main" },
                requested_reviewers: id === 85 ? [] : [{ id: 35 }],
                requested_teams: id === 85 ? [{ slug: "studio" }] : [],
                html_url: "https://github.com/northstar/studio/pull/" + id,
              };
            else if (
              path.startsWith(
                "repos/northstar/studio/compare/" + "a".repeat(40) + "...",
              )
            )
              data = {
                merge_base_commit: { sha: "a".repeat(40) },
                files: [
                  {
                    filename: "src/return.test.ts",
                    status: "added",
                    additions: 1,
                    deletions: 0,
                    patch:
                      "@@ -0,0 +1 @@\n+test('handles blank shortcuts', run)",
                  },
                ],
              };
            else if (path.startsWith("repos/northstar/studio/compare/"))
              data = { merge_base_commit: { sha: "c".repeat(40) } };
            else if (
              path.endsWith("/pulls/92/reviews") ||
              path.endsWith("/pulls/92/comments") ||
              path.endsWith("/studio/issues/92/comments")
            )
              data = [];
            else if (
              path.endsWith("/pulls/92/files") ||
              path.endsWith("/pulls/86/files")
            )
              data = [
                {
                  filename: files[0],
                  patch:
                    "@@ -3,3 +3,3 @@\n export function shortcut(key: string) {\n-  return key.toLowerCase()\n+  return key.trim().toLowerCase()\n }",
                  additions: 1,
                  deletions: 1,
                  status: "modified",
                },
                {
                  filename: files[2],
                  patch:
                    "@@ -0,0 +1,2 @@\n+" + code[2].trim().replace("\n", "\n+"),
                  additions: 2,
                  deletions: 0,
                  status: "added",
                },
                ...(globalThis.largeReview
                  ? Array.from({ length: 80 }, (_, i) => ({
                      filename: "generated/file-" + i + ".ts",
                      patch:
                        "@@ -0,0 +1 @@\n+export const item" + i + " = true",
                      additions: 1,
                      deletions: 0,
                      status: "added",
                    }))
                  : []),
              ];
            else if (path.endsWith("/check-runs"))
              data = {
                check_runs: [
                  { name: "Desktop · Linux", conclusion: "success" },
                ],
              };
            else if (path.endsWith("/pulls/86/reviews")) {
              if (method === "POST") {
                globalThis.publishedReview = {
                  id: 808,
                  user: { id: 35, login: "avery" },
                  state: "CHANGES_REQUESTED",
                  body: body.body,
                  commit_id: body.commit_id,
                  html_url:
                    "https://github.com/northstar/studio/pull/86#pullrequestreview-808",
                };
                globalThis.postedLines = body.comments;
                setTimeout(
                  () =>
                    callback(Error("Lost reply"), "", "connection interrupted"),
                  10,
                );
                return;
              }
              data = globalThis.publishedReview
                ? [globalThis.publishedReview]
                : [];
            } else if (path.endsWith("/reviews/808/comments"))
              data = globalThis.postedLines;
            else if (path.endsWith("/pulls/86/comments")) data = [];
            else if (path.endsWith("/studio/issues/86/comments"))
              data = [
                {
                  user: { login: "sam" },
                  body: "Does this handle whitespace?",
                },
              ];
            else if (path.includes("/studio/git/commits/"))
              data = {
                sha: path.split("/").at(-1),
                tree: { sha: "d".repeat(40) },
              };
            else if (path.includes("/studio/git/trees/"))
              data = {
                sha: "d".repeat(40),
                tree: files.map((path, i) => ({
                  path,
                  sha: String(i + 1).repeat(40),
                  size: Buffer.byteLength(code[i]),
                  mode: "100644",
                })),
              };
            else if (path.includes("/studio/git/blobs/"))
              data = {
                encoding: "base64",
                sha: path.split("/").at(-1),
                content: Buffer.from(code[Number(path.at(-1)) - 1]).toString(
                  "base64",
                ),
              };
            else if (path === "search/issues" && args[5].includes("assignee"))
              data = {
                total_count: 1,
                items: [
                  {
                    ...issues.find((i) => i.number === 85),
                    repository_url:
                      "https://api.github.com/repos/northstar/orbit",
                    assignees: [{ id: 35 }],
                  },
                ],
              };
            else if (path === "search/issues")
              data = { items: issues.slice(0, 1), total_count: 1 };
            else if (path.endsWith("/comments"))
              data =
                method === "GET"
                  ? [
                      {
                        user: { login: "sam" },
                        created_at: "2026-01-01T12:00:00Z",
                        body: "I can reproduce this with a clean profile on Linux.",
                      },
                    ]
                  : { html_url: target.html_url + "#issuecomment-123" };
            else if (method === "GET") data = target ?? issues;
            else {
              const row = target ?? {
                ...issues[0],
                number: 88,
                id: 300,
                html_url: "https://github.com/northstar/orbit/issues/88",
                labels: [],
                assignees: [],
              };
              for (const [k, v] of Object.entries(body))
                row[k] =
                  k === "labels"
                    ? v.map((name) => ({ name }))
                    : k === "assignees"
                      ? v.map((login) => ({ login }))
                      : v;
              if (!target) issues.unshift(row);
              data = row;
            }
            setTimeout(() => callback(null, JSON.stringify(data), ""), 10);
          },
        },
      };
    };
  });
}
export async function testIssues(app, win) {
  await mockGitHub(app);
  const writes = () => app.evaluate(() => globalThis.writes);
  const click = (name) =>
    win.getByRole("button", { name, exact: true }).click({ timeout: 5000 });
  const dialog = win.getByRole("dialog");
  const field = (name) => win.getByLabel(name, { exact: true });
  await win
    .getByRole("textbox", { name: "Message" })
    .fill("Keep this unsent message.");
  await click("Issues");
  await click("northstar/orbit");
  await win.getByText("What happened").waitFor({ timeout: 5000 });
  await click("Preview agent context");
  await dialog
    .getByText(/#?87 · Session history/)
    .first()
    .waitFor();
  await win.keyboard.press("Escape");
  assert.equal((await writes()).length, 0);
  await testBacklog(app, win);
  await win.keyboard.press("Control+i");
  await dialog.getByText(/From #87/).waitFor({ timeout: 4000 });
  assert.equal(
    await dialog.getByLabel("Ask the agent").inputValue(),
    "Draft a focused follow-up issue.",
  );
  await win.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden", timeout: 4000 });
  await win.screenshot({ path: "release/issues.png", scale: "css" });
  await win.setViewportSize({ width: 800, height: 620 });
  await win.screenshot({ path: "release/compact.png", scale: "css" });
  await win.setViewportSize({ width: 1180, height: 792 });
  await testTask(app, win);
  await field("Select #87").check();
  await field("Select #86").check();
  await field("Ask the agent").fill("Propose a better title for each issue.");
  await click("Ask agent");
  await win.getByText("Review selected (2)").waitFor({ timeout: 12000 });
  await click("Review selected (2)");
  await win.screenshot({ path: "release/approval.png", scale: "css" });
  assert.equal((await writes()).length, 0);
  await click("Publish 2 to GitHub");
  await win.getByText(/2 of 2 published/).waitFor({ timeout: 6000 });
  assert.deepEqual(
    (await writes()).map((x) => x.method),
    ["PATCH", "PATCH"],
  );
  await click("Inbox");
  await click("Comment");
  await field("Comment text").fill("Thanks for the detailed report.");
  await click("Review change");
  await click("Publish 1 to GitHub");
  await win.getByText(/1 of 1 published/).waitFor({ timeout: 5000 });
  assert.equal(
    (await writes())[2].body.body,
    "Thanks for the detailed report.",
  );
  await click("Edit issue");
  await field("Issue title").fill("Revised title");
  await field("Labels").fill("enhancement");
  await field("Labels").press("Enter");
  await field("Assignees").fill("alex");
  await field("Assignees").press("Enter");
  await field("Status").selectOption("closed");
  await click("Review change");
  await click("Publish 1 to GitHub");
  await win.getByRole("button", { name: "Reopen", exact: true }).waitFor();
  assert.deepEqual((await writes())[3].body, {
    title: "Revised title",
    labels: ["bug", "enhancement"],
    assignees: ["sam", "alex"],
    state: "closed",
  });
  await click("Reopen");
  await click("Review change");
  await click("Publish 1 to GitHub");
  await win.getByRole("button", { name: "Close issue", exact: true }).waitFor();
  assert.equal((await writes())[4].body.state, "open");
  await click("Return to session");
  assert.equal(
    await field("Message").inputValue(),
    "Keep this unsent message.",
  );
  await field("Message").selectText();
  await win.keyboard.press("Control+i");
  await dialog.getByText(/Selected context/).waitFor({ timeout: 4000 });
  await click("Ask agent");
  await win
    .locator('input[aria-label="Issue title"]')
    .evaluate((el) => el.focus());
  await win.waitForFunction(
    () =>
      document.querySelector('input[aria-label="Issue title"]')?.value ===
      "Persist workspace preferences",
    undefined,
    { timeout: 10000 },
  );
  await win.screenshot({ path: "release/capture.png", scale: "css" });
  await click("Review change");
  await win.getByRole("dialog", { name: "Review changes" }).waitFor();
  assert.equal(await dialog.getByText("Keep this unsent message.").count(), 0);
  await click("Publish 1 to GitHub");
  await win.getByText(/published · #88/).waitFor({ timeout: 5000 });
  assert.equal((await writes())[5].body.title, "Persist workspace preferences");
  assert.ok(
    !JSON.stringify((await writes())[5].body).includes(
      "Keep this unsent message.",
    ),
  );
  await win.getByLabel("Quick issue").click();
  await field("Issue title").fill("Investigate missing sessions");
  await click("Check GitHub for duplicates");
  await click("Link instead");
  await click("Link issue");
  await win.getByText("Linked #88").waitFor();
  await win.getByLabel("Quick issue").click();
  await field("Issue title").fill("Save for tomorrow");
  await click("Save draft");
  assert.equal((await writes()).length, 6);
  await testLinear(app, win);
  assert.equal((await writes()).length, 8);
  assert.equal(
    (await writes()).filter((x) => x.path.endsWith("/replies")).length,
    1,
  );
  assert.equal(
    (await writes()).filter((x) => x.path.endsWith("/reviews")).length,
    1,
  );
  console.log(
    "Issue discovery, agent triage, selection capture, batched approval, comments and local drafts passed.",
  );
}
