import { test } from "node:test";
import assert from "node:assert/strict";
import { ClaudeProvider, cli, cliEnvironment } from "../src/claude/provider";
import type { Turn } from "../src/provider";
import { Sessions } from "../src/session";

const model = "claude-sonnet-fixture";
const status = {
  loggedIn: true,
  authMethod: "claude.ai",
  apiProvider: "firstParty",
  email: "test@example.invalid",
  orgId: "org",
  subscriptionType: "max",
};
const help =
  "--tools --disallowedTools --safe-mode --strict-mcp-config --no-session-persistence --disable-slash-commands";
const init = {
  type: "system",
  subtype: "init",
  tools: [],
  mcp_servers: [],
  apiKeySource: "none",
  model,
};
const result = {
  type: "result",
  subtype: "success",
  is_error: false,
  result: '{"message":"ready"}',
};
const output = (event: unknown = init) =>
  [event, result].map((x) => JSON.stringify(x)).join("\n");
const turn = (text: string, signal = new AbortController().signal): Turn => ({
  purpose: "task",
  model,
  text,
  files: [],
  signal,
  onText: () => assert.fail("Unexpected output"),
  onContinuation: () => assert.fail("Unexpected continuation"),
});
test("installed CLI contract uses synthetic verification, isolated cwd, stdin and no tool or session access", async () => {
  const fixture = `
    const args=process.argv.slice(1);
    if(args[0]==="auth") console.log(JSON.stringify(${JSON.stringify(status)}));
    else if(args[0]==="--help") console.log(${JSON.stringify(help)});
    else {
      const input=require("node:fs").readFileSync(0,"utf8");
      if(!process.cwd().includes("cheesesauce-claude-") || args.includes(input) || !args.includes("--tools") || args[args.indexOf("--tools")+1]!=="" ||
        args[args.indexOf("--disallowedTools")+1]!=="mcp__*" || !["--safe-mode","--no-session-persistence","--strict-mcp-config","--disable-slash-commands"].every(flag=>args.includes(flag))) process.exit(2);
      console.log(JSON.stringify(${JSON.stringify(init)}));
      console.log(JSON.stringify({...${JSON.stringify(result)},result:input.includes("ready")?'{"message":"ready"}':input}));
    }
  `;
  const provider = new ClaudeProvider(async () =>
    cli(process.execPath, ["-e", fixture, "--"]),
  );
  const service = new Sessions(
    [],
    { save: () => assert.fail(), list: () => [] },
    () => {},
    [provider],
  );
  await service.act({ type: "login", provider: "claude" });
  assert.equal(service.snapshot().providers.length, 0);
  assert.equal(service.snapshot().taskProviders![0].models[0].id, model);
  await assert.rejects(
    service.act({
      type: "send",
      provider: "claude",
      model,
      text: "hello",
      files: [],
    }),
    /Unknown provider/,
  );
  let response = "";
  await provider.run({
    ...turn("file text 例"),
    onText: (s) => (response = s),
  });
  assert.equal(response, "file text 例");
  await service.act({ type: "logout", provider: "claude" });
  assert.equal(provider.info().active, undefined);
  await assert.rejects(provider.run(turn("no fallback")), /verified/);
  const env = cliEnvironment({
    ANTHROPIC_API_KEY: "dummy",
    ANTHROPIC_BASE_URL: "dummy",
    CLAUDE_CODE_OAUTH_TOKEN: "dummy",
    OPENAI_API_KEY: "dummy",
    NODE_OPTIONS: "dummy",
    PATH: "bin",
  });
  assert.deepEqual(env, { PATH: "bin", CLAUDE_CODE_SAFE_MODE: "1" });
});
test("signed-out, API, unknown billing, unsupported CLI and unexpected tools cannot connect", async () => {
  for (const change of [
    { loggedIn: false },
    { loginExpiresAt: "2020-01-01T00:00:00Z" },
    { apiKeySource: "environment" },
    { authMethod: "api_key" },
    { subscriptionType: null },
    { apiProvider: "other" },
    { orgId: "" },
  ]) {
    const p = new ClaudeProvider(async () => async (args) => {
      assert.equal(args[0], "auth");
      return JSON.stringify({ ...status, ...change });
    });
    await assert.rejects(
      p.connect(new AbortController().signal),
      /signed out|subscription/,
    );
    assert.equal(p.info().active, undefined);
  }
  for (const response of [
    "not json",
    output({ ...init, tools: ["Read"] }),
    output({ ...init, mcp_servers: [{}] }),
    output({ ...init, apiKeySource: "environment" }),
    output({ ...init, model: "unknown" }),
    output().replace("success", "error"),
  ]) {
    const p = new ClaudeProvider(
      async () => async (args) =>
        args[0] === "auth"
          ? JSON.stringify(status)
          : args[0] === "--help"
            ? help
            : response,
    );
    await assert.rejects(p.connect(new AbortController().signal));
    assert.equal(p.info().active, undefined);
  }
  const old = new ClaudeProvider(
    async () => async (args) =>
      args[0] === "auth" ? JSON.stringify(status) : "",
  );
  await assert.rejects(old.connect(new AbortController().signal), /Update/);
});
test("connection binds the CLI account and rejects late or cancelled responses", async () => {
  const controller = new AbortController();
  let orgId = "org";
  const inputs: string[] = [];
  const p = new ClaudeProvider(async () => async (args, signal, input) => {
    if (args[0] === "auth") return JSON.stringify({ ...status, orgId });
    if (args[0] === "--help") return help;
    inputs.push(input!);
    if (input === "cancel") controller.abort();
    return output();
  });
  await p.connect(controller.signal);
  await assert.rejects(p.run(turn("cancel", controller.signal)), /abort/i);
  assert.ok(p.info().active);
  orgId = "other";
  await assert.rejects(p.run(turn("private source")), /account changed/);
  assert.equal(inputs.length, 2);
  assert.equal(p.info().active, undefined);
});
test("cancelling an active CLI turn stops the child process", async () => {
  const ctl = new AbortController();
  const pending = cli(process.execPath, ["-e", "setTimeout(()=>{}, 60000)"])(
    [],
    ctl.signal,
    "test",
  );
  setTimeout(() => ctl.abort(), 100);
  await assert.rejects(pending, /abort/i);
});

test("changing the CLI account during inference discards the result and requires a new connection", async () => {
  let changed = false;
  const agent = new ClaudeProvider(async () => async (args, _, input) => {
    if (args[0] === "auth")
      return JSON.stringify({
        ...status,
        email: changed ? "switched@example.invalid" : status.email,
      });
    if (args[0] === "--help") return help;
    if (input === "work") changed = true;
    return output();
  });
  await agent.connect(new AbortController().signal);
  await assert.rejects(agent.run(turn("work")), /account changed/);
  assert.equal(agent.info().active, undefined);
});
