import assert from "node:assert/strict";

// Keep both model turns in flight until the desktop actually shows the queue.
// The only checkout exposed by the picker is the disposable exploration fixture.
export function queueFixture() {
  const gates = new Map();
  const names = [
    "Sort recent projects",
    "Remember sidebar width",
    "Filter archived tasks",
  ];
  async function reply(input) {
    const text = JSON.stringify(input);
    if (text.includes("Propose a resolution for one file conflict")) {
      assert.ok(!text.includes("Check the archived case too."));
      return {
        result: "export const ready = true;\nexport const visible = true;\n",
        explanation: "Keep both flags available.",
      };
    }
    if (text.includes("Keep pinned tasks visible")) {
      if (text.includes("Plan the requested work"))
        return {
          plan: {
            body: "Add a visibility flag.",
            files: ["filter.js"],
            checks: [],
          },
          message: "Proposed the visibility flag.",
        };
      return {
        message: "Added the visibility flag.",
        edits: [
          { path: "filter.js", create: "export const visible = true;\n" },
        ],
      };
    }
    const i = names.findIndex((n) => text.includes(n));
    if (i < 0) return;
    const file = ["recent.js", "sidebar.js", "filter.js"][i];
    if (text.includes("Plan the requested work"))
      return {
        plan: { body: names[i], files: [file], checks: [] },
        message: "Proposed a focused local change.",
      };
    if (!text.includes("Implement only the approved plan")) return;
    if (i < 2) await new Promise((resolve) => gates.set(i, resolve));
    return {
      message: "Added " + file,
      edits: [{ path: file, create: "export const ready = true;\n" }],
    };
  }
  async function exercise(win) {
    const click = (name) =>
      win.getByRole("button", { name, exact: true }).click({ timeout: 8000 });
    const panel = win.getByRole("dialog", { name: "Task activity" });
    await click("Switch project");
    await win
      .getByRole("dialog", { name: "Switch project" })
      .getByText("Counter", { exact: true })
      .click();
    for (const [index, title] of names.entries()) {
      await click("New local task");
      await win.getByLabel("Task title").fill(title);
      if (index === 2)
        await win
          .getByLabel("Implement with", { exact: true })
          .selectOption({ label: "Claude Code · claude-sonnet-fixture" });
      await win
        .getByRole("dialog")
        .getByText(/sample-repo$/)
        .waitFor();
      await win.getByLabel("Base branch").waitFor();
      await click("Draft plan");
      await win
        .getByText("Proposed a focused local change.", { exact: true })
        .waitFor({ timeout: 20000 });
      await click("Review & run");
      await click(index === 2 ? "Approve & queue" : "Approve & implement");
      if (index < 2)
        await win
          .getByRole("button", { name: "Pause", exact: true })
          .waitFor({ timeout: 15000 });
    }
    await win.getByText("Waiting for a coding slot", { exact: true }).waitFor();
    await click("Task activity");
    const row = panel.locator(".activity-row").filter({ hasText: names[2] });
    await row.getByText(/Claude Code · claude-sonnet-fixture/).waitFor();
    await row.getByRole("button", { name: "Hold", exact: true }).click();
    await row.getByText(/On hold/).waitFor();
    await row.getByRole("button", { name: "Resume queue entry" }).click();
    await row.getByText("Waiting for a coding slot").waitFor();
    await panel.getByRole("button", { name: "Queued 1" }).click();
    await row.getByText("Waiting for a coding slot").waitFor();
    await panel.getByRole("button", { name: /^All / }).click();
    await row.scrollIntoViewIfNeeded();
    await win.screenshot({ path: "release/parallel-tasks.png", scale: "css" });
    for (let n = 0; n < 600 && gates.size < 2; n++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(gates.size, 2, "Both implementation turns should be running");
    gates.get(1)();
    await row.getByText(/ready for review/).waitFor({ timeout: 30000 });
    await panel
      .locator(".activity-row")
      .filter({ hasText: names[0] })
      .getByText("Implementing", { exact: true })
      .waitFor();
    await row.getByRole("button", { name: /Review diff/ }).click();
    await win
      .getByText(/export const ready/)
      .first()
      .waitFor({ timeout: 8000 });
    await click("Comment on filter.js line 1");
    const feedback = win.getByLabel("Review feedback");
    const draft = "Check the archived case too.";
    await feedback.fill(draft);
    gates.get(0)();
    await win
      .locator(
        '.activity-toggle [title^="Needs you"][title*="Sort recent projects"]',
      )
      .waitFor({ timeout: 30000 });
    assert.equal(
      await feedback.evaluate((el) => el === document.activeElement),
      true,
    );
    assert.equal(await feedback.inputValue(), draft);
    await click("Task activity");
    await panel
      .locator(".activity-row")
      .filter({ hasText: names[0] })
      .getByRole("button", { name: /Review diff/ })
      .click();
    await win
      .getByRole("button", { name: "Comment on recent.js line 1" })
      .waitFor();
    await click("Back to previous view");
    assert.equal(await feedback.inputValue(), draft);
    await click("New local task");
    await win.getByLabel("Task title").fill("Keep pinned tasks visible");
    await win
      .getByRole("dialog")
      .getByText(/sample-repo$/)
      .waitFor();
    await win.getByLabel("Base branch").waitFor();
    await click("Draft plan");
    await win
      .getByText("Proposed the visibility flag.", { exact: true })
      .waitFor({ timeout: 20000 });
    await click("Review & run");
    await click("Approve & implement");
    await win
      .getByText(/export const visible/)
      .first()
      .waitFor({ timeout: 20000 });
    await click("Test together");
    const group = win.getByRole("region", { name: "Test together" });
    const press = (name) =>
      group
        .getByRole("button", { name, exact: true })
        .click({ timeout: 10000 });
    await group.getByLabel(names[2], { exact: true }).check();
    await group.getByLabel(names[1], { exact: true }).check();
    await win.screenshot({
      path: "release/combination-pick.png",
      scale: "css",
    });
    await press("Preview changes");
    await group
      .getByLabel("Resolution guidance")
      .fill("Preserve both exports.");
    await press("Ask agent");
    await group
      .getByText("Keep both flags available.")
      .waitFor({ timeout: 20000 });
    await win.screenshot({
      path: "release/combination-conflict.png",
      scale: "css",
    });
    await press("Use suggestion");
    const finalText =
      "export const ready = true;\nexport const visible = ready;\n";
    await group.getByLabel("Resolution", { exact: true }).fill(finalText);
    await win.reload();
    await click("Task activity");
    await panel.getByRole("button", { name: "Test together" }).click();
    await press("Preview changes");
    const editor = group.getByLabel("Resolution", { exact: true });
    await editor.waitFor({ timeout: 15000 });
    await win.waitForFunction(
      () => !document.querySelector('[aria-label="Resolution"]')?.disabled,
    );
    assert.equal(await editor.inputValue(), finalText);
    await press("Approve resolution");
    await press("Review checks");
    await group.getByLabel("Combined task title").fill("Filter and pin tasks");
    await group.getByLabel("Combined checks").fill("node --version");
    await win.screenshot({
      path: "release/combination-checks.png",
      scale: "css",
    });
    await press("Create & run checks");
    // The previous review can also show 1/1 passed from the saved project.
    // Keep the check tied to the new review while its worktree is prepared.
    await win
      .locator(".r-title")
      .filter({
        has: win.getByRole("heading", {
          name: "Filter and pin tasks",
          exact: true,
        }),
      })
      .getByText("1/1 passed", { exact: true })
      .waitFor({ timeout: 40000 });
    await win.getByText(/3 source tasks/).click();
    await win.getByLabel("Filter combined files").selectOption("Resolutions");
    await win.screenshot({
      path: "release/combination-review.png",
      scale: "css",
    });
    await win
      .getByText(/export const visible = ready/)
      .first()
      .waitFor();
    await win
      .getByRole("button", { name: /2\. Filter archived tasks/ })
      .click({ timeout: 8000 });
    assert.equal(await feedback.inputValue(), draft);
    await click("Back to previous view");
    await win
      .getByRole("heading", { name: "Filter and pin tasks" })
      .waitFor({ timeout: 8000 });
    console.log(
      "Combined preview, agent suggestion, restored resolution, isolated checks and source navigation passed.",
    );
    await win.getByRole("button", { name: "New session", exact: true }).click();
    console.log(
      "Parallel Codex and Claude tasks, queue hold, resume, automatic dispatch and review passed.",
    );
  }
  return { reply, exercise };
}
