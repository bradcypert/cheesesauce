import { designFlow } from "./design-flow.mjs";
import { mockGitHub } from "./issue-flow.mjs";
import { testInference } from "./fixture.mjs";
import { _electron } from "playwright-core";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
const name = "Cheesesauce";
const exe = path.resolve(
  process.env.PACKAGE_OUTPUT || "release",
  name + "-" + process.platform + "-" + process.arch,
  process.platform === "darwin"
    ? "Cheesesauce.app/Contents/MacOS/Cheesesauce"
    : process.platform === "win32"
      ? "Cheesesauce.exe"
      : name,
);
const profile = await mkdtemp(path.join(tmpdir(), "desktop smoke ü "));
const fixture = path.join(profile, "question.ts");
await writeFile(fixture, "const answer = 42;");
// Startup can verify a saved project before the simulated transport is installed.
const env = { ...process.env, GH_CONFIG_DIR: path.join(profile, "gh") };
delete env.GH_TOKEN;
delete env.GITHUB_TOKEN;
const launch = () =>
  _electron.launch({
    env,
    executablePath: exe,
    args: [
      "--user-data-dir=" + profile,
      ...(process.platform === "linux"
        ? ["--password-store=basic", "--disable-gpu"]
        : []),
    ],
    timeout: 20000,
  });
// The UI can enter the signing-in state before the loopback listener is
// ready. Await this attempt's browser request, including after a restart.
async function startSignIn(app, button) {
  await app.evaluate(({ shell }) => {
    const request = Promise.withResolvers();
    globalThis.browserRequest = request.promise;
    shell.openExternal = async (url) => request.resolve(url);
  });
  await button.click();
  const url = await app
    .evaluate(async () => {
      let timer;
      try {
        return await Promise.race([
          globalThis.browserRequest,
          new Promise((_, reject) => {
            timer = setTimeout(
              () => reject(Error("No sign-in browser request")),
              15000,
            );
          }),
        ]);
      } finally {
        clearTimeout(timer);
        delete globalThis.browserRequest;
      }
    })
    .catch(async (error) => {
      const alerts = await button.page().getByRole("alert").allTextContents();
      if (alerts.some((message) => message.includes("Stop running tasks")))
        throw Error("Sign-in was blocked by an active task during startup.");
      throw error;
    });
  return new URL(url);
}

let app = await launch();
try {
  const win = await app.firstWindow({ timeout: 15000 });
  const errors = [];
  win.on("pageerror", (e) => errors.push(e.message));
  win.setDefaultTimeout(7000);
  await win.getByText("What are we working on?").waitFor({ timeout: 10000 });
  await win.screenshot({ path: "release/start.png", scale: "css" });
  await designFlow(win, app);
  await win.getByText("Explain code").click();
  assert.match(
    await win.getByRole("textbox", { name: "Message" }).inputValue(),
    /Explain/,
  );
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [file],
    });
  }, fixture);
  await win.getByLabel("Attach files").click();
  await win.getByText("question.ts").click();
  const url = await startSignIn(app, win.getByText("Continue with ChatGPT"));
  await win.getByText("Cancel sign-in").waitFor();
  assert.equal(url.origin, "https://auth.openai.com");
  const back = new URL(url.searchParams.get("redirect_uri"));
  assert.equal(back.hostname, "127.0.0.1");
  back.searchParams.set("state", "bogus");
  assert.equal((await fetch(back)).status, 400);
  back.searchParams.set("state", url.searchParams.get("state"));
  back.searchParams.set("error", "access_denied");
  assert.equal((await fetch(back)).status, 400);
  await win.getByRole("alert").waitFor();
  await win.getByLabel("Dismiss").click();
  await win.getByLabel("Connection settings").click();
  await win.getByRole("dialog").waitFor();
  await win.getByLabel("Close", { exact: true }).click();
  const retry = await startSignIn(app, win.getByText("Continue with ChatGPT"));
  await win.getByText("Cancel sign-in").waitFor();
  assert.notEqual(
    retry.searchParams.get("state"),
    url.searchParams.get("state"),
  );
  try {
    await testInference(app, win, retry);
  } catch (err) {
    await win
      .screenshot({ path: "release/smoke-failure.png", scale: "css" })
      .catch(() => {});
    console.log("Renderer errors", errors);
    throw err;
  }
  assert.deepEqual(errors, []);
  await app.close();
  app = await launch();
  const next = await app.firstWindow();
  await mockGitHub(app);
  await next.reload();
  await next.getByText("Continue with ChatGPT").waitFor();
  await next
    .getByText("Drafts", { exact: false })
    .first()
    .click({ timeout: 5000 });
  await next.getByText("Save for tomorrow").first().waitFor({ timeout: 4000 });
  await app.evaluate(() => {
    globalThis.trackerUser = 54;
  });
  await next.evaluate(() => window.dispatchEvent(new Event("focus")));
  await next
    .getByText("Save for tomorrow")
    .first()
    .waitFor({ state: "hidden", timeout: 4000 });
  await next.getByText(/Project access could not be verified/).waitFor();
  assert.deepEqual(await app.evaluate(() => globalThis.writes), []);
  await next.getByLabel("Return to session").click();
  await next.getByLabel("Connection settings").click();
  const returning = await startSignIn(
    app,
    next.getByText("Sign in", { exact: true }),
  );
  await next.getByRole("dialog").getByText("Cancel sign-in").waitFor();
  assert.equal(returning.searchParams.get("client_id"), "test-client");
  assert.equal(
    returning.searchParams.get("ext_agent_host_id"),
    url.searchParams.get("ext_agent_host_id"),
  );
  await next.getByRole("dialog").getByText("Cancel sign-in").click();
  console.log("Returning account and host ID survived application restart.");
  console.log(
    "Packaged app launched. Composer, file picker, settings and OAuth rejection checks passed.",
  );
} finally {
  await app.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 5 });
}
