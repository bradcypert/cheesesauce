import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
export async function testLinear(app, win) {
  const value = randomUUID();
  await app.evaluate((_, value) => {
    const previous = globalThis.fetch;
    globalThis.linearWrites = [];
    globalThis.fetch = async (url, init) => {
      if (url !== "https://api.linear.app/graphql") return previous(url, init);
      if (init.headers.Authorization !== value)
        return new Response(null, { status: 401 });
      const { query, variables } = JSON.parse(init.body);
      const conn = (nodes) => ({ nodes, pageInfo: { hasNextPage: false } });
      const team = {
        id: "team",
        name: "Engineering",
        key: "ENG",
        visibility: "public",
        organization: { urlKey: "northstar" },
      };
      const issue = {
        id: "uuid-42",
        team: { id: "team" },
        identifier: "ENG-42",
        title: "Restore sessions after restart",
        description:
          "### Expected behavior\nRestore the last session when reopening the desktop app.",
        state: { type: "started", name: "In progress" },
        creator: { displayName: "alex" },
        assignee: { displayName: "sam" },
        labels: conn([{ name: "Bug" }]),
        comments: conn([]),
        url: "https://linear.app/northstar/issue/ENG-42/restore-sessions",
        updatedAt: new Date().toISOString(),
      };
      const result = (data) => Response.json({ data });
      switch (query.split(/[ (]/)[1]) {
        case "Viewer":
          return result({
            viewer: {
              id: "u",
              displayName: "avery",
              organization: { id: "org", name: "Northstar" },
            },
          });
        case "Assigned":
          return result({
            issues: conn([{ ...issue, team, assignee: { id: "u" } }]),
          });
        case "ReviewRequests":
          return result({
            viewer: {
              id: "u",
              organization: { id: "org", urlKey: "northstar" },
            },
            notifications: conn([
              {
                __typename: "PullRequestNotification",
                id: "event",
                type: "pullRequestReviewRequested",
                user: { id: "u" },
                actor: { displayName: "Sam" },
                pullRequestId: "opaque",
                createdAt: issue.updatedAt,
              },
            ]),
          });
        case "Teams":
          return result({ teams: conn([team]) });
        case "Search":
          return result({ team: { issues: conn([issue]) } });
        case "Detail":
          return result({ issue });
        case "Labels":
          return result({ rows: conn([{ id: "bug", name: "Bug" }]) });
        case "Members":
          return result({ team: { rows: conn([{ id: "sam", name: "sam" }]) } });
        case "Create":
          globalThis.linearWrites.push(variables);
          return result({
            result: {
              success: true,
              issue: {
                identifier: "ENG-43",
                url: "https://linear.app/northstar/issue/ENG-43",
              },
            },
          });
        default:
          throw Error("Unexpected Linear operation");
      }
    };
  }, value);
  const click = (name) =>
    win.getByRole("button", { name, exact: true }).click({ timeout: 5000 });
  const dialog = win.getByRole("dialog");
  await click("Issues");
  await click("northstar/orbit");
  await click("Linear");
  await win.getByLabel("Personal API key").waitFor();
  await win.screenshot({ path: "release/linear-connect.png", scale: "css" });
  await win.getByLabel("Personal API key").fill(value);
  await click("Connect");
  await click("Engineering · ENG");
  await win.getByText("Expected behavior", { exact: true }).waitFor();
  await win.screenshot({ path: "release/linear.png", scale: "css" });
  await click("Home");
  const home = win.locator(".w-page");
  await home.getByText("Review requested by Sam").waitFor();
  await home.getByText("Fix the shortcut palette").waitFor();
  await home.getByText("Add a recovery path for expired sessions").waitFor();
  await home.getByText("Save for tomorrow").waitFor();
  const team = home.getByLabel("Team reviews");
  const teamReview = home.getByText("Team shortcut review");
  assert.equal(await teamReview.count(), 0);
  await team.check();
  await teamReview.waitFor();
  const beforeRefresh = await app.evaluate(() => globalThis.reviewSearches);
  await home.getByRole("button", { name: "Refresh", exact: true }).click();
  await home.locator(".w-refresh:enabled").waitFor();
  assert.equal(
    await app.evaluate(() => globalThis.reviewSearches),
    beforeRefresh + 1,
  );
  await team.uncheck();
  await teamReview.waitFor({ state: "hidden" });
  await home.locator(".w-refresh:enabled").waitFor();
  await home.getByText("Connected sources", { exact: true }).waitFor();
  await win.screenshot({ path: "release/workspace.png", scale: "css" });
  await home
    .getByRole("button", { name: "Pin Fix the shortcut palette", exact: true })
    .click();
  await home
    .getByLabel("Filter by project")
    .selectOption({ label: "northstar/studio" });
  assert.equal(
    await home.getByText("Restore sessions after restart").count(),
    0,
  );
  await win.reload();
  await home
    .getByRole("button", { name: "Unpin Fix the shortcut palette" })
    .click();
  assert.equal(
    await home.getByText("Restore sessions after restart").count(),
    0,
  );
  await home
    .getByLabel("Filter by project")
    .selectOption({ label: "All projects" });
  await home.getByText("Save for tomorrow").click();
  await win
    .getByRole("button", { name: "northstar/orbit", exact: true })
    .waitFor();
  await click("Back to Home");
  await home.getByText("Fix the shortcut palette").click();
  await click("Mark seen locally");
  await click("Close preview");
  await home.getByLabel("Filter work").fill("ENG-42");
  await home.getByText("Restore sessions after restart").click();
  await win.getByText("Expected behavior", { exact: true }).waitFor();
  await win.keyboard.press("Escape");
  assert.equal(await win.getByLabel("Filter work").inputValue(), "ENG-42");
  await win.getByLabel("Filter work").fill("");
  await win.reload();
  await home.getByText("Review requested by Sam").waitFor();
  await home.getByText("Fix the shortcut palette").click();
  await click("Mark unseen");
  await click("Close preview");
  await home.getByText("Restore sessions after restart").click();
  await win.getByText("Expected behavior", { exact: true }).waitFor();
  await win.reload();
  await win.getByText("Expected behavior", { exact: true }).waitFor();
  await click("Link task");
  await click("Link Restore saved sessions");
  await dialog
    .getByRole("button", { name: "Unlink Restore saved sessions" })
    .waitFor();
  await dialog.getByRole("button", { name: "Close panel" }).click();
  await dialog.waitFor({ state: "hidden" });
  await click("Linked tasks (1)");
  await win.screenshot({ path: "release/linear-links.png", scale: "css" });
  await click("Unlink Restore saved sessions");
  await dialog
    .getByRole("button", { name: "Link Restore saved sessions" })
    .waitFor();
  await dialog.getByRole("button", { name: "Close panel" }).click();
  await dialog.waitFor({ state: "hidden" });
  await click("Plan issue");
  await click("Choose a local Git repository");
  await click("Draft plan");
  await win.getByText("v1", { exact: true }).waitFor({ timeout: 15000 });
  await win.getByLabel("Discuss plan").fill("Keep the empty state.");
  await click("Send feedback");
  await win.getByText("v2", { exact: true }).waitFor({ timeout: 15000 });
  await click("Review & run");
  await click("Approve & implement");
  await win
    .getByText(/\+  return saved/)
    .first()
    .waitFor({ timeout: 20000 });
  if (process.platform === "linux") await win.getByText("1/1 passed").waitFor();
  await click("Back to issues");
  await win.getByLabel("Quick issue").click();
  await dialog.getByRole("button", { name: "Ask agent", exact: true }).click();
  await win.waitForFunction(
    () =>
      document.querySelector('input[aria-label="Issue title"]')?.value ===
      "Test an empty session",
    undefined,
    { timeout: 15000 },
  );
  await dialog.getByLabel("Assignee", { exact: true }).fill("sam");
  await dialog.getByLabel("Assignee", { exact: true }).press("Enter");
  await click("Review change");
  await dialog
    .getByText(/Workspace/)
    .first()
    .waitFor();
  const writes = () => app.evaluate(() => globalThis.linearWrites);
  assert.deepEqual(await writes(), []);
  await click("Publish 1 to Linear");
  await win.getByText(/published · ENG-43/).waitFor();
  assert.deepEqual(await writes(), [
    {
      input: {
        teamId: "team",
        title: "Test an empty session",
        assigneeId: "sam",
      },
    },
  ]);
  const dir = await app.evaluate(({ app }) => app.getPath("userData"));
  assert.ok(
    !(await readFile(path.join(dir, "desktop.sqlite"))).includes(value),
  );
  await click("Engineering · ENG");
  await click("Forget key");
  await win.getByLabel("Personal API key").waitFor();
  await click("GitHub");
  await click("northstar/orbit");
  await click("Return to session");
  console.log(
    "Local task planning, Linear team selection, implementation, review, guarded publishing and credential isolation passed.",
  );
}
