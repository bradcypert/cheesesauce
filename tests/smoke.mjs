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
const launch = () =>
  _electron.launch({
    executablePath: exe,
    args: [
      "--user-data-dir=" + profile,
      ...(process.platform === "linux"
        ? ["--password-store=basic", "--disable-gpu"]
        : []),
    ],
    timeout: 20000,
  });
let app = await launch();
try {
  const win = await app.firstWindow({ timeout: 15000 });
  const errors = [];
  win.on("pageerror", (e) => errors.push(e.message));
  win.setDefaultTimeout(7000);
  await win.getByText("What are we working on?").waitFor({ timeout: 10000 });
  await win.screenshot({ path: "release/start.png", scale: "css" });
  await win.getByText("Explain code").click();
  assert.match(
    await win.getByRole("textbox", { name: "Message" }).inputValue(),
    /Explain/,
  );
  await app.evaluate(({ dialog, shell }, file) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [file],
    });
    shell.openExternal = async (url) => {
      globalThis.launchURL = url;
    };
  }, fixture);
  await win.getByLabel("Attach files").click();
  await win.getByText("question.ts").click();
  await win.getByText("Continue with ChatGPT").click();
  await win.getByText("Cancel sign-in").waitFor();
  const url = new URL(await app.evaluate(() => globalThis.launchURL));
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
  await win.getByText("Continue with ChatGPT").click();
  await win.getByText("Cancel sign-in").waitFor();
  await testInference(
    app,
    win,
    new URL(await app.evaluate(() => globalThis.launchURL)),
  );
  assert.deepEqual(errors, []);
  await app.close();
  app = await launch();
  const next = await app.firstWindow();
  await mockGitHub(app);
  await next.getByText("Continue with ChatGPT").waitFor();
  await next
    .getByText("Drafts", { exact: false })
    .first()
    .click({ timeout: 5000 });
  await next.getByText("Save for tomorrow").first().waitFor({ timeout: 4000 });
  await next.getByLabel("Return to session").click();
  await app.evaluate(({ shell }) => {
    shell.openExternal = async (url) => {
      globalThis.launchURL = url;
    };
  });
  await next.getByLabel("Connection settings").click();
  await next.getByText("Sign in", { exact: true }).click();
  await next.getByRole("dialog").getByText("Cancel sign-in").waitFor();
  const returning = new URL(await app.evaluate(() => globalThis.launchURL));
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
