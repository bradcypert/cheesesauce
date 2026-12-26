import { test } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:https";
import type { TLSSocket } from "node:tls";
import { PhoneServer } from "../src/phone/server";
import { PlanOffers } from "../src/phone/offers";
import { runId, interrupt } from "../src/phone/runs";
import type { Task } from "../src/tasks/types";
function fixture() {
  let time = Date.now(),
    run = new AbortController();
  const task = {
    id: "local",
    title: "example",
    issue: { title: "Example", body: "Sensitive text" },
    scope: { project: { name: "demo" } },
    base: { name: "main", sha: "e".repeat(40) },
    model: "test",
    version: 1,
    phase: "draft",
    plan: { body: "One pass", files: ["one.ts"], checks: ["node test.js"] },
  } as unknown as Task;
  const approvals: unknown[] = [];
  const now = () => time;
  const offers = new PlanOffers(
    {
      list: () => [task],
      handle: async (a) => {
        approvals.push(a);
        return { tasks: [] };
      },
    },
    now,
  );
  const phone = new PhoneServer(
    () => [
      {
        title: task.issue.title,
        status: "Testing",
        active: true,
        run: runId(run),
      },
    ],
    (id) => interrupt(run, id),
    { js: "", css: "" },
    offers,
    now,
  );
  return {
    phone,
    offers,
    task,
    approvals,
    advance: (ms: number) => (time += ms),
    replace: () => (run = new AbortController()),
  };
}
test("plan approvals are scoped to one saved version, base and file/check set, can be withdrawn and expire", async () => {
  const { offers, task, approvals, advance } = fixture();
  for (const change of [
    () => task.version++,
    () => (task.base.sha = "b".repeat(40)),
    () => task.plan.checks.push("other"),
    () => task.plan.files.push("two"),
    () => advance(301000),
    () => offers.clear(),
    () => (task.phase = "planning" as const),
  ]) {
    offers.send(task.id, task.version);
    const { key } = offers.current()!;
    change();
    assert.equal(await offers.decide(key, true), false);
  }
  assert.equal(approvals.length, 0);
});
test("private HTTPS pairing needs desktop consent, exact origin, one-use invitations and scoped actions", async (t) => {
  const { phone, approvals, task, replace, advance } = fixture();
  t.after(() => phone.close());
  assert.equal((await phone.handle({ type: "state" })).session, undefined);
  await assert.rejects(phone.handle({ type: "enable", address: "0.0.0.0" }));
  const s = (await phone.handle({ type: "enable", address: "127.0.0.1" }))
    .session!;
  const invite = new URL(s.pairUrl!).hash.slice(1);
  assert.match(s.qr!, /^data:image\/png/);
  let auth = "";
  const post = (
    path: string,
    body: object = {},
    origin = s.origin,
    host = new URL(s.origin).host,
  ) =>
    new Promise<{ code: number; data: any }>((resolve, reject) => {
      const req = request(
        s.origin + "/" + path,
        {
          method: "POST",
          agent: false,
          rejectUnauthorized: false,
          headers: {
            host,
            origin,
            "content-type": "application/json",
            authorization: auth,
          },
        },
        (res) => {
          assert.equal(
            (res.socket as TLSSocket).getPeerCertificate().fingerprint256,
            s.fingerprint,
          );
          assert.equal(res.headers["cache-control"], "no-store");
          assert.equal(res.headers["access-control-allow-origin"], undefined);
          let raw = "";
          res.on("data", (data) => (raw += data));
          res.on("end", () =>
            resolve({ code: res.statusCode!, data: JSON.parse(raw) }),
          );
        },
      );
      req.on("error", reject);
      req.end(JSON.stringify(body));
    });
  assert.equal((await post("state")).code, 403);
  assert.equal(
    (await post("pair", { invite }, "https://untrusted.invalid")).code,
    403,
  );
  assert.equal(
    (await post("pair", { invite }, s.origin, "other.invalid")).code,
    403,
  );
  assert.equal((await post("pair", { invite: "guess" })).code, 403);
  const pair = await post("pair", { invite });
  assert.equal(pair.code, 200);
  auth = "Bearer " + pair.data.token;
  assert.equal((await post("pair", { invite })).code, 403);
  assert.deepEqual((await post("state")).data, { code: pair.data.code });
  assert.equal((await post("stop", { run: "old" })).code, 403);
  const pending = (await phone.handle({ type: "state" })).session!;
  assert.equal(pending.qr, undefined);
  await assert.rejects(phone.handle({ type: "allow", request: "wrong" }));
  await phone.handle({ type: "allow", request: pending.request! });
  await assert.rejects(
    phone.handle({ type: "allow", request: pending.request! }),
  );
  const state = (await post("state")).data;
  assert.doesNotMatch(
    JSON.stringify(state),
    /Sensitive text|one.ts|node test.js/,
  );
  const current = replace();
  assert.equal((await post("stop", { run: state.tasks[0].run })).code, 409);
  assert.equal(current.signal.aborted, false);
  const run = runId(current);
  assert.equal((await post("stop", { run })).code, 200);
  assert.ok(current.signal.aborted);
  assert.equal((await post("stop", { run })).code, 409);
  assert.equal((await post("push")).code, 403);
  assert.equal((await post("approve", { key: "bad" })).code, 409);
  for (const route of ["decline", "approve"]) {
    await phone.handle({ type: "offer", id: task.id, version: 1 });
    const key = (await post("state")).data.offer.key;
    assert.equal((await post(route, { key, plan: "tampered" })).code, 200);
    assert.equal((await post("approve", { key })).code, 409);
  }
  assert.deepEqual(approvals, [
    {
      type: "approve",
      id: task.id,
      version: 1,
      plan: task.plan,
      queueIfBusy: false,
    },
  ]);
  advance(3600001);
  assert.equal((await phone.handle({ type: "state" })).session, undefined);
  await assert.rejects(post("state"));
});
