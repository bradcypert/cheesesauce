import { compareRegion } from "./visual.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
export async function testLinear(app, win) {
  const value = randomUUID();
  await app.evaluate((_, value) => {
    const previous = globalThis.fetch;
    globalThis.linearWrites = [];
    const updatedAt = new Date().toISOString();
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
        updatedAt,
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
  await click("Plan a feature");
  await win.getByLabel("Feature guidance").fill("Restore the session");
  await click("Save for later");
  await click("Resume plan (1)");
  await win.locator(".bl-rail").getByText("ENG-42").waitFor({ timeout: 5000 });
  assert.equal(
    await win.getByLabel("Feature guidance").inputValue(),
    "Restore the session",
  );
  await click("Discard draft");
  await click("Discard");
  assert.deepEqual(await app.evaluate(() => globalThis.linearWrites), []);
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
  await home.getByRole("heading", { name: /My PRs/ }).waitFor();
  await win.screenshot({ path: "release/workspace.png", scale: "css" });
  const beforeReplies = await app.evaluate(() => globalThis.writes.length);
  await click("Windows failed");
  await win.getByText("Expected an empty shortcut to be ignored.").waitFor();
  await app.evaluate(({ app, dialog }) => {
    const dir = process
      .getBuiltinModule("node:path")
      .join(app.getPath("userData"), "trusted studio");
    process.getBuiltinModule("node:fs").mkdirSync(dir);
    const git = (...args) =>
      process
        .getBuiltinModule("node:child_process")
        .execFileSync("git", args, { cwd: dir });
    git("init", "-b", "main");
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "--allow-empty",
      "-m",
      "Fixture",
    );
    git("remote", "add", "origin", "https://github.com/northstar/studio.git");
    globalThis.previousPicker = dialog.showOpenDialog;
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  });
  await click("Plan a fix");
  await dialog.getByRole("checkbox", { name: /Windows/ }).check();
  await dialog.getByRole("checkbox", { name: /Unanswered/ }).check();
  await click("Choose checkout");
  await click("Preview context · 2");
  await dialog.getByText(/Can an empty shortcut reach the lookup/).waitFor();
  assert.equal(await dialog.getByText(/Previously resolved note/).count(), 0);
  await win.screenshot({ path: "release/pr-fix.png", scale: "css" });
  await click("Back");
  await click("Cancel");
  await app.evaluate(({ dialog }) => {
    dialog.showOpenDialog = globalThis.previousPicker;
  });
  assert.equal(
    await win.getByRole("button", { name: "Finish review" }).count(),
    0,
  );
  await click("Back to Home");
  await click("1 unanswered");
  await win
    .getByLabel("Review thread", { exact: true })
    .selectOption("previous");
  await win.getByText("Previously resolved note").waitFor();
  await click("Back to Home");
  await click("1 unanswered");
  await win.getByText("Can an empty shortcut reach the lookup?").waitFor();
  await win.getByLabel("Reply to thread").fill("Private draft");
  await win.reload();
  await win.getByLabel("Reply to thread").waitFor();
  assert.equal(
    await win.getByLabel("Reply to thread").inputValue(),
    "Private draft",
  );
  await win.screenshot({ path: "release/my-pr.png", scale: "css" });
  await click("Draft with agent");
  await dialog.getByLabel("Include this line of code").check();
  await click("Send to agent");
  await click("Replace draft");
  await click("Preview reply");
  await dialog.getByText("Posting as @avery").waitFor();
  assert.equal(
    await app.evaluate(() => globalThis.writes.length),
    beforeReplies,
  );
  await win.screenshot({ path: "release/pr-author-reply.png", scale: "css" });
  await click("Post reply");
  await win.getByText("Reply unconfirmed", { exact: true }).last().waitFor();
  await win.reload();
  await click("Check submission");
  await win.getByText("Reply posted to GitHub.").waitFor();
  assert.equal(
    await app.evaluate(() => globalThis.writes.length),
    beforeReplies + 1,
  );
  await click("Back to Home");
  await home.getByText("1 waiting for review").waitFor();
  await click("Open my PR");
  await dialog
    .getByLabel("GitHub pull request URL")
    .fill("https://github.com/northstar/studio/pull/92");
  await click("Open pull request");
  await win.getByText("Your PR · Draft").waitFor();
  await click("Back to Home");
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
  const initialWrites = await app.evaluate(() => globalThis.writes.length);
  await dialog.getByRole("button", { name: "Review PR" }).click();
  await click("Discussion 1");
  await win.getByText("Does this handle whitespace?").waitFor();
  await click("Hide panel");
  await win.locator(".r-file").first().getByText("Whole file").click();
  await win
    .getByText(/Keyboard commands/)
    .first()
    .waitFor();
  await click("Diff only");
  await click("Find in diff");
  await win.getByLabel("Search both sides of the diff").fill("trim()");
  await win.getByText("1 match", { exact: true }).waitFor();
  await win.keyboard.press("Enter");
  await win.keyboard.press("Escape");
  await click("Mark read");
  await win.keyboard.press("j");
  await click("Comment on src/palette.ts line 4");
  await win
    .getByLabel("Review feedback")
    .fill("Does this account for a blank key?");
  await win
    .locator(".r-file")
    .first()
    .getByText("shortcut", { exact: true })
    .click();
  await click("Explore full source");
  await dialog.getByText("Included files").click();
  await dialog.getByText("src/commands.ts").waitFor();
  if (process.env.CHEESESAUCE_LSP_DIR) {
    await click("Enable local navigation");
    await win
      .getByText("src/commands.ts:2", { exact: true })
      .first()
      .click({ timeout: 30000 });
    await win.locator(".g-excerpt").waitFor();
    await win.screenshot({ path: "release/review-caller.png", scale: "css" });
    await win.keyboard.press("Backspace");
    await win.locator(".g-excerpt").waitFor({ state: "hidden" });
  } else await click("Close panel");
  await click("Close inspector");
  assert.equal(
    await win.getByLabel("Review feedback").inputValue(),
    "Does this account for a blank key?",
  );
  await click("Ask about selection");
  await dialog.getByLabel("Review question").fill("What if the key is empty?");
  await click("Preview evidence");
  await dialog.getByText("Share with", { exact: false }).waitFor();
  assert.ok(
    !(await dialog.innerText()).includes("Does this account for a blank key?"),
  );
  assert.match(
    await dialog.getByLabel("Evidence to send").innerText(),
    /return key/,
  );
  await win.screenshot({ path: "release/pr-evidence.png", scale: "css" });
  await click("Send to agent");
  await dialog
    .getByText("Trimming changes which key is looked up.")
    .waitFor({ timeout: 20000 });
  await dialog.getByText(/No verified line/).waitFor();
  await click("Show source context");
  await dialog.getByText(/Keyboard commands/).waitFor();
  assert.equal(
    await dialog.getByRole("button", { name: "Draft comment" }).count(),
    1,
  );
  await win.screenshot({ path: "release/pr-investigation.png", scale: "css" });
  await click("Close panel");
  await click("Run checks");
  await dialog
    .getByLabel("Check commands")
    .fill(
      "node -e \"if (!require('fs').existsSync('src/palette.ts') || require('fs').existsSync('src/commands.ts')) process.exit(1); console.log('Snapshot verified')\"",
    );
  await click("Preview checks");
  await dialog.getByText(/files · edit selection/).click();
  await dialog.getByLabel("Filter check files").fill("commands");
  await dialog.getByLabel("src/commands.ts").uncheck();
  await click("Update preview");
  await dialog.getByText(/2 of 3 files/).waitFor({ state: "visible" });
  await click("Approve and run");
  await dialog.getByText(/^passed ·/).waitFor({ timeout: 30000 });
  await dialog.getByText("Snapshot verified", { exact: true }).waitFor();
  await click("Close panel");
  assert.equal(
    await win.getByLabel("Review feedback").inputValue(),
    "Does this account for a blank key?",
  );
  await win.setViewportSize({ width: 800, height: 650 });
  await click("Change navigator");
  await win.getByRole("navigation", { name: "Changed files" }).waitFor();
  assert.ok(
    await win
      .locator(".g-columns")
      .evaluate(
        (el) =>
          el.querySelector(".g-nav").getBoundingClientRect().right <=
          el.querySelector(".r-scroll").getBoundingClientRect().left + 1,
      ),
  );
  await win.screenshot({ path: "release/review-narrow.png", scale: "css" });
  await click("Hide changes");
  await win.setViewportSize({ width: 1180, height: 792 });
  await click("Private note");
  await click("Save note");
  await click("Review history · 2");
  await click("Draft comment");
  const suggested = win.getByLabel("Review feedback");
  await suggested.waitFor();
  assert.equal(
    await suggested.inputValue(),
    "Add a test for whitespace-only input.",
  );
  await suggested.fill("Could we cover whitespace here?");
  await click("Save draft");
  await click("Finish review");
  await dialog.getByText("Request changes", { exact: true }).click();
  await dialog
    .getByLabel("Summary (required)")
    .fill("Please cover blank shortcuts.");
  const choice = dialog.getByRole("checkbox");
  assert.equal(await choice.count(), 1);
  assert.equal(await choice.isChecked(), false);
  await choice.check();
  await click("Preview review");
  await dialog
    .getByText("Could we cover whitespace here?", { exact: true })
    .waitFor();
  assert.ok(
    !(await dialog.innerText()).includes("Does this account for a blank key?"),
  );
  assert.equal(
    await app.evaluate(() => globalThis.writes.length),
    initialWrites,
  );
  await win.screenshot({ path: "release/pr-confirm.png", scale: "css" });
  await click("Submit to GitHub");
  await dialog.getByText(/hasn’t confirmed/).waitFor();
  await win.reload();
  await click("Check submission");
  await dialog.getByRole("button", { name: "Check submission" }).click();
  await dialog.getByText(/Submitted on/).waitFor();
  const sent = await app.evaluate(() => globalThis.writes.at(-1));
  assert.deepEqual(sent, {
    path: "repos/northstar/studio/pulls/86/reviews",
    method: "POST",
    body: {
      event: "REQUEST_CHANGES",
      commit_id: "a".repeat(40),
      body: "Please cover blank shortcuts.",
      comments: [
        {
          path: "src/palette.ts",
          line: 4,
          side: "RIGHT",
          body: "Could we cover whitespace here?",
        },
      ],
    },
  });
  await click("Return to review");
  await win.getByText("Does this account for a blank key?").waitFor();
  await suggested.waitFor({ state: "hidden" });
  await win.screenshot({ path: "release/review-pr.png", scale: "css" });
  await click("Back to Home");
  await home.getByText("Fix the shortcut palette").click();
  await dialog.getByRole("button", { name: "Review PR" }).click();
  await win.getByText("Does this account for a blank key?").waitFor();
  await win.getByText("1 of 3 read").waitFor();
  await app.evaluate(() => {
    globalThis.largeReview = true;
  });
  await click("Refresh review");
  await win.getByText("1 of 83 read").waitFor();
  await click("Focus mode");
  await click("Since my last review");
  await win.getByText("src/return.test.ts", { exact: false }).first().waitFor();
  await win
    .getByText("Could we cover whitespace here?", { exact: true })
    .waitFor();
  await win.getByRole("button", { name: "Exit focus mode" }).waitFor();
  await win.mouse.move(0, 0);
  await compareRegion(win.locator(".g-shell .r-file").first(), "pr-comparison");
  await win.screenshot({ path: "release/pr-focus.png", scale: "css" });
  await click("Exit focus mode");
  await win.screenshot({ path: "release/pr-return.png", scale: "css" });
  await win.reload();
  await win
    .getByText("Could we cover whitespace here?", { exact: true })
    .waitFor();
  await click("Full comparison");
  await win.getByText("1 of 83 read").waitFor();
  await click("Review history · 2");
  await dialog
    .getByText(/historical/)
    .first()
    .waitFor();
  assert.equal(
    await dialog.getByRole("button", { name: "Draft comment" }).count(),
    0,
  );
  await click("Close panel");
  await win.getByText(/Earlier drafts are available/).waitFor();
  assert.equal(await win.locator(".r-scroll .g-note").count(), 0);
  await win
    .locator(".g-review")
    .getByRole("button", { name: "Drafts 1", exact: true })
    .click();
  await win.getByText("Does this account for a blank key?").waitFor();
  await click("Review at new location");
  assert.equal(
    await win.getByLabel("Review feedback").inputValue(),
    "Does this account for a blank key?",
  );
  await click("Save note");
  await win
    .locator(".r-scroll .g-note")
    .getByText("Does this account for a blank key?")
    .waitFor();
  await click("Find in diff");
  await win.getByLabel("Search both sides of the diff").fill("item79");
  await win.keyboard.press("Enter");
  await win.locator(".r-file").getByText("item79", { exact: true }).waitFor();
  await win.keyboard.press("Escape");
  await app.evaluate(() => {
    globalThis.largeReview = false;
  });
  assert.equal(
    await app.evaluate(() => globalThis.writes.length),
    initialWrites + 1,
  );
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
  await win
    .getByRole("dialog")
    .getByLabel("Saved project")
    .selectOption({ label: "Orbit desktop · main" });
  await win.getByLabel("Base branch").waitFor();
  await click("Draft plan");
  await win.getByText("v1", { exact: true }).waitFor({ timeout: 15000 });
  await win.getByLabel("Discuss plan").fill("Keep the empty state.");
  await click("Send feedback");
  await win.getByText("v2", { exact: true }).waitFor({ timeout: 15000 });
  await click("Review & run");
  await click("Approve & implement");
  // Both offline installs must finish before the review replaces the hidden attempt diff.
  await win
    .locator(".r-title")
    .getByText("2/2 passed")
    .waitFor({ timeout: 120000 });
  await win
    .getByText(/^\+  return saved/)
    .first()
    .waitFor();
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
