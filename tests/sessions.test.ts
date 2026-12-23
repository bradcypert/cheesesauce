import { test } from "node:test";
import assert from "node:assert/strict";
import type { AgentProvider, Turn } from "../src/provider";
import { Sessions, type RecordData } from "../src/session";
import { credentials } from "../src/codex/auth";

class Fake implements AgentProvider {
  id = "alternative";
  active = "team";
  info() {
    return {
      name: this.id,
      id: this.id,
      active: this.active,
      accounts: [],
      persistent: true,
      models: [{ id: "other-model", label: "Other" }],
      loginLabel: "Connect",
      planLabel: "Local",
      loginHint: "Local",
      welcomeTitle: "Hello",
      welcomeDetail: "Local account",
      welcome: false,
      capabilities: { readOnly: true, interrupt: true, resume: true },
    };
  }
  async connect() {}
  async disconnect() {}
  async loadModels() {}
  async manageUsage() {}
  dismissWelcome() {}
  async run(t: Turn) {
    t.onText(t.continuation ?? "first response");
    t.onContinuation("private-provider-id");
    if (t.text === "pause")
      await new Promise((_, reject) =>
        t.signal.addEventListener("abort", () => reject(Error("interrupted"))),
      );
  }
}
const start = {
  type: "send" as const,
  provider: "alternative",
  model: "other-model",
  text: "hello",
  files: [],
};
test("a second provider supports restart, isolation, and cancellation through the same service", async () => {
  const records = new Map<string, RecordData>();
  const db = {
    save: (s: RecordData) => records.set(s.id, structuredClone(s)),
    list: () => [...records.values()],
  };
  const provider = new Fake();
  const open = () => new Sessions([provider], db, () => {});
  const s = open();
  await s.act(start);
  assert.doesNotMatch(JSON.stringify(s.snapshot()), /private-provider-id/);
  const session = s.snapshot().sessions[0].id;
  const resumed = open();
  await resumed.act({ ...start, session });
  assert.equal(
    resumed.snapshot().sessions[0].messages.at(-1)?.text,
    "private-provider-id",
  );
  provider.active = "different";
  assert.equal(resumed.snapshot().sessions.length, 0);
  await assert.rejects(resumed.act({ ...start, session }), /unavailable/);
  provider.active = "team";
  await resumed.act({ ...start, session, text: "pause" });
  assert.equal(resumed.snapshot().running, session);
  await assert.rejects(resumed.act(start), /Finish/);
  await resumed.act({ type: "stop" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(resumed.snapshot().running, undefined);
  assert.match(resumed.snapshot().sessions[0].messages.at(-1)!.text, /stopped/);
});
test("requires a plan grant, preserves a refresh grant and accepts rotation", () => {
  const g = {
    access_token: "dummy",
    refresh_token: "old",
    expires_in: 3600,
    id_token: "x",
  };
  assert.throws(() => credentials(g), /access/);
  const c = credentials({ ...g, scope: "openid chatgpt.tokens.use.direct" });
  assert.equal(
    credentials({ ...g, refresh_token: "rotated" }, c).refresh,
    "rotated",
  );
  assert.throws(() => credentials({ ...g, scope: "openid" }, c), /access/);
});
