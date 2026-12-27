import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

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
  await win.getByText("New session", { exact: false }).first().click();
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
    await button("Save locally").click();
  }
  await button("Turn into work").click();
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
  await button("Save feature").click();
  await button("Integration & delivery").click();
  const delivery = win.getByRole("dialog", { name: "Integration & delivery" });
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
  const updates = win.getByRole("dialog", { name: "Review target updates" });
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
  await button("Plan a feature").click();
  await win.getByLabel("Feature title").waitFor({ timeout: 15000 });
  const featureCount = requests.length;
  await win.getByLabel("Feature delivery").selectOption("separate");
  await win.screenshot({ path: "release/feature-plan.png", scale: "css" });
  await button("Save feature").click();
  await button("Plan task").waitFor();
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
  await button("Turn into work").waitFor();
  console.log(
    "Repository snapshots, linked excerpts, mixed previews and local-only saves passed.",
  );
}
