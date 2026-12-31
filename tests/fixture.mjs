import { testIdeas, testIdeaBatch, ideaResponse } from "./idea-flow.mjs";
import { queueFixture } from "./queue-flow.mjs";
import { testPhone } from "./phone-flow.mjs";
// All mocks run in a temporary test profile, never in the shipped bundle.
import { taskResponse } from "./task-flow.mjs";
import { testExplore } from "./explore-flow.mjs";
import { testIssues } from "./issue-flow.mjs";
import { createServer } from "node:http";
import { SignJWT, generateKeyPair, exportJWK } from "jose";
import assert from "node:assert/strict";

export async function testInference(app, win, authorization) {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = await exportJWK(publicKey);
  const nonce = authorization.searchParams.get("nonce");
  const jwt = await new SignJWT({ nonce, email: "test@example.invalid" })
    .setProtectedHeader({ alg: "RS256" })
    .setSubject("test-user")
    .setIssuer("https://auth.openai.com")
    .setAudience("test-client")
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(privateKey);
  const queue = queueFixture();
  const requests = [];
  let regular = 0;
  const api = createServer(async (req, res) => {
    if (!req.url.endsWith("/responses")) return res.writeHead(404).end();
    let data = "";
    req.setEncoding("utf8");
    for await (const chunk of req) data += chunk;
    requests.push(JSON.parse(data));
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const event = (type, fields) =>
      res.write(
        "event: " +
          type +
          "\ndata: " +
          JSON.stringify({ type, ...fields }) +
          "\n\n",
      );
    event("response.created", {
      response: { id: "resp_test", status: "in_progress" },
    });
    const input = requests.at(-1).input;
    const task = JSON.stringify(input).includes(
      "This tracker allows at most one assignee",
    )
      ? {
          summary: "Drafted an empty state check.",
          actions: [
            { kind: "create", fields: { title: "Test an empty session" } },
          ],
        }
      : ((await queue.reply(input)) ??
        ideaResponse(input) ??
        taskResponse(input));
    if (!task) regular++;
    if (!task && regular === 2) return;
    const answer = task
      ? JSON.stringify(task)
      : regular === 3
        ? JSON.stringify({
            summary: "Both titles now describe the affected action.",
            actions: [
              {
                kind: "update",
                key: "87",
                fields: { title: "Restore session history on restart" },
                reason: "Clarifies when sessions disappear.",
              },
              {
                kind: "update",
                key: "86",
                fields: { title: "Preserve editor focus after saving" },
                reason: "Shorter phrasing.",
              },
            ],
          })
        : regular === 4
          ? JSON.stringify({
              summary: "Ready for review.",
              actions: [
                {
                  kind: "create",
                  fields: {
                    title: "Persist workspace preferences",
                    body: "Remember the last workspace when reopening the app.",
                    labels: ["enhancement"],
                  },
                  reason: "Includes the expected behavior.",
                },
              ],
            })
          : "The answer is **42**.";
    if (task?.message === "First guided attempt.")
      await new Promise((resolve) => setTimeout(resolve, 2000));
    const item = {
      type: "message",
      id: "msg_test",
      role: "assistant",
      content: [{ type: "output_text", text: answer }],
    };
    event("response.output_item.added", { item: { ...item, content: [] } });
    event("response.output_item.done", { item });
    event("response.completed", {
      response: { id: "resp_test", status: "completed", output: [item] },
    });
    res.end();
  });
  await new Promise((resolve) => api.listen(0, "127.0.0.1", resolve));
  try {
    await app.evaluate(
      (_, { jwt, jwk, port }) => {
        globalThis.fetch = async (target) => {
          const url = String(target);
          if (url.endsWith("/.well-known/jwks.json"))
            return Response.json({ keys: [jwk] });
          if (url.endsWith("/openid-configuration"))
            return Response.json({
              revocation_endpoint: "https://auth.openai.com/revoke",
            });
          if (url.endsWith("/revoke"))
            return new Response(null, { status: 200 });
          if (url.endsWith("/token"))
            return Response.json({
              id_token: jwt,
              access_token: "temporary-access",
              refresh_token: "temporary-refresh",
              expires_in: 3600,
              scope: "openid chatgpt.tokens.use.direct",
            });
          if (url.endsWith("/models"))
            return Response.json({
              models: [
                {
                  visibility: "list",
                  slug: "gpt-6.2-sol",
                  display_name: "Example model",
                },
              ],
            });
          throw Error("Unexpected address");
        };
        const child = process.getBuiltinModule("node:child_process");
        const spawn = child.spawn;
        child.spawn = (bin, args, opts) =>
          spawn(
            bin,
            args.map((a) =>
              a.replace(
                "https://api.openai.com/v1",
                "http://127.0.0.1:" + port + "/v1",
              ),
            ),
            opts,
          );
      },
      { jwt, jwk, port: api.address().port },
    );
    const callback = new URL(authorization.searchParams.get("redirect_uri"));
    callback.searchParams.set("state", authorization.searchParams.get("state"));
    callback.searchParams.set("code", "test-code");
    callback.searchParams.set("client_id", "test-client");
    assert.equal((await fetch(callback)).status, 200);
    await win.getByText("Got it").click({ timeout: 8000 });
    await win.locator("dialog.scrim").waitFor({ state: "hidden" });
    await connectClaude(app, win);
    await win.getByLabel("Attach files").click();
    await win.getByRole("button", { name: "Preview agent context" }).click();
    const preview = win.getByRole("dialog", { name: "Agent context" });
    await preview.getByText("question.ts", { exact: true }).click();
    await preview.getByText(/const answer = 42/).waitFor();
    assert.equal(requests.length, 0);
    await win.keyboard.press("Escape");
    assert.equal(
      await win
        .getByRole("button", { name: "Preview agent context" })
        .evaluate((el) => el === document.activeElement),
      true,
    );
    await win.getByLabel("Send message").click();
    await win
      .getByText("The answer is", { exact: false })
      .waitFor({ timeout: 15000 });
    await win.getByLabel("Send message").waitFor();
    assert.match(JSON.stringify(requests[0].input), /const answer = 42/);
    await win.screenshot({ path: "release/reply.png", scale: "css" });
    await win
      .getByRole("textbox", { name: "Message" })
      .fill("What was the answer?");
    await win.getByLabel("Send message").click();
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        clearInterval(interval);
        reject(Error("No second request"));
      }, 10000);
      const interval = setInterval(() => {
        if (requests.length === 2) {
          clearTimeout(timeout);
          clearInterval(interval);
          resolve();
        }
      }, 25);
    });
    assert.match(JSON.stringify(requests[1].input), /The answer is/);
    await testPhone(app, win);
    await win.getByText("Response stopped.").waitFor({ timeout: 6000 });
    await win.getByRole("button", { name: "New session", exact: true }).click();
    await win
      .getByRole("button", { name: "Conversations", exact: true })
      .click();
    await win
      .locator(".w-item")
      .getByText(/Explain how this code works/)
      .first()
      .click();
    await win.getByText("Response stopped.").waitFor();
    await testIdeas(win);
    await testIssues(app, win);
    await testExplore(app, win, requests);
    await queue.exercise(win);
    await testIdeaBatch(win);
    assert.equal(
      await app.evaluate(
        () =>
          globalThis.claudePrompts.filter((text) =>
            text.includes("Filter archived tasks"),
          ).length,
      ),
      2,
    );
    await win.getByLabel("Connection settings").click();
    await win.getByText("Sign out", { exact: true }).click();
    await win.getByText("Signed out").waitFor();
    console.log(
      "Test identity, bundled Codex, file context, history, resume and interrupt passed.",
    );
  } finally {
    api.closeAllConnections();
    api.close();
  }
}

async function connectClaude(app, win) {
  // Simulate the installed CLI in the packaged process. Never launch a real
  // Claude executable or use a developer's sign-in during smoke tests.
  await app.evaluate(() => {
    const fs = process.getBuiltinModule("node:fs/promises");
    const cp = process.getBuiltinModule("node:child_process");
    const original = cp.execFile,
      real = fs.realpath;
    fs.realpath = async (file, ...rest) =>
      /[\\/]claude(\.exe)?$/.test(file)
        ? "fixture-claude"
        : real(file, ...rest);
    globalThis.claudePrompts = [];
    cp.execFile = (bin, args, opts, cb) => {
      if (
        !opts?.env?.CLAUDE_CODE_SAFE_MODE ||
        (!args.includes("--print") &&
          args[0] !== "auth" &&
          args[0] !== "--help")
      )
        return original(bin, args, opts, cb);
      if (bin !== "fixture-claude")
        throw Error("Unexpected CLI path in smoke test.");
      return {
        stdin: {
          on() {
            return this;
          },
          end(input) {
            if (args[0] === "auth")
              return cb(
                null,
                JSON.stringify({
                  loggedIn: true,
                  authMethod: "claude.ai",
                  apiProvider: "firstParty",
                  subscriptionType: "pro",
                  email: "test@example.invalid",
                  orgId: "test-org",
                }),
              );
            if (args[0] === "--help")
              return cb(
                null,
                "--tools --disallowedTools --strict-mcp-config --no-session-persistence --disable-slash-commands --safe-mode",
              );
            globalThis.claudePrompts.push(input);
            const answer = input.includes("Filter archived tasks")
              ? input.includes("Plan the requested work")
                ? {
                    plan: {
                      body: "Filter archived tasks",
                      files: ["filter.js"],
                      checks: [],
                    },
                    message: "Proposed a focused local change.",
                  }
                : {
                    message: "Added filter.js",
                    edits: [
                      {
                        path: "filter.js",
                        create: "export const ready = true;\n",
                      },
                    ],
                  }
              : input.includes("Independently review")
                ? {
                    summary: "One input case needs coverage.",
                    findings: [
                      {
                        file: 1,
                        row: 1,
                        text: "Cover invalid session identifiers.",
                      },
                    ],
                  }
                : { message: "ready" };
            cb(
              null,
              [
                {
                  type: "system",
                  subtype: "init",
                  model: "claude-sonnet-fixture",
                  tools: [],
                  mcp_servers: [],
                  apiKeySource: "none",
                },
                {
                  type: "result",
                  subtype: "success",
                  is_error: false,
                  result: JSON.stringify(answer),
                },
              ]
                .map((x) => JSON.stringify(x))
                .join("\n"),
            );
          },
        },
      };
    };
  });

  await win.getByLabel("Connection settings").click();
  await win.getByRole("button", { name: "Test CLI connection" }).click();
  await win.getByText("Verified for tasks and reviews").waitFor();
  await win
    .locator("dialog.scrim")
    .getByLabel("Close", { exact: true })
    .click();
}
