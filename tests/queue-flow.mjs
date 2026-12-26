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
    for (const [index, title] of names.entries()) {
      await click("New local task");
      await win.getByLabel("Task title").fill(title);
      await click("Choose a local Git repository");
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
      .locator(".t-rail button")
      .filter({ hasText: names[0] })
      .getByText(/Review · R1/)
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
    await win.getByText("New session", { exact: false }).first().click();
    console.log(
      "Two parallel model turns, queue hold, resume, automatic dispatch and review passed.",
    );
  }
  return { reply, exercise };
}
