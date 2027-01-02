import assert from "node:assert/strict";

let interrupted = false;
export function ideaResponse(input) {
  const prompt = JSON.stringify(input);
  if (prompt.includes("Discuss a stopped coding task")) {
    return {
      message:
        "The reader is saved. Add a regression fixture to verify its output.",
      plan: {
        body: "Add diagnostics read and a small regression fixture.",
        files: ["diagnostics-read.js", "sample-report.js"],
        checks: ["node --version"],
      },
    };
  }
  if (prompt.includes("Read-only feasibility review of a feature")) {
    const data = JSON.parse(
      input
        .findLast((m) => m.role === "user")
        .content[0].text.split("\n")
        .at(-1),
    );
    if (!data.contents["calc.js"]) return { read: ["calc.js"] };
    return {
      differences: "Add a reader beside the counter.",
      scopes: data.document.steps.map(({ key }) => ({
        key,
        plan: {
          body: "Add diagnostics " + key,
          files: ["diagnostics-" + key + ".js"],
          checks: [],
        },
      })),
    };
  }
  if (
    prompt.includes("Implement only the approved plan") &&
    prompt.includes("Add diagnostics ")
  ) {
    const key = prompt.includes("Add diagnostics read") ? "read" : "diff";
    if (key === "read" && prompt.includes("sample-report.js")) {
      return {
        message: "Added the fixture.",
        edits: [{ path: "sample-report.js", create: "// test fixture\n" }],
      };
    }
    if (key === "read") {
      if (!interrupted) {
        interrupted = true;
        return { message: "File exceeds the 256 KB text limit.", edits: [] };
      }
      assert.match(prompt, /Preserve existing exports/);
    }
    return {
      message: "Implemented diagnostics " + key,
      edits: [
        {
          path: "diagnostics-" + key + ".js",
          create: "// diagnostics " + key + "\n",
        },
      ],
    };
  }
  if (!prompt.includes("You are helping develop an idea.")) return;
  const coordinated = prompt.includes("Compare across both projects");
  if (
    coordinated &&
    !prompt.includes("Develop a concrete approach") &&
    !prompt.includes("Split the plan into")
  )
    return {
      message: "We should coordinate the two projects.",
      next: "plan",
      patch: { title: "Coordinated reports" },
    };
  if (prompt.includes("Split the plan into"))
    return {
      message: "Two tasks, with a parser first.",
      patch: {
        steps: [
          {
            key: "read",
            target: coordinated ? 1 : undefined,
            title: "Read reports",
            goal: "Load JSON reports.",
            criteria: "Read a valid report.",
            covers: [1],
            needs: [],
          },
          {
            key: "diff",
            target: coordinated ? 2 : undefined,
            title: "Compare reports",
            goal: "Ignore ordering.",
            criteria: "Compare the same entries in different orders.",
            covers: [1],
            needs: [{ key: "read", reason: "Use the decoded report." }],
          },
        ],
      },
    };
  if (prompt.includes("Develop a concrete approach"))
    return {
      message: "Read two saved reports.",
      patch: {
        approach: "Parse both reports and compare their sets.",
        success: "Ignore reordered diagnostics.",
      },
    };
  return {
    message: "Who needs to see the differences?",
    patch: {
      title: "Compare diagnostics",
      examples: "Only show new or removed diagnostics.",
      questions: "Who will use the comparison?",
    },
  };
}

export async function testIdeas(win) {
  const click = (name) =>
    win.getByRole("button", { name, exact: true }).click({ timeout: 15000 });
  await click("New");
  await win.getByLabel("Work goal").fill("Draft a release announcement");
  await win.screenshot({ path: "release/new-work.png", scale: "css" });
  await click("Save for later");
  await click("Finish");
  await win.getByText(/Finished. Your discussion/).waitFor();
  await win.keyboard.press("Escape");
  await click("Ideas");
  await win
    .locator(".id-row")
    .filter({ hasText: "Draft a release announcement" })
    .click();
  await click("Reopen work");
  await win.getByRole("button", { name: "Finish", exact: true }).waitFor();
  await win.keyboard.press("Escape");
  await click("Ideas");
  await win
    .getByLabel("New idea", { exact: true })
    .fill("Compare two compiler runs");
  await click("Develop with agent");
  const editor = win.getByRole("dialog", { name: "Idea workspace" });
  await editor
    .getByText("Who needs to see the differences?")
    .waitFor({ timeout: 18000 });
  await win.screenshot({ path: "release/idea-brief.png", scale: "css" });
  await editor.getByLabel("Who it’s for").fill("Compiler developers");
  await click("Draft plan");
  await editor.getByText("Read two saved reports.").waitFor({ timeout: 18000 });
  await click("Break into tasks");
  await editor
    .getByText("Two tasks, with a parser first.")
    .waitFor({ timeout: 18000 });
  await editor.getByText("After 1", { exact: true }).waitFor();
  await win.screenshot({ path: "release/idea-tasks.png", scale: "css" });
  await click("Connect project");
  await editor.getByText(/Close this idea and save a checkout/).waitFor();
  await editor.getByLabel("Close panel").click();
  await click("Ideas");
  await win
    .locator(".id-row")
    .filter({ hasText: "Compare diagnostics" })
    .click();
  await click("Brief");
  assert.equal(
    await editor.getByLabel("Who it’s for").inputValue(),
    "Compiler developers",
  );
  await editor.getByLabel("Close panel").click();
  console.log(
    "Developed an idea without a checkout, edited the brief, split the plan and restored it.",
  );
}

export async function testIdeaBatch(win) {
  const click = (name) =>
    win.getByRole("button", { name, exact: true }).click({ timeout: 18000 });
  await click("Ideas");
  await win
    .locator(".id-row")
    .filter({ hasText: "Compare diagnostics" })
    .click();
  await click("Connect project");
  await win
    .getByLabel("Implementation project")
    .selectOption({ label: "Counter · main" });
  await click("Plan remaining tasks");
  await click("Inspect repository");
  const approve = win.getByRole("button", {
    name: "Approve 2 tasks",
    exact: true,
  });
  await approve.waitFor({ timeout: 30000 });
  await win.screenshot({ path: "release/idea-approval.png", scale: "css" });
  await approve.click();
  await win
    .locator(".ft-summary")
    .getByText("Compare diagnostics", { exact: true })
    .waitFor();
  await win
    .locator(".ft-actions")
    .getByRole("button", { name: "Open review" })
    .click({ timeout: 45000 });
  await click("Task activity");
  await win
    .getByRole("dialog", { name: "Task activity" })
    .getByRole("button", { name: /Read reports.*Retry implementation/ })
    .click();
  await win.getByRole("dialog", { name: "Retry implementation" }).waitFor();
  await win.getByLabel("Retry guidance").fill("Preserve existing exports.");
  await click("Confirm retry");
  await win
    .getByRole("button", { name: "Comment on diagnostics-read.js line 1" })
    .waitFor();
  await click("Task recovery");
  const panel = win.getByRole("dialog", { name: "Task recovery" });
  await click("Try from checkpoint");
  await panel
    .getByRole("button", { name: "Compare", exact: true })
    .last()
    .click();
  await click("Create separate worktree");
  await panel.getByRole("button", { name: "Compare attempt" }).click();
  await panel.getByRole("button", { name: "Use this attempt" }).waitFor();
  await win.screenshot({
    path: "release/recovery-checkpoint.png",
    scale: "css",
  });
  await click("Use this attempt");
  await click("Review progress");
  await panel
    .getByLabel("Continuation guidance")
    .fill("Preserve existing exports.");
  await win.screenshot({ path: "release/recovery-progress.png", scale: "css" });
  await click("Continue with current edits");
  await win
    .getByRole("button", { name: "Comment on diagnostics-read.js line 1" })
    .waitFor({ timeout: 45000 });
  await click("Task recovery");
  await click("Ask agent");
  await panel
    .getByLabel("Recovery question")
    .fill("How can we verify this reader?");
  await click("Preview context");
  await click("Send question");
  await panel
    .getByText("Proposed changes", { exact: true })
    .waitFor({ timeout: 30000 });
  await panel.getByLabel("Close panel").click();
  await click("Task activity");
  await win
    .getByRole("dialog", { name: "Task activity" })
    .getByRole("button", { name: /Read reports.*Review proposed changes/ })
    .click();
  await panel.getByText("Proposed changes", { exact: true }).waitFor();
  await win.screenshot({ path: "release/recovery-plan.png", scale: "css" });
  await panel.getByText("Review and edit full plan", { exact: true }).click();
  await panel
    .getByRole("textbox", { name: "Revised instructions", exact: true })
    .fill("Add diagnostics read and one small verification fixture.");
  await click("Progress");
  await click("Ask agent");
  assert.match(
    await panel
      .getByRole("textbox", { name: "Revised instructions", exact: true })
      .inputValue(),
    /small verification/,
  );
  await click("Approve changes & continue");
  await win
    .getByRole("button", { name: "Comment on sample-report.js line 1" })
    .waitFor({ timeout: 45000 });
  await click("Accept locally");
  await click("Accept revision");
  await win.getByText("Accepted locally", { exact: true }).first().waitFor();
  await click("Source idea");
  await click("Open feature");
  await win
    .locator(".ft-summary")
    .getByText("Compare diagnostics", { exact: true })
    .waitFor();
  await win
    .getByRole("region", { name: "Feature workspace" })
    .getByRole("button", { name: "Close panel" })
    .click();
  await click("Task activity");
  await win
    .getByRole("dialog", { name: "Task activity" })
    .getByRole("button", { name: /Review prerequisites.*Compare reports/ })
    .click();
  await win.locator(".rc-dependency summary").click({ timeout: 18000 });
  await click("Approve inputs & queue task");
  await win
    .getByRole("button", { name: "Comment on diagnostics-diff.js line 1" })
    .waitFor({ timeout: 45000 });
  await click("New session");
  console.log(
    "Approved an idea batch, retried a failure, created a checkpoint worktree, amended a plan and approved dependent work.",
  );
}
