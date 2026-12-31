import assert from "node:assert/strict";

export async function testDelivery(app, win, git) {
  const click = (name) =>
    win.getByRole("button", { name, exact: true }).click({ timeout: 8000 });
  const dialog = win.getByRole("dialog");
  await win.keyboard.press("Control+Shift+h");
  await win
    .locator(".w-item")
    .filter({ hasText: "Session history disappears after a restart" })
    .filter({ hasText: "Review commit" })
    .click();
  await dialog.getByLabel("Commit subject").waitFor();
  await click("Cancel");
  await dialog.waitFor({ state: "hidden" });
  await click("Review commit");
  await dialog
    .getByLabel("Commit subject")
    .fill("Restore saved sessions after restart");
  await dialog
    .getByLabel("Commit body")
    .fill("Cover the first launch and empty values.");
  await win.screenshot({ path: "release/delivery-commit.png", scale: "css" });
  const branch = git(
    "for-each-ref",
    "--format=%(refname:short)",
    "refs/heads/cheesesauce",
  )
    .toString()
    .trim();
  const base = git("rev-parse", "HEAD").toString().trim();
  await app.evaluate(
    (_, { base, branch }) => {
      const cp = process.getBuiltinModule("node:child_process");
      const prev = cp.execFile;
      globalThis.restoreGitHub = () => {
        cp.execFile = prev;
      };
      globalThis.prWrites = [];
      globalThis.offlinePreview = true;
      globalThis.remotePublished = false;
      cp.execFile = (bin, args, opts, callback) => {
        const sha = globalThis.publishedSha ?? base;
        const pull = {
          number: 91,
          draft: true,
          state: "open",
          head: { ref: branch, sha, repo: { full_name: "northstar/orbit" } },
          base: { ref: "main" },
        };
        if (!/(^|[\\/])gh(\.exe)?$/.test(bin))
          return prev(bin, args, opts, callback);
        const target = args[5]
          .split("?")[0]
          .replace("repos/northstar/orbit/", "");
        const fixtures = {
          "repos/northstar/orbit": {
            id: 451,
            visibility: "public",
            has_issues: true,
            private: false,
            full_name: "northstar/orbit",
          },
          "branches/main": { commit: { sha: base } },
          ["git/matching-refs/heads/" + branch]: globalThis.remotePublished
            ? [{ ref: "refs/heads/" + branch, object: { sha } }]
            : [],
          "pulls/91": {
            ...pull,
            base: { ref: "main", repo: { id: 451 } },
            state: "closed",
            merged: true,
            merged_at: "2026-08-10T09:00:00Z",
            merge_commit_sha: sha,
            merged_by: { login: "sam" },
          },
          releases: [
            {
              tag_name: "v2.1.0",
              published_at: "2026-08-11T08:00:00Z",
              draft: false,
              prerelease: false,
            },
          ],
          "git/ref/tags/v2.1.0": { object: { type: "commit", sha } },
          pulls: globalThis.prWrites.length ? [pull] : [],
          ["commits/" + sha + "/check-runs"]: {
            check_runs: [
              {
                id: 22,
                name: "Regression tests",
                conclusion: "failure",
                output: {
                  annotations_count: 1,
                  summary: "Expected null for a whitespace-only session.",
                },
              },
              { id: 23, name: "Type check", conclusion: "success" },
            ],
          },
          ["commits/" + sha + "/status"]: { statuses: [] },
          "check-runs/22/annotations": null,
          "pulls/91/reviews": [
            {
              id: 78,
              user: { login: "harper" },
              state: "CHANGES_REQUESTED",
              body: "Please cover whitespace too.",
            },
          ],
          "pulls/91/comments": [
            {
              id: 79,
              user: { login: "sam" },
              path: "session.js",
              line: 2,
              body: "Treat an all-space value as empty.",
            },
          ],
          "issues/91/comments": [
            {
              id: 80,
              user: { login: "lee" },
              body: "A separate discussion about configuration.",
            },
          ],
        };
        if (!Object.hasOwn(fixtures, target))
          return prev(bin, args, opts, callback);
        return {
          stdin: {
            on() {},
            end(input) {
              if (globalThis.offlinePreview && target === "branches/main")
                return callback(new Error("offline"), "", "offline");
              if (input) globalThis.prWrites.push(JSON.parse(input));
              callback(
                null,
                JSON.stringify(input ? pull : fixtures[target]),
                "",
              );
            },
          },
        };
      };
    },
    { base, branch },
  );
  await click("Approve commit");
  await dialog.getByText(/Committed locally/).waitFor();
  const sha = git("rev-parse", branch).toString().trim();
  assert.notEqual(sha, base);
  await dialog
    .getByRole("button", { name: "Refresh preview", disabled: false })
    .waitFor();
  await app.evaluate((_, head) => {
    globalThis.publishedSha = head;
    globalThis.offlinePreview = false;
  }, sha);
  await click("Refresh preview");
  await dialog.getByRole("button", { name: "Approve push" }).waitFor();
  assert.equal(git("rev-parse", branch).toString().trim(), sha);
  await win.screenshot({ path: "release/delivery-push.png", scale: "css" });
  assert.equal(await app.evaluate(() => globalThis.prWrites.length), 0);
  await click("Stop here");
  // Simulate an already published head. Never send the desktop fixture to a network remote.
  await app.evaluate(() => {
    globalThis.remotePublished = true;
  });
  await click("Review push");
  assert.equal(await dialog.getByLabel("PR description").inputValue(), "");
  await dialog
    .getByLabel("PR description")
    .fill("Restore session history and cover the empty state.");
  await win.screenshot({ path: "release/delivery-pr.png", scale: "css" });
  await click("Open draft PR");
  await dialog.waitFor({ state: "hidden" });
  await click("CI & feedback");
  await dialog
    .getByText(/Check annotations could not be fully loaded/)
    .waitFor();
  await dialog.getByText(/Regression tests/).click();
  await dialog.getByText(/@sam · session.js/).click();
  await win.screenshot({ path: "release/delivery-feedback.png", scale: "css" });
  await click("Review selected (2)");
  await click("Revise & rerun checks");
  await win
    .getByText(/View agent replies to PR feedback/)
    .waitFor({ timeout: 20000 });
  await win
    .getByText(/\+  return saved\?\.trim/)
    .first()
    .waitFor();
  assert.equal(git("rev-parse", branch).toString().trim(), sha);
  const writes = await app.evaluate(() => globalThis.prWrites);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].draft, true);
  assert.equal(writes[0].head, branch);
  await click("Track PR");
  await dialog.getByText(/Contains the merge/).waitFor();
  await win.screenshot({ path: "release/lifecycle.png", scale: "css" });
  await click("Report regression");
  await dialog.getByText(/Could not verify the merge/).waitFor();
  assert.match(
    await dialog.getByLabel("Task description").inputValue(),
    /v2\.1\.0/,
  );
  await dialog.getByLabel("Task title").fill("Regression after the release");
  await dialog.getByLabel("Base branch").selectOption({ label: branch });
  await win.screenshot({ path: "release/regression.png", scale: "css" });
  await click("Draft plan");
  await win.getByText("v1", { exact: true }).waitFor({ timeout: 15000 });
  await click("Related tasks · 1");
  await dialog.getByText(/Original task ·/).click();
  await click("Released v2.1.0 · 1");
  await dialog.getByText(/Follow-up · Regression after the release/).waitFor();
  await dialog.getByText("Done").click();
  await app.evaluate(() => globalThis.restoreGitHub());
  await click("Draft issue update");
  assert.match(
    await dialog.getByLabel("Comment text").inputValue(),
    /pull\/91/,
  );
  await dialog.getByLabel("Close panel").click();
  await dialog.waitFor({ state: "hidden" });
  console.log(
    "Reviewed commit, push preview, recovered remote head, simulated draft PR and selected CI/PR revision passed.",
  );
}
