import { saveProject } from "./project-flow.mjs";
import { compareRegion, namedControls } from "./visual.mjs";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { pack } from "tar-stream";
import { buffer } from "node:stream/consumers";
import { backlogResponse } from "./backlog-flow.mjs";
import { approveOnPhone } from "./phone-flow.mjs";
import { testDelivery } from "./delivery-flow.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
const plan = {
  body: "Restore the saved session when the desktop app starts.\n\n1. Read the last selected session before showing the sidebar.\n2. Use the empty state when no session was saved.\n3. Add a regression test for restart.\n\nAcceptance criteria\nThe last selected session survives a restart.",
  files: ["session.js", "session.test.js"],
  checks: ["node session.test.js"],
};
export function taskResponse(input) {
  const backlog = backlogResponse(input);
  if (backlog) return backlog;
  const text = JSON.stringify(input);
  if (text.includes("For a routine with nothing to change"))
    return {
      message: "Session coverage is current.",
      noChange: true,
      edits: [],
    };
  if (text.includes("Draft a pull request reply")) {
    assert.ok(text.includes("Can an empty shortcut reach the lookup?"));
    assert.ok(text.includes("return key.trim()"));
    assert.ok(!text.includes("Private draft"));
    return {
      reply: "The lookup still receives an empty key. I’ll add coverage.",
    };
  }
  if (text.includes("Pull request investigation.")) {
    assert.ok(
      !text.includes("Does this account for a blank key?"),
      "A private draft leaked.",
    );
    assert.ok(text.includes("return key.trim()"));
    return {
      answer: "Trimming changes which key is looked up.",
      findings: [
        { id: 1, text: "Add a test for whitespace-only input." },
        { id: 9999, text: "This location is unverified." },
      ],
    };
  }
  if (text.includes("Repository investigation.")) {
    const prompt = input.findLast((item) => item.role === "user").content[0]
      .text;
    const data = JSON.parse(prompt.split("\n").at(-1));
    if (!data.excerpts.length) return { read: ["calc.js", "config.js"] };
    return {
      answer: "The counter uses a local increment and a committed limit.",
      references: [
        { path: "calc.js", start: 1, end: 1 },
        { path: "config.js", start: 1, end: 1 },
      ],
    };
  }
  if (text.includes("Plan a single software feature"))
    return {
      title: "Export counter reports",
      outcome:
        "Desktop and CLI export identical CSV files, including quoted names.",
      checks: ["node report.test.js"],
      steps: [
        {
          key: "writer",
          title: "Shared CSV writer",
          goal: "Write the current count and limit to CSV.",
          criteria: "Quote names containing commas, quotes or line breaks.",
          needs: [],
        },
        ...["Desktop", "CLI"].map((name) => ({
          key: name,
          title: name + " export",
          goal: "Export a report from the " + name + ".",
          criteria: "The file matches the shared writer.",
          needs: [{ key: "writer", reason: "Use the shared CSV format." }],
        })),
      ],
    };
  if (text.includes("Return exactly one local task"))
    return {
      items: [
        {
          kind: "local",
          title: "Test the counter boundary",
          goal: "Test the limit",
          criteria: "Stops at the configured maximum.",
        },
      ],
    };
  if (text.includes("Turn discussion into work."))
    return {
      items: [
        {
          kind: "local",
          title: "Test the counter",
          goal: "Check how the counter behaves at its limit.",
          criteria: "The counter stops at the configured maximum.",
        },
        {
          kind: "github",
          title: "Document counter",
          goal: "Explain how the limit works.",
          criteria: "Include an example using the default limit.",
        },
        {
          kind: "linear",
          title: "Deferred idea",
          goal: "Explore alternatives.",
          criteria: "Compare two options.",
        },
      ],
    };
  if (text.includes("Independently review this diff"))
    return {
      summary: "One input case needs coverage.",
      findings: [
        { file: 1, row: 1, text: "Cover invalid session identifiers." },
      ],
    };
  if (!text.includes("working inside Cheesesauce")) return;
  if (text.includes("Address only the selected review feedback")) {
    assert.ok(!text.includes("Cover invalid session identifiers."));
    const prompt = input.findLast((item) => item.role === "user").content[0]
      .text;
    const data = JSON.parse(prompt.split("\n").at(-1));
    if (data.feedback.some((x) => x.kind === "check")) {
      assert.equal(data.feedback.length, 2);
      assert.doesNotMatch(
        text,
        /separate discussion about configuration|Please cover whitespace too/,
      );
      return {
        message: "Handled whitespace.",
        edits: [
          {
            path: "session.js",
            find: "return saved || null;",
            replace: "return saved?.trim() || null;",
          },
          {
            path: "session.test.js",
            find: "if (restore('')",
            replace:
              "if (restore(' ') !== null) process.exit(1);\nif (restore('')",
          },
        ],
        replies: data.feedback.map((f) => ({
          id: f.id,
          text: "Added a whitespace regression test.",
        })),
      };
    }
    assert.equal(data.feedback.length, 1);
    assert.match(data.feedback[0].text, /empty string/);
    return {
      message: "An empty value now opens a fresh session.",
      replies: [
        {
          id: data.feedback[0].id,
          text: "Empty strings now return null. I added a regression check.",
        },
      ],
      edits: [
        {
          path: "session.js",
          find: "return saved ?? null;",
          replace: "return saved || null;",
        },
        {
          path: "session.test.js",
          find: "if (restore(",
          replace: "if (restore('') !== null) process.exit(1);\nif (restore(",
        },
      ],
    };
  }
  if (
    text.includes("Handle the first launch safely.") &&
    text.includes("Implement only the approved plan")
  ) {
    if (text.includes("Repair the failed project checks")) {
      assert.match(text, /Honor the original saved value/);
      assert.match(text, /Value was lost/);
      return {
        message: "Kept the original value.",
        edits: [
          {
            path: "session.js",
            find: "return undefined;",
            replace: "return saved ?? null;",
          },
        ],
      };
    }
    return {
      message: "First guided attempt.",
      edits: [
        {
          path: "session.js",
          find: "return null;",
          replace: "return undefined;",
        },
        {
          path: "session.test.js",
          create:
            "const restore=require('./session'); if (restore('saved') !== 'saved') throw Error('Value was lost');\n",
        },
      ],
    };
  }
  if (text.includes("Implement only the approved plan")) {
    assert.match(text, /Preserve the empty state/);
    return {
      message:
        "Restored the saved session and added a restart regression test.",
      edits: [
        {
          path: "session.js",
          find: "return null;",
          replace: "return saved ?? null;",
        },
        {
          path: "session.test.js",
          create:
            "const restore = require('./session');\nif (restore('saved') !== 'saved' || restore() !== null) process.exit(1);\n",
        },
      ],
    };
  }
  if (text.includes("Test the counter")) {
    if (!text.includes("step = ")) return { read: ["calc.js"] };
    return {
      message: "I checked the original counter.",
      plan: { body: "Add a boundary check", files: ["calc.js"], checks: [] },
    };
  }
  if (!text.includes("module.exports"))
    return {
      read: ["session.js"],
      message: "Checking how the app restores a session.",
    };
  if (text.includes("Keep the empty state"))
    return {
      message:
        "I added an explicit check for a first launch without a session.",
      plan: {
        ...plan,
        body: plan.body + " Preserve the empty state on first launch.",
      },
    };
  return {
    message:
      "I found the restore function in session.js. It currently discards the saved value. The change can stay local to that function and its test.",
    plan,
  };
}
export async function testTask(app, win) {
  const dir = await app.evaluate(({ app }) => app.getPath("userData"));
  const repo = path.join(dir, "example repo ü");
  await mkdir(repo);
  const git = (...args) => execFileSync("git", args, { cwd: repo });
  git("init", "-b", "main");
  await writeFile(
    path.join(repo, "session.js"),
    "module.exports = function restore(saved) {\n  return null;\n};\n",
  );
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.invalid");
  git("add", ".");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-m",
    "base",
  );
  git("remote", "add", "origin", "https://github.com/northstar/orbit.git");
  await writeFile(
    path.join(repo, "session.js"),
    "This unsaved edit must survive.",
  );
  await app.evaluate(({ dialog }, repo) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [repo],
    });
  }, repo);
  const click = (name) =>
    win.getByRole("button", { name, exact: true }).click({ timeout: 5000 });
  await click("Plan issue");
  await click("Connections");

  await win.getByText("Verified for tasks and reviews").waitFor();
  await win
    .locator("dialog.scrim")
    .getByLabel("Close", { exact: true })
    .click();
  const picker = win.getByLabel("Implement with", { exact: true });
  await picker.selectOption({ label: "Claude Code · claude-sonnet-fixture" });
  await picker.selectOption({ label: "Codex · gpt-6.2-sol" });
  await win.screenshot({ path: "release/agent-choice.png", scale: "css" });
  await click("Choose a local Git repository");
  await win.getByText(/Uncommitted changes stay/).waitFor();
  await click("Draft plan");
  await win.getByText("v1", { exact: true }).waitFor({ timeout: 15000 });
  await win
    .getByLabel("Discuss plan")
    .fill("Keep the empty state on first launch.");
  const activity = win.getByRole("dialog", { name: "Task activity" });
  await win.getByLabel("Discuss plan").press("Control+Shift+a");
  await activity.getByText("Plan v1 ready for approval").waitFor();
  await activity.getByLabel("Parallel coding runs").selectOption("1");
  await win.keyboard.press("Escape");
  await activity.waitFor({ state: "hidden" });
  await win
    .locator('textarea[aria-label="Discuss plan"]:focus')
    .waitFor({ timeout: 2500 });
  assert.equal(
    await win.getByLabel("Discuss plan").inputValue(),
    "Keep the empty state on first launch.",
  );
  await click("Task activity");
  await activity.getByLabel("Parallel coding runs").selectOption("2");
  await win.screenshot({ path: "release/task-activity.png", scale: "css" });
  await activity.getByLabel("Close panel").click();
  await click("Preview agent context");
  const context = win.getByRole("dialog", { name: "Agent context" });
  await context.getByText("Your message", { exact: true }).click();
  await context
    .getByText("Keep the empty state on first launch.", { exact: true })
    .waitFor();
  await win.keyboard.press("Escape");
  const divider = win.getByRole("separator", {
    name: "Task conversation width",
  });
  const previous = Number(await divider.getAttribute("aria-valuenow"));
  await divider.press("ArrowRight");
  assert.equal(
    Number(await divider.getAttribute("aria-valuenow")),
    previous + 12,
  );
  await divider.press("Enter");
  await click("Send feedback");
  await win.getByText("v2", { exact: true }).waitFor({ timeout: 15000 });
  await win.screenshot({ path: "release/task-plan.png", scale: "css" });
  await win.setViewportSize({ width: 800, height: 600 });
  await win.screenshot({ path: "release/task-small.png", scale: "css" });
  await win.setViewportSize({ width: 1180, height: 792 });
  const body = win.getByLabel("Plan", { exact: true });
  const revised = (await body.inputValue()) + " Keep changes minimal.";
  await body.fill(revised);
  await click("Back to issues");
  await win.getByRole("button", { name: "Plan another task" }).waitFor();
  await click("Review plan");
  assert.equal(await body.inputValue(), revised);
  await click("Save plan");
  await win.getByText("v3", { exact: true }).waitFor();
  await click("Review & run");
  await win
    .getByRole("dialog")
    .getByText(/Preserve the empty state/)
    .waitFor();
  assert.equal(
    git("worktree", "list", "--porcelain")
      .toString()
      .match(/^worktree /gm).length,
    1,
  );
  await win.screenshot({ path: "release/task-approval.png", scale: "css" });
  await approveOnPhone(app, win);
  await win
    .getByRole("button", { name: "Open folder" })
    .waitFor({ timeout: 20000 });
  await win
    .getByText(/\+  return saved/)
    .first()
    .waitFor({ timeout: 20000 });
  await win.getByText("1/1 passed").waitFor();
  await win.screenshot({ path: "release/task-review.png", scale: "css" });
  assert.equal(
    await readFile(path.join(repo, "session.js"), "utf8"),
    "This unsaved edit must survive.",
  );
  assert.equal((await app.evaluate(() => globalThis.writes)).length, 0);
  await click("Comment on session.js line 2");
  await click("Focus mode");
  assert.equal(
    await win.getByRole("button", { name: "Switch project" }).count(),
    0,
  );
  await win.getByLabel("Review feedback").fill("Draft text remains.");
  await win.mouse.move(0, 0);
  await namedControls(win.locator(".g-shell"));
  await compareRegion(win.locator(".g-bar"), "review-tools");
  await compareRegion(
    win.locator(".g-shell .r-file").first(),
    "inline-feedback",
  );
  await win.screenshot({ path: "release/review-focused.png", scale: "css" });
  await win.getByLabel("Review feedback").press("Escape");
  assert.equal(
    await win
      .getByRole("button", { name: "Exit focus mode" })
      .evaluate((el) => el === document.activeElement),
    true,
  );
  await win.keyboard.press("Escape");
  await win.getByRole("button", { name: "Focus mode" }).waitFor();
  await win.keyboard.press("f");
  await click("Exit focus mode");
  assert.equal(
    await win.getByLabel("Review feedback").inputValue(),
    "Draft text remains.",
  );
  const sessionDiff = win.locator(".r-file").filter({
    has: win.locator("summary").getByText("session.js", { exact: true }),
  });
  await sessionDiff.getByText("Whole file").click();
  await sessionDiff.getByText("Diff only").waitFor();
  await sessionDiff
    .locator(".r-line.add .g-word")
    .getByText("saved", { exact: true })
    .first()
    .click();
  await win.getByText(/Diff text matches/).waitFor();
  await click("Close inspector");
  assert.equal(
    await win.getByLabel("Review feedback").inputValue(),
    "Draft text remains.",
  );
  await win.reload();
  assert.equal(
    await win.getByLabel("Review feedback").inputValue(),
    "Draft text remains.",
  );
  await win.keyboard.press("Control+Shift+h");
  await win.getByRole("heading", { name: "Home" }).waitFor();
  await win
    .getByText(/Unsent comment/)
    .first()
    .waitFor();
  await win.keyboard.press("Control+k");
  await win.getByRole("textbox", { name: "Find work" }).fill("#87");
  await win.keyboard.press("Enter");
  assert.equal(
    await win.getByLabel("Review feedback").inputValue(),
    "Draft text remains.",
  );
  await click("Back to Home");
  await win.getByRole("heading", { name: "Home" }).waitFor();
  await win
    .locator(".is-resume")
    .getByRole("button", { name: /Finish comment/ })
    .click();
  await win.locator('textarea[aria-label="Review feedback"]:focus').waitFor();
  await win.getByLabel("Review feedback").waitFor();
  await win.reload();
  await win.getByLabel("Review feedback").waitFor();
  await click("Back to issues");
  await click("Tasks");
  await win.locator(".w-item").first().click();
  assert.equal(
    await win.getByLabel("Review feedback").inputValue(),
    "Draft text remains.",
  );
  await win
    .getByLabel("Review feedback")
    .fill("Treat an empty string as a missing session and test it.");
  await click("Add comment");
  await click("AI review");
  const reviewer = win.getByLabel("Review with", { exact: true });
  await reviewer.selectOption({ label: "Claude Code · claude-sonnet-fixture" });
  await win.getByText("Inspect exact project data to be sent").click();
  const preview = await win.locator(".agent-preview pre").innerText();
  assert.doesNotMatch(preview, /Treat an empty string as a missing session/);
  await win.screenshot({ path: "release/agent-review.png", scale: "css" });
  await click("Cancel");
  assert.equal(await app.evaluate(() => globalThis.claudePrompts.length), 1);
  await click("AI review");
  await reviewer.selectOption({ label: "Claude Code · claude-sonnet-fixture" });
  await click("Start review");
  await win
    .getByText("Cover invalid session identifiers.")
    .waitFor({ timeout: 15000 });
  const prompts = await app.evaluate(() => globalThis.claudePrompts);
  assert.equal(prompts.length, 2);
  assert.deepEqual(
    JSON.parse(prompts[1].split("\n").at(-1)),
    JSON.parse(preview),
  );
  await win.screenshot({ path: "release/review-threads.png", scale: "css" });
  await win.getByRole("button", { name: "File issue" }).last().click();
  await win
    .getByRole("dialog")
    .getByText(/Selected context/)
    .waitFor();
  await win.keyboard.press("Escape");
  const toast = win.locator(".ds-toast");
  if (await toast.count())
    assert.ok(
      await toast.evaluate(
        (el) =>
          el.getBoundingClientRect().top >=
          document.querySelector(".r-foot").getBoundingClientRect().bottom - 1,
      ),
    );
  await click("Send feedback (1)");
  await win.screenshot({ path: "release/review-send.png", scale: "css" });
  await click("Revise & rerun checks");
  await win
    .getByText("Empty strings now return null. I added a regression check.")
    .waitFor({ timeout: 20000 });
  await win.getByLabel("Comparison").selectOption("delta");
  await win.getByText(/^-  return saved \?\?/).waitFor({ timeout: 5000 });
  await win.screenshot({ path: "release/review-revised.png", scale: "css" });
  await win.setViewportSize({ width: 800, height: 600 });
  await win.screenshot({ path: "release/review-small.png", scale: "css" });
  await win.setViewportSize({ width: 1180, height: 792 });
  await win.getByLabel("Comparison").selectOption("all");
  await win
    .getByRole("button", { name: "Resolve", exact: true })
    .first()
    .click();
  await click("Reopen");
  await win.getByLabel("Revision", { exact: true }).selectOption("1");
  await click("Latest revision");
  await click("Accept locally");
  await click("Accept revision");
  await win.getByText("Accepted locally", { exact: true }).first().waitFor();
  await testDelivery(app, win, git);
  await click("New issue");
  await win
    .getByRole("dialog")
    .getByText(/From #87/)
    .waitFor();
  await win.keyboard.press("Escape");
  await click("Review local diff");
  await click("Choose a local Git repository");
  await click("Open review");
  await win
    .getByText(/This unsaved edit must survive/)
    .first()
    .waitFor();
  await click("Back to session");
  const pkg = { name: "demo", version: "1.0.0" };
  await writeFile(path.join(repo, "package.json"), JSON.stringify(pkg));
  await writeFile(
    path.join(repo, "package-lock.json"),
    JSON.stringify({ ...pkg, lockfileVersion: 3, packages: { "": pkg } }),
  );
  await writeFile(path.join(repo, ".gitignore"), "node_modules/\n");
  git("add", "package.json", "package-lock.json", ".gitignore");
  git("commit", "-m", "Test locked setup");
  await click("New local task");
  await win.getByLabel("Task title").fill("Restore saved sessions");
  await win
    .getByLabel("Task description")
    .fill("Handle the first launch safely.");
  await click("Choose a local Git repository");
  await win.getByLabel("Base branch").waitFor();
  await win.screenshot({ path: "release/local-task.png", scale: "css" });
  await click("Draft plan");
  await win.getByText("v1", { exact: true }).waitFor({ timeout: 15000 });
  await win.getByText("Task description", { exact: true }).waitFor();
  await click("Review & run");
  await win.getByLabel("Dependencies", { exact: true }).selectOption("offline");
  await win.getByLabel("Automatic repairs").selectOption("1");
  await win.getByLabel("Automatic repairs").scrollIntoViewIfNeeded();
  await win.screenshot({ path: "release/guided-settings.png", scale: "css" });
  await click("Schedule once");
  await click("Approve & schedule");
  await win
    .locator(".t-queued")
    .getByText(/Scheduled/)
    .waitFor();
  await click("Reschedule");
  await click("Save time");
  await click("Run once now");
  await win
    .getByText("Implementing the approved plan", { exact: true })
    .first()
    .waitFor({ timeout: 60000 });
  await click("Pause");
  await win
    .locator(".g-controls")
    .getByRole("button", { name: "Resume", exact: true })
    .last()
    .waitFor({ timeout: 15000 });
  await win.getByLabel("Steer agent").fill("Honor the original saved value");
  await click("Send guidance");
  await win.getByText(/Queued for the next agent step/).waitFor();
  await win
    .locator(".t-checks")
    .getByText("pending", { exact: true })
    .waitFor();
  await win.screenshot({ path: "release/guided-paused.png", scale: "css" });
  await win
    .locator(".g-controls")
    .getByRole("button", { name: "Resume", exact: true })
    .click();
  await win
    .locator(".r-title")
    .getByText("1/1 passed")
    .waitFor({ timeout: 60000 });
  await win
    .locator(".r-title")
    .getByText(/2 attempts/)
    .click();
  await win.getByText(/2 · Repair/).click();
  await win.getByText(/Guidance · Honor the original saved value/).waitFor();
  await win.screenshot({ path: "release/guided-review.png", scale: "css" });
  await click("Rerun checks");
  await click("Run checks");
  await win
    .locator(".r-title")
    .getByText("1/1 passed")
    .waitFor({ timeout: 30000 });
  assert.equal(
    await readFile(path.join(repo, "session.js"), "utf8"),
    "This unsaved edit must survive.",
  );
  console.log(
    "Offline setup, pause, steering, repair, attempt history and independent rerun passed.",
  );
  await click("Back to session");
  // Exercise the real Electron bridge with a disposable package and an in-memory registry.
  const tar = pack();
  tar.entry(
    { name: "package/package.json" },
    JSON.stringify({ name: "orbit-fixture", version: "1.0.0" }),
  );
  tar.entry({ name: "package/index.js" }, "module.exports = 42;");
  tar.finalize();
  const bytes = gzipSync(await buffer(tar));
  const url =
    "https://registry.npmjs.org/orbit-fixture/-/orbit-fixture-1.0.0.tgz";
  const updated = { ...pkg, dependencies: { "orbit-fixture": "1.0.0" } };
  await writeFile(path.join(repo, "package.json"), JSON.stringify(updated));
  await writeFile(
    path.join(repo, "package-lock.json"),
    JSON.stringify({
      ...pkg,
      lockfileVersion: 3,
      packages: {
        "": updated,
        "node_modules/orbit-fixture": {
          version: "1.0.0",
          resolved: url,
          integrity:
            "sha512-" + createHash("sha512").update(bytes).digest("base64"),
        },
      },
    }),
  );
  git("add", "package.json", "package-lock.json");
  git("commit", "-m", "Exercise project download approval");
  await app.evaluate(
    (_, { url, body }) => {
      const prior = globalThis.fetch;
      globalThis.restoreRegistry = () => {
        globalThis.fetch = prior;
      };
      globalThis.registryRequests = 0;
      globalThis.fetch = async (target, options) => {
        if (target !== url) return prior(target, options);
        globalThis.registryRequests++;
        if (options.credentials !== "omit" || options.redirect !== "error")
          throw Error("Unsafe registry request");
        return new Response(Buffer.from(body, "base64"));
      };
    },
    { url, body: bytes.toString("base64") },
  );
  await click("Projects");
  await click("Set up project");
  await win.getByLabel("Project name").fill("Orbit desktop");
  await click("Add check");
  await win
    .getByLabel("Check 1", { exact: true })
    .fill("node --check session.js");
  await click("Review dependencies");
  await win
    .locator(".dep-panel")
    .getByText("orbit-fixture", { exact: true })
    .waitFor();
  await win
    .locator(".dep-panel")
    .getByRole("button", { name: "Cancel" })
    .click();
  assert.equal(await app.evaluate(() => globalThis.registryRequests), 0);
  await click("Review dependencies");
  await click("Approve downloads once");
  await win.getByText("No downloads needed", { exact: true }).waitFor();
  await win.locator(".dep-panel").getByText("package-lock.json").waitFor();
  assert.equal(await win.getByText("Approve downloads once").count(), 0);
  assert.equal(
    await app.evaluate(() => {
      globalThis.restoreRegistry();
      return globalThis.registryRequests;
    }),
    1,
  );
  assert.equal(
    await win
      .locator(".pj-trial")
      .getByText("Verified", { exact: true })
      .count(),
    0,
  );
  await click("Try setup");
  await win
    .locator(".pj-trial")
    .getByText("Verified", { exact: true })
    .waitFor({ timeout: 60000 });
  await win.screenshot({ path: "release/projects.png", scale: "css" });
  await saveProject(win);
  await click("New local task");
  await win.getByLabel("Task title").fill("Reuse project settings");
  await win
    .getByRole("dialog")
    .getByLabel("Saved project")
    .selectOption({ label: "Orbit desktop · main" });
  await win.getByLabel("Base branch").waitFor();
  await click("Draft plan");
  await win.getByText("v1", { exact: true }).waitFor({ timeout: 15000 });
  assert.equal(
    await win.getByLabel("Local checks", { exact: true }).inputValue(),
    "node --check session.js\nnode session.test.js",
  );
  await win.locator(".pj-plan summary").click();
  await click("Compare with project");
  await click("Apply to this plan");
  await win.getByText("v2", { exact: true }).waitFor();
  await click("Back to session");
  console.log(
    "Project discovery, isolated trial, reuse and plan comparison passed.",
  );
  await click("Issues");
  await win.getByText("What happened").waitFor();
  console.log(
    "Task planning, refinement, approval, real Git worktree, checks and review passed.",
  );
}
