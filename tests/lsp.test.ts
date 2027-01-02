import assert from "node:assert/strict";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { test, type TestContext } from "node:test";
import { Index } from "../src/reading/lsp";

// Let a definition succeed, then invalidate the reference request as
// rust-analyzer can do when its initial workspace load completes.
async function fixture(t: TestContext, codes: number[]) {
  const temp = await mkdtemp(path.join(tmpdir(), "review index "));
  const controller = new AbortController();
  const stdin = new PassThrough(),
    stdout = new PassThrough();
  const proc = Object.assign(new EventEmitter(), {
    stdin,
    stdout,
    stderr: new PassThrough(),
  });
  const ids = new Set<number>();
  const queries: unknown[] = [];
  const queried = Promise.withResolvers<void>();
  stdin.on("data", (frame) => {
    const { id, method, params } = JSON.parse(
      frame.toString().split("\r\n\r\n")[1],
    );
    if (id === undefined) return;
    assert.ok(!ids.has(id));
    ids.add(id);
    let result: unknown = null;
    let error;
    if (method === "initialize") result = { capabilities: {} };
    if (method === "textDocument/definition")
      result = {
        uri: params.textDocument.uri,
        range: { start: params.position },
      };
    if (method === "textDocument/references") {
      queries.push(params);
      queried.resolve();
      const code = codes.shift();
      if (code) error = { code, message: "content modified" };
      else
        result = [
          {
            uri: params.textDocument.uri,
            range: { start: { line: 1, character: 10 } },
          },
        ];
    }
    const response = JSON.stringify({
      jsonrpc: "2.0",
      id,
      ...(error ? { error } : { result }),
    });
    stdout.write(
      "Content-Length: " + Buffer.byteLength(response) + "\r\n\r\n" + response,
    );
  });
  const index = new Index(
    {
      async run(_cwd, _command, signal, _output, server) {
        signal.addEventListener("abort", () => proc.emit("close"), {
          once: true,
        });
        await server!.connect(
          proc as unknown as ChildProcessWithoutNullStreams,
        );
        return { status: "passed", code: 0 };
      },
    },
    temp,
    "rust",
    { name: "test", exe: "test", modules: "" },
    new Map([["src/lib.rs", "fn value() {}\nfn run(){ value() }"]]),
  );
  t.after(async () => {
    index.close();
    await rm(temp, { recursive: true, force: true, maxRetries: 5 });
  });
  return {
    queries,
    controller,
    queried: queried.promise,
    inspect: () =>
      index.inspect(
        { path: "src/lib.rs", line: 1, column: 3, side: "old" },
        controller.signal,
      ),
  };
}

test("review retries a content-modified lookup against the same revision with a fresh request ID", async (t) => {
  const f = await fixture(t, [-32801, -32801]);
  const answer = await f.inspect();
  assert.equal(f.queries.length, 3);
  assert.deepEqual(f.queries[2], f.queries[0]);
  assert.ok(
    answer.hits.some(
      (h) => h.kind === "Reference" && h.side === "old" && h.line === 2,
    ),
  );
});

test("review does not retry unrelated language server errors with the same message", async (t) => {
  const f = await fixture(t, [-32603]);
  await assert.rejects(f.inspect(), /could not resolve/);
  assert.equal(f.queries.length, 1);
});

test("review bounds retries when the language server repeatedly invalidates a lookup", async (t) => {
  const f = await fixture(t, Array(10).fill(-32801));
  await assert.rejects(f.inspect(), /could not resolve/);
  assert.equal(f.queries.length, 4);
});

test("cancelling review stops the retry before another request is sent", async (t) => {
  const f = await fixture(t, [-32801]);
  const lookup = f.inspect();
  await f.queried;
  f.controller.abort();
  await assert.rejects(lookup, { name: "AbortError" });
  assert.equal(f.queries.length, 1);
});
