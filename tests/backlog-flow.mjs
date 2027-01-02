import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import path from "node:path";

export function backlogResponse(input) {
  const prompt =
    input.findLast((item) => item.role === "user")?.content[0].text ?? "";
  if (
    !prompt.startsWith("Find related backlog issues") &&
    !prompt.startsWith("Plan a feature from backlog issues")
  )
    return;
  const data = JSON.parse(prompt.split("\n").at(-1));
  if (data.candidates) {
    assert.equal(data.selected.length, 1);
    assert.ok(!prompt.includes("What happened"));
    assert.ok(!prompt.includes("a clean profile"));
    return [
      {
        id: data.candidates.find((i) => i.key === "#85").id,
        related: data.selected[0].id,
        reason: "Both involve restoring a session.",
      },
    ];
  }
  assert.match(data.issues[0].comments[0].text, /a clean profile/);
  if (data.previous)
    assert.equal(data.previous.plan.title, "Hand edited session recovery");
  assert.deepEqual(
    data.issues.map((i) => i.key),
    ["#87", "#85"],
  );
  return {
    plan: {
      title: "Restore sessions reliably",
      outcome: "Resume work after restarting the app",
      checks: [],
      mode: "separate",
      steps: [
        {
          key: "restore",
          title: "Restore the active session",
          goal: "Read the previous workspace",
          criteria: "Restart returns to the last session",
          needs: [],
        },
        {
          key: "expiry",
          title: "Handle expired sessions",
          goal: "Offer a recovery path",
          criteria: "Show the sign-in prompt",
          needs: [{ key: "restore", reason: "Requires the restore result" }],
        },
        {
          key: "test",
          title: "Restart integration test",
          goal: "Check both paths",
          criteria: "Verify both scenarios",
          needs: [],
        },
      ],
    },
    coverage: data.issues.map((i, n) => ({
      id: i.id,
      kind: "full",
      steps: n ? ["restore", "expiry"] : ["restore"],
      excerpt: i.title,
      note: "Exercise the restore flow",
    })),
    questions: ["How long should a restored session live?"],
  };
}

export async function testBacklog(app, win) {
  const dir = path.join(
    await app.evaluate(({ app }) => app.getPath("userData")),
    "sample-backlog",
  );
  await mkdir(dir);
  const git = (...args) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Example",
        "-c",
        "user.email=test@example.invalid",
        ...args,
      ],
      { cwd: dir },
    );
  git("init", "-b", "main");
  git("commit", "--allow-empty", "-m", "Sample");
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  }, dir);
  const button = (name) => win.getByRole("button", { name, exact: true });
  const click = (name) => button(name).click({ timeout: 9000 });
  await click("Plan a feature");
  await click("Review comments (1)");
  await win.locator(".bl-comment input").click({ timeout: 5000 });
  await win.locator(".bl-comment input:checked").waitFor({ timeout: 5000 });
  await click("Find related issues");
  await win.getByLabel("Backlog search").press("Enter");
  await click("Suggest related issues");
  await win.getByText(/Both involve restoring/).waitFor({ timeout: 8000 });
  await click("Include");
  const goal = win.getByLabel("Feature guidance");
  await goal.fill("Resume work after restarting the app");
  await click("Save for later");
  await click("Resume plan (2)");
  await button("Preview agent context").waitFor();
  assert.equal(await goal.inputValue(), "Resume work after restarting the app");
  await click("Preview agent context");
  await click("Draft feature");
  await click("Edit breakdown");
  await win.getByLabel("Feature title").fill("Hand edited session recovery");
  await click("Keep edits");
  await click("Preview revision");
  await click("Suggest revision");
  await win
    .getByText("Suggested revision", { exact: true })
    .waitFor({ timeout: 8000 });
  await click("Keep current");
  await win
    .locator(".bl-page h2")
    .filter({ hasText: "Hand edited session recovery" })
    .waitFor({ timeout: 5000 });
  await click("Review coverage");
  await click("View by task");
  await win.screenshot({ path: "release/backlog-coverage.png", scale: "css" });
  await click("Choose checkout");
  await click("Choose checkout");
  await win.locator(".bl-page input[type=checkbox]").check({ timeout: 5000 });
  await click("Plan remaining tasks");
  const batch = win.getByRole("dialog", { name: "Plan remaining tasks" });
  await batch
    .getByText(/to approve/)
    .first()
    .waitFor();
  await batch.getByRole("button", { name: "Cancel" }).click();
  await button("Issue coverage").waitFor({ timeout: 8000 });
  await click("Close panel");
  await click("Open feature");
  await click("Issue coverage");
  await win.locator(".bl-saved").first().waitFor({ timeout: 8000 });
  assert.equal(await win.locator(".bl-saved").count(), 2);
  await win.locator(".bl-saved summary").first().click();
  await win.screenshot({ path: "release/backlog-saved.png", scale: "css" });
  await click("Plan local follow-up");
  assert.match(await win.getByLabel("Task title").inputValue(), /Follow up/);
  await click("Close panel");
  assert.equal((await app.evaluate(() => globalThis.writes)).length, 0);
  assert.equal(
    git("worktree", "list", "--porcelain")
      .toString()
      .match(/^worktree /gm).length,
    1,
  );
}
