import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import {
  existsSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { runCodex, executable, environment } from "../src/codex/runtime";
import type { Turn } from "../src/provider";

test(
  "native Codex streams a file question, resumes after process restart and interrupts",
  { timeout: 60000 },
  async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "cheesesauce test ü "));
    const exe = executable(
      path.resolve(
        "node_modules/@openai/codex-" +
          process.platform +
          "-" +
          process.arch +
          "/vendor",
      ),
    );
    const file = path.join(dir, "sample.ts");
    writeFileSync(file, "const answer = 42");
    const requests: any[] = [];
    const auth: string[] = [];
    let pause = false,
      probe = false;
    const ctrl = new AbortController();
    const server = createServer(async (req, res) => {
      if (!req.url?.endsWith("/responses")) {
        res.writeHead(404).end();
        return;
      }
      let body = "";
      req.setEncoding("utf8");
      for await (const chunk of req) body += chunk;
      requests.push(JSON.parse(body));
      auth.push(req.headers.authorization ?? "");
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const event = (type: string, data: any) =>
        res.write(
          "event: " +
            type +
            "\ndata: " +
            JSON.stringify({ type, ...data }) +
            "\n\n",
        );
      const id = "resp_" + requests.length;
      event("response.created", { response: { id, status: "in_progress" } });
      if (pause) {
        ctrl.abort();
        return;
      }
      if (probe) {
        probe = false;
        const cmd =
          process.platform === "win32"
            ? "Set-Content blocked.txt test; Write-Output $env:ACCESS_TOKEN"
            : "echo test > blocked.txt; echo $ACCESS_TOKEN";
        const call = {
          type: "custom_tool_call",
          namespace: "functions",
          name: "exec",
          id: "ctc_probe",
          call_id: "call_probe",
          input:
            "text(await tools.exec_command({cmd:" + JSON.stringify(cmd) + "}))",
          status: "completed",
        };
        event("response.output_item.done", { item: call });
        event("response.completed", {
          response: { id, status: "completed", output: [call] },
        });
        res.end();
        return;
      }
      const item = {
        type: "message",
        id: "msg_" + requests.length,
        role: "assistant",
        content: [{ type: "output_text", text: "It is 42." }],
      };
      event("response.output_item.added", { item: { ...item, content: [] } });
      event("response.output_text.delta", {
        delta: "It is ",
        output_index: 0,
        item_id: item.id,
        content_index: 0,
      });
      event("response.output_item.done", { item });
      event("response.completed", {
        response: { id, status: "completed", output: [item] },
      });
      res.end();
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const url = "http://127.0.0.1:" + (server.address() as any).port + "/v1";
    const updates: string[] = [];
    const turn: Turn = {
      text: "What is answer?",
      files: [{ name: "sample.ts", text: readFileSync(file, "utf8") }],
      signal: ctrl.signal,
      model: "gpt-6.2-sol",
      onText: (t) => updates.push(t),
      onContinuation: (id) => {
        turn.continuation = id;
      },
    };
    const run = () => runCodex(exe, dir, "sample-credential", turn, url);
    try {
      await run();
      assert.ok(turn.continuation);
      assert.equal(updates.at(-1), "It is 42.");
      assert.equal(auth[0], "Bearer sample-credential");
      assert.match(JSON.stringify(requests[0].input), /const answer = 42/);
      assert.equal(requests[0].store, false);
      assert.equal(requests[0].stream, true);
      turn.files = [];
      turn.text = "Repeat the answer";
      await run();
      assert.match(JSON.stringify(requests[1].input), /It is 42/);
      probe = true;
      turn.text = "Check read-only restrictions in the empty test directory";
      await run();
      const rejected = requests.at(-1).input.at(-1);
      assert.equal(rejected.call_id, "call_probe");
      assert.match(rejected.output, /disabled|not available|denied/i);
      assert.doesNotMatch(JSON.stringify(requests), /sample-credential/);
      assert.equal(existsSync(path.join(dir, "empty", "blocked.txt")), false);
      pause = true;
      await assert.rejects(run());
      assert.ok(ctrl.signal.aborted);
      assert.equal(readFileSync(file, "utf8"), "const answer = 42");
    } finally {
      server.closeAllConnections();
      server.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 4 });
    }
  },
);
test("Codex child receives no inherited application credentials", () => {
  process.env.TEST_APP_SECRET = "private";
  assert.equal(
    (environment("dir", "dummy") as NodeJS.ProcessEnv).TEST_APP_SECRET,
    undefined,
  );
  delete process.env.TEST_APP_SECRET;
});
