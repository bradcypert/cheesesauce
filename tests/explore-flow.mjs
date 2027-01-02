import { testReports } from "./phone-flow.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { saveProject } from "./project-flow.mjs";

export async function testExplore(app, win, requests) {
  const root = await app.evaluate(({ app }) => app.getPath("userData"));
  const dir = path.join(root, "sample-repo");
  await mkdir(dir);
  const git = (...args) =>
    execFileSync(
      "git",
      [
        "-c",
        "core.autocrlf=false",
        "-c",
        "user.name=Example",
        "-c",
        "user.email=test@example.invalid",
        ...args,
      ],
      { cwd: dir },
    );
  git("init", "-b", "main");
  const write = (name, text) => writeFile(path.join(dir, name), text + "\n");
  await write("calc.js", "export const step = 1;");
  await write("config.js", "export const limit = 23;");
  git("add", ".");
  git("commit", "-m", "Base");
  await write("calc.js", "export const step = 7;");
  await write("config.js", "export const limit = 431;");
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  }, dir);
  const button = (name) =>
    win.getByRole("button", { name, exact: typeof name === "string" });
  await win.getByRole("button", { name: "New session", exact: true }).click();
  await button("Add repository").click();
  await button("Preview calc.js").click();
  await win.getByRole("checkbox", { name: "calc.js" }).check();
  await win.screenshot({
    path: "release/repository-selection.png",
    scale: "css",
  });
  await button("Use selected edits").click();
  await button(/sample-repo main/).waitFor();
  await write("calc.js", "export const step = 19;");
  await win
    .getByRole("textbox", { name: "Message", exact: true })
    .fill("How does the counter work?");
  await button("Preview agent context").click();
  const contextDialog = win.getByRole("dialog", { name: "Agent context" });
  await contextDialog
    .getByText("Selected local edits", { exact: true })
    .click();
  assert.equal(
    await contextDialog.locator("pre:visible").innerText(),
    "calc.js",
  );
  await win.screenshot({ path: "release/agent-context.png", scale: "css" });
  await win.keyboard.press("Escape");
  await win.getByLabel("Send message").click();
  await button(/calc.js · L1/).click({ timeout: 18000 });
  const content = JSON.stringify(requests.at(-1).input);
  assert.match(content, /step = 7/);
  assert.match(content, /limit = 23/);
  assert.doesNotMatch(content, /step = 19|limit = 431/);
  await win.getByText(/step = 7/).waitFor();
  await win.screenshot({ path: "release/repository.png", scale: "css" });
  await button("Close panel").click();
  await button(/config.js · L1/).click();
  await win.getByText(/limit = 23/).waitFor();
  await button("Close panel").click();
  // Both checkouts are disposable and live inside the smoke profile.
  const cli = path.join(root, "report-cli");
  execFileSync("git", ["clone", "--quiet", "--local", dir, cli]);
  execFileSync("git", ["branch", "-m", "develop"], { cwd: cli });
  for (const [checkout, name] of [
    [dir, "Counter"],
    [cli, "Report CLI"],
  ]) {
    await app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [dir],
      });
    }, checkout);
    await button("Projects").click();
    await button("Set up project").click();
    await win.getByLabel("Project name").fill(name);
    await button("Add check").click();
    await win.getByLabel("Check 1", { exact: true }).fill("node --version");
    await saveProject(win);
  }
  const selectProject = async (label) => {
    await button("Switch project").click();
    const dialog = win.getByRole("dialog", { name: "Switch project" });
    await dialog.getByText(label, { exact: true }).click();
  };
  await win.keyboard.press("Control+Shift+p");
  const switcher = win.getByRole("dialog", { name: "Switch project" });
  const searchProject = switcher.getByRole("textbox");
  await searchProject.waitFor();
  await win.screenshot({
    path: "release/switch-project.png",
    scale: "css",
    animations: "disabled",
  });
  await searchProject.fill("orbit desk");
  await searchProject.press("Enter");
  await button("Tasks").click();
  const rows = win.locator(".w-item");
  await rows.filter({ hasText: "Restore saved sessions" }).click();
  await button("Task context").click();
  await win
    .getByRole("dialog", { name: "Task context" })
    .getByText(/Handle the first launch safely/)
    .waitFor();
  await button("Close panel").click();
  await button("Comment on session.js line 2").click();
  const draft = win.getByLabel("Review feedback");
  await draft.fill("Check the missing session fallback.");
  await selectProject("Report CLI");
  await button("Tasks").click();
  await win.getByText("No tasks yet").waitFor();
  await win.getByLabel("Filter work").fill("report");
  await selectProject("Orbit desktop");
  assert.equal(await draft.inputValue(), "Check the missing session fallback.");
  await win.reload();
  assert.equal(await draft.inputValue(), "Check the missing session fallback.");
  await selectProject("Report CLI");
  assert.equal(await win.getByLabel("Filter work").inputValue(), "report");
  await selectProject("Orbit desktop");
  await button("Overview").click();
  await win
    .locator(".w-item")
    .filter({ hasText: "Unsent comment" })
    .first()
    .waitFor();
  await win.screenshot({ path: "release/project-overview.png", scale: "css" });
  const beforeRoutine = requests.length;
  await button("Schedules").click();
  await button("New routine").click();
  await win.getByLabel("Routine name").fill("Check session coverage");
  await win
    .getByLabel("Agent instruction")
    .fill("Add tests for any missing session restoration cases.");
  await win.getByLabel("Editable files").fill("session.test.js");
  await win.getByLabel("Time", { exact: true }).fill("09:00");
  await win.screenshot({ path: "release/routine-editor.png", scale: "css" });
  await button("Preview routine").click();
  await win
    .getByRole("dialog")
    .getByText("node --check session.js", { exact: false })
    .waitFor();
  await win.screenshot({ path: "release/routine-sample.png", scale: "css" });
  await button("Approve & enable").click();
  const schedules = win.getByRole("dialog", { name: "Schedules", exact: true });
  await schedules.getByRole("button", { name: "Pause", exact: true }).click();
  await schedules
    .getByRole("button", { name: "Resume", exact: true })
    .waitFor();
  assert.equal(requests.length, beforeRoutine);
  await schedules.getByRole("button", { name: "Run now", exact: true }).click();
  await schedules
    .getByText("No changes", { exact: true })
    .waitFor({ timeout: 60000 });
  assert.equal(requests.length, beforeRoutine + 1);
  await win.screenshot({ path: "release/schedules.png", scale: "css" });
  await button("Close panel").click();
  await testReports(app, win);
  await button("Schedules").click();
  await schedules.getByRole("button", { name: "Remove", exact: true }).click();
  await button("Confirm removal").click();
  await win.getByText("No scheduled work").waitFor();
  await button("Close panel").click();
  await rows.first().click({ button: "right" });
  await win.getByRole("menuitem", { name: "Quick look" }).waitFor();
  await win.keyboard.press("Escape");
  await win.getByRole("menu").waitFor({ state: "hidden" });
  await rows.first().press("Shift+F10");
  const menu = win.getByRole("menu");
  await menu.waitFor();
  await win.keyboard.press("ArrowDown");
  assert.equal(
    await menu
      .getByRole("menuitem", { name: "Quick look" })
      .evaluate((el) => el === document.activeElement),
    true,
  );
  await win.keyboard.press("Escape");
  await rows.first().and(win.locator(":focus")).waitFor();
  const requestsBeforeLook = requests.length;
  const needs = win.getByRole("button", { name: /^Needs you/ });
  await needs.click();
  assert.equal(await needs.getAttribute("aria-expanded"), "false");
  await win.keyboard.press("/");
  const filter = win.getByLabel("Filter work");
  assert.equal(
    await filter.evaluate((el) => el === document.activeElement),
    true,
  );
  await filter.fill("session");
  await filter.press("ArrowDown");
  await win.keyboard.press("Space");
  const look = win.getByRole("dialog", { name: "Quick look" });
  await look.getByRole("heading").first().waitFor();
  await look.getByText("session.js", { exact: true }).waitFor();
  await win.screenshot({
    path: "release/quick-look.png",
    scale: "css",
    animations: "disabled",
  });
  const first = await look.locator("h2").textContent();
  await win.keyboard.press("ArrowDown");
  await look.locator("h2").filter({ hasNotText: first }).waitFor();
  const second = await look.locator("h2").textContent();
  await win.keyboard.press("Escape");
  await rows.filter({ hasText: second }).and(win.locator(":focus")).waitFor();
  await filter.press("Escape");
  assert.equal(await needs.getAttribute("aria-expanded"), "false");
  await needs.click();
  assert.equal(requests.length, requestsBeforeLook);
  await win.setViewportSize({ width: 800, height: 600 });
  await win.screenshot({ path: "release/overview-small.png", scale: "css" });
  assert.equal(
    await win
      .locator(".w-page")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
    true,
  );
  await win.setViewportSize({ width: 1180, height: 792 });
  await button("Storage").click();
  const storage = win.getByRole("dialog", { name: "Storage" });
  const routine = storage
    .locator("article")
    .filter({ hasText: "Check session coverage" });
  await routine.waitFor();
  await win.screenshot({ path: "release/storage.png", scale: "css" });
  await button("Clear selection").click();
  await routine.getByRole("combobox").selectOption("release");
  await button("Review selection").click();
  await button("Approve cleanup").click();
  await storage.getByText(/1 completed/).waitFor();
  await button("Close panel").click();
  await button("Tasks").click();
  await button(/^Archived \(/).click();
  await rows.filter({ hasText: "Check session coverage" }).click();
  await button("Restore worktree").waitFor();
  await win.reload();
  await win.getByText(/Saved review · R1/).waitFor();
  await win.screenshot({ path: "release/saved-review.png", scale: "css" });
  await button("Restore worktree").click();
  await button("Archive task").waitFor();
  await button("Overview").click();
  assert.equal(requests.length, beforeRoutine + 1);
  await rows
    .filter({ hasText: "Restore saved sessions" })
    .filter({ hasText: "Finish comment" })
    .click();
  await win.locator('textarea[aria-label="Review feedback"]:focus').waitFor();
  await button("Archive task").click();
  await button("Archive and keep files").click();
  await win
    .locator(".saved-review")
    .getByText(/Check the missing session fallback/)
    .waitFor();
  await win.screenshot({ path: "release/archived-diff.png", scale: "css" });
  await button("Overview").click();
  await win.keyboard.press("Control+k");
  await win
    .getByRole("dialog")
    .getByRole("button", { name: "Archived", exact: true })
    .click();
  await win
    .getByRole("dialog")
    .getByText("Restore saved sessions", { exact: true })
    .click();
  await button("Unarchive").click();
  assert.equal(await draft.inputValue(), "Check the missing session fallback.");
  await button("Overview").click();
  await rows
    .filter({ hasText: "Session history disappears after a restart" })
    .press("Enter");
  await button("Review PR #91").click();
  await button("Back to task").waitFor();
  await win.keyboard.press("Escape");
  await button("Back to Overview").click();
  await button("Issues").click();
  await rows.filter({ hasText: "#87" }).first().waitFor();
  await button("Pull requests").click();
  await win
    .getByText(/PR #91/)
    .first()
    .waitFor();
  await selectProject("Counter");
  const messageBox = win.getByRole("textbox", { name: "Message", exact: true });
  await win.keyboard.press("Control+k");
  const jump = win.getByRole("dialog");
  await jump.getByRole("button", { name: "Actions", exact: true }).click();
  await jump.getByRole("textbox").fill("new conversation");
  await jump.getByRole("textbox").press("Enter");
  const convention =
    "In desktop workflow tests, always wait for project settings to close before navigating after a save.";
  await button("Project memory").waitFor();
  await messageBox.fill(convention);
  await win.getByLabel("Send message").click();
  await button("View change").click({ timeout: 18000 });
  const library = win.getByRole("dialog", { name: "Project memory" });
  await library.getByText(convention, { exact: true }).waitFor();
  await library.getByText("tests/*-flow.mjs").waitFor();
  await library.getByRole("button", { name: "Edit", exact: true }).click();
  await library
    .getByRole("textbox", { name: "Guidance", exact: true })
    .fill("Use the shared helper after saving settings.");
  await library.getByRole("button", { name: "Save memory" }).click();
  await library
    .getByText("Use the shared helper after saving settings.", { exact: true })
    .waitFor();
  await win.screenshot({ path: "release/memory-history.png", scale: "css" });
  await library.getByRole("button", { name: "Undo", exact: true }).click();
  await library.getByText("Undid revision 2").waitFor();
  await library.getByRole("button", { name: "Guidance", exact: true }).click();
  await library.getByText(convention, { exact: true }).waitFor();
  await win.keyboard.press("Escape");
  await button("New session").click();
  await messageBox.fill("How should I test tests/task-flow.mjs?");
  await button("1 project memory").click();
  await library.getByText(convention, { exact: true }).waitFor();
  await win.screenshot({ path: "release/memory-picker.png", scale: "css" });
  await button("Exclude all").click();
  await button("Done").click();
  await win.getByLabel("Send message").click();
  await win
    .getByText("The answer is", { exact: false })
    .last()
    .waitFor({ timeout: 18000 });
  assert.doesNotMatch(
    JSON.stringify(requests.at(-1).input),
    /always wait for project settings/,
  );
  await messageBox.fill("What else in tests/task-flow.mjs?");
  await button("1 project memory").waitFor();
  await win.getByLabel("Send message").click();
  await win
    .getByText("The answer is", { exact: false })
    .nth(1)
    .waitFor({ timeout: 18000 });
  assert.match(
    JSON.stringify(requests.at(-1).input),
    /always wait for project settings/,
  );
  await button("New session").click();
  await messageBox.fill("What else in tests/task-flow.mjs?");
  await button("1 project memory").waitFor();
  await messageBox.fill("Counter question");
  await selectProject("Report CLI");
  await button("New session").click();
  assert.equal(await messageBox.inputValue(), "");
  await messageBox.fill("How to test tests/task-flow.mjs?");
  await button("Project memory").click();
  await library.getByText("No active guidance.").waitFor();
  await win.keyboard.press("Escape");
  await messageBox.fill("");
  console.log(
    "Automatic project capture, history, edit, undo, one-message exclusion, recall and project isolation passed.",
  );
  await selectProject("Counter");
  assert.equal(await messageBox.inputValue(), "Counter question");
  const beforeWork = requests.length;
  await button("New").click();
  await win.getByLabel("Work goal").fill("Export the report from both apps");
  await button("Choose projects · No project").click();
  const options = win.getByRole("dialog", { name: "Choose projects" });
  await options.getByRole("button", { name: /^Counter/ }).click();
  await options.getByRole("button", { name: /^Report CLI/ }).click();
  await button("Use 2 projects").click();
  await win.screenshot({ path: "release/new-work-projects.png", scale: "css" });
  await button("Save for later").click();
  // The starter also has this selector while the save is in flight.
  const details = win.getByRole("dialog", { name: "Work details" });
  const savedProjects = details.getByRole("button", {
    name: "Choose projects · 2 projects",
  });
  await savedProjects.waitFor();
  await win.keyboard.press("Escape");
  await details.waitFor({ state: "hidden" });
  await button("Ideas").click();
  await win
    .locator(".id-row")
    .filter({ hasText: "Export the report from both apps" })
    .click();
  await savedProjects.click();
  await options.getByRole("button", { name: /^Counter/ }).click();
  await button("Use 1 project").click();
  await button("Draft one task").click();
  const setup = win.getByRole("dialog", { name: "New local task" });
  await setup
    .locator(".t-repo")
    .filter({ hasText: /report-cli$/ })
    .waitFor({ timeout: 6000 });
  assert.equal(
    await setup.getByLabel("Task title").inputValue(),
    "Export the report from both apps",
  );
  await win.keyboard.press("Escape");
  await setup.waitFor({ state: "hidden" });
  assert.equal(requests.length, beforeWork);
  await button("New").click();
  await win.getByLabel("Work goal").fill("Compare across both projects");
  await button("Choose projects · No project").click();
  await options.getByRole("button", { name: /^Counter/ }).click();
  await options.getByRole("button", { name: /^Report CLI/ }).click();
  await button("Use 2 projects").click();
  await button("Talk it through").click();
  await button("Plan this work").click({ timeout: 20000 });
  await button("Break into tasks").click({ timeout: 20000 });
  await button("Review projects").click({ timeout: 20000 });
  await details.getByText("Report CLI", { exact: true }).waitFor();
  await win.screenshot({ path: "release/work-assignments.png", scale: "css" });
  await details.getByRole("button", { name: "Plan remaining tasks" }).click();
  const shared = win.getByRole("dialog", { name: "Plan remaining tasks" });
  await shared.getByText("2 to approve").waitFor({ timeout: 10000 });
  await shared.getByRole("button", { name: "Cancel" }).click();
  await win
    .getByRole("region", { name: "Feature workspace" })
    .getByRole("button", { name: "Close panel" })
    .click();
  console.log(
    "Saved independent work, switched projects, drafted a single task and handed a multi-project discussion to feature approval.",
  );
  await button("Conversations").click();
  await rows.filter({ hasText: "How does the counter work?" }).click();
  console.log(
    "Project membership, scoped filters, linked PR, inline draft and restart passed.",
  );
  await button("Turn into work").click();
  await button("Feature").click();
  const beforeBrief = requests.length;
  await win.getByRole("dialog").getByRole("checkbox").first().uncheck();
  await win.getByLabel("Breakdown instructions").fill("Export to CSV");
  await button("Start with a brief").click();
  assert.equal(await win.getByLabel("New idea").inputValue(), "Export to CSV");
  await win
    .getByText(/Include messages from this conversation · 1\/12/)
    .waitFor();
  await win.getByText(/Include messages from this conversation/).click();
  assert.equal(
    await win
      .getByRole("dialog")
      .getByRole("checkbox", { checked: true })
      .count(),
    1,
  );
  assert.equal(
    await win.getByRole("dialog").getByRole("checkbox").first().isChecked(),
    false,
  );
  assert.equal(requests.length, beforeBrief);
  await win.keyboard.press("Escape");
  await button("Turn into work").click();
  await button("Feature").click();
  await button("Plan a feature").click();
  await win.getByLabel("Feature title").fill("Coordinated export");
  await button("Add project").click();
  await win
    .getByRole("combobox", { name: "Add project" })
    .selectOption({ label: "Report CLI · develop" });
  await button("Earlier").click();
  await win
    .getByLabel("Merge reason for Report CLI")
    .fill("Accept both report formats first.");
  await button("Keep my tasks").click();
  await win
    .locator(".ft-split aside button")
    .filter({ hasText: "CLI export" })
    .click();
  await win
    .getByLabel("Task repository")
    .selectOption({ label: "Report CLI · develop" });
  await button("Plan remaining tasks").click();
  const batch = win.getByRole("dialog", { name: "Plan remaining tasks" });
  await batch.getByText("3 to approve").waitFor();
  await button("Inspect repositories").click();
  await button("Approve 3 tasks").waitFor({ timeout: 30000 });
  await batch.getByRole("button", { name: /^Shared CSV writer/ }).click();
  await batch
    .getByRole("textbox", { name: "Implementation", exact: true })
    .fill("Keep the header stable.");
  await batch.getByRole("button", { name: /^CLI export/ }).click();
  await batch.getByLabel(/Pause before starting/).check();
  await button("Review batch").click();
  await batch.getByText("Keep the header stable.").waitFor();
  await batch.getByText(/Pause for reference selection/).waitFor();
  await win.screenshot({ path: "release/feature-batch.png", scale: "css" });
  await batch.getByRole("button", { name: /^Shared CSV writer/ }).click();
  assert.equal(
    await batch
      .getByRole("textbox", { name: "Implementation", exact: true })
      .inputValue(),
    "Keep the header stable.",
  );
  await batch.getByRole("button", { name: "Cancel" }).click();
  await button("Plan remaining tasks").waitFor();
  await button("Integration & delivery").waitFor();
  await selectProject("Report CLI");
  await messageBox.waitFor();
  await selectProject("Counter");
  await button("Integration & delivery").click();
  const delivery = win.getByRole("region", { name: "Integration & delivery" });
  await delivery.getByText("1. Report CLI", { exact: true }).waitFor();
  assert.equal(await button("Run shared check").isDisabled(), true);
  await win.screenshot({
    path: "release/feature-integration.png",
    scale: "css",
  });
  await delivery.getByRole("button", { name: "Close panel" }).click();
  await writeFile(path.join(cli, "format.txt"), "Optional delivery date\n");
  git("-C", cli, "add", "format.txt");
  git("-C", cli, "commit", "-m", "New CLI format");
  const agentRequests = requests.length;
  await button("Targets").click();
  await button("Check targets").click();
  const updates = win.getByRole("region", { name: "Review target updates" });
  await updates
    .getByRole("button", { name: /Report CLI Target changed/ })
    .click();
  await updates.getByText(/1 incoming file/).waitFor();
  await updates.getByText(/Optional delivery date/).waitFor();
  await win.screenshot({ path: "release/feature-updates.png", scale: "css" });
  await button("Back to feature").click();
  assert.equal(requests.length, agentRequests);
  await win.screenshot({ path: "release/feature-projects.png", scale: "css" });
  await button("Close panel").click();
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  }, dir);
  await button("Turn into work").click();
  await button("Feature").click();
  await button("Plan a feature").click();
  await win.getByLabel("Feature title").waitFor({ timeout: 15000 });
  const featureCount = requests.length;
  await win.getByLabel("Feature delivery").selectOption("separate");
  await win.screenshot({ path: "release/feature-plan.png", scale: "css" });
  await button("Save feature").click();
  await button("Plan task").waitFor();
  const featureTrack = win.getByRole("group", { name: "Feature tasks" });
  assert.equal(await featureTrack.locator('[data-done="true"]').count(), 0);
  assert.equal(await featureTrack.locator('[aria-current="step"]').count(), 1);
  await win.screenshot({ path: "release/feature-workspace.png", scale: "css" });
  const writes = () => app.evaluate(() => globalThis.writes.length);
  const beforeSharing = await writes();
  await button("Share plan").click();
  await button("Choose destination").click();
  await button("northstar/orbit").click();
  await button("Linked issues").click();
  await win.getByText(/Relationships · review after/).waitFor();
  await button("Checklist").click();
  await win.screenshot({ path: "release/feature-share.png", scale: "css" });
  await win.locator(".sh-row summary").first().click();
  await button("Reuse an issue").click();
  await win.getByLabel("Issue key or title").fill("#87");
  await button("Search").click();
  await button(/#87 · Revised title/).click();
  await button("Review actions").click();
  await button("Approve 1 action").waitFor();
  assert.equal(await writes(), beforeSharing);
  await button("Approve 1 action").click();
  await button(/#87 · open/).waitFor({ timeout: 5000 });
  assert.equal(await writes(), beforeSharing + 1);
  await button("Done").click();
  await win
    .locator(".ft-split aside button")
    .filter({ hasText: "CLI export" })
    .click();
  await win.getByText("Use the shared CSV format.").waitFor();
  assert.equal(await button("Plan task").count(), 0);
  await button("Close panel").click();
  assert.equal(requests.length, featureCount);
  await app.evaluate(() => globalThis.checkSharedTask());
  await button("Home").click();
  await win
    .locator(".w-item")
    .filter({ hasText: "Export counter reports" })
    .filter({ hasText: "Review tracker changes" })
    .click();
  await win.getByText(/Checked on the tracker/).waitFor();
  await win.screenshot({ path: "release/feature-sync.png", scale: "css" });
  await button("Keep difference").click();
  await win.getByText("No updates pending").waitFor();
  await button("Done").click();
  assert.equal(await writes(), beforeSharing + 1);
  await button("Plan task").click();
  await button("Draft plan").waitFor();
  assert.equal(requests.length, featureCount);
  await button("Feature").click();
  await button("Open task").waitFor();
  await button("Close panel").click();
  await button("Source session").click();
  await button("Turn into work").click();
  await button("Tasks & drafts").click();
  await button("Preview work").click();
  await win.getByLabel("Keep Test the counter").check({ timeout: 15000 });
  await win.getByLabel("Keep Document counter").check();
  await win
    .getByLabel("Title", { exact: true })
    .nth(1)
    .fill("Explain the default limit");
  await button("Choose repository").click();
  await win.getByText("northstar/orbit", { exact: true }).last().click();
  const count = requests.length;
  const baseline = await writes();
  await win.screenshot({ path: "release/work-preview.png", scale: "css" });
  await button("Save selected (2)").click();
  await button("Open task").click();
  await button("Draft plan").waitFor();
  assert.equal(requests.length, count);
  git("add", "calc.js");
  git("commit", "-m", "Later revision");
  await button("Draft plan").click();
  await win.getByText(/checkout is now at/).waitFor();
  assert.equal(requests.length, count);
  await button(/Plan from [0-9a-f]/).click();
  await win
    .getByText("I checked the original counter.")
    .waitFor({ timeout: 15000 });
  assert.match(JSON.stringify(requests.at(-1).input), /step = 1;/);
  assert.doesNotMatch(JSON.stringify(requests.at(-1).input), /step = (7|19);/);
  await button("Source session").click();
  await button("Turn into work").click();
  await button("Open draft").click();
  await win
    .getByText("Explain the default limit", { exact: true })
    .last()
    .waitFor();
  await win.getByText(/Include an example using the default limit/).waitFor();
  assert.equal(await writes(), baseline);
  await button("Source session").click();
  await button("Turn into work").click();
  await button("Choose messages").click();
  await button("One task").click();
  await win.screenshot({ path: "release/work-choice.png", scale: "css" });
  await button("Preview task").click();
  await button("Save & draft plan").waitFor();
  await win.screenshot({ path: "release/work-task.png", scale: "css" });
  const beforePlan = requests.length;
  await button("Save & draft plan").click();
  await win.getByText(/checkout is now at/).waitFor();
  assert.equal(requests.length, beforePlan);
  await button(/Plan from [0-9a-f]/).click();
  await win
    .getByText("I checked the original counter.")
    .waitFor({ timeout: 15000 });
  assert.match(JSON.stringify(requests.at(-1).input), /step = 1;/);
  assert.equal(await writes(), baseline);
  await button("Source session").click();
  await button("Turn into work").click();
  await button("Choose messages").click();
  await button("Preview task").click();
  await button("Save for later").waitFor();
  const beforeSave = requests.length;
  await button("Save for later").click();
  await button("Open task").click();
  await button("Draft plan").waitFor();
  assert.equal(requests.length, beforeSave);
  assert.equal(await writes(), baseline);
  await button("Source session").click();
  await button("Turn into work").waitFor();
  console.log(
    "Repository snapshots, linked excerpts, mixed previews and local-only saves passed.",
  );
}
