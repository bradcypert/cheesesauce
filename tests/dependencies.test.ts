import { VerifiedStore } from "../src/dependencies/store";
import { Dependencies } from "../src/dependencies/service";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  mkdir,
  mkdtemp,
  writeFile,
  rm,
  realpath,
  readFile,
} from "node:fs/promises";
import { git } from "../src/tasks/git";
import { contentPath } from "../src/tasks/toolchains";
import { inventory, type Artifact } from "../src/dependencies/packages";
import { Projects } from "../src/projects/service";
import { defaults } from "../src/projects/model";
import { install } from "../src/dependencies/archives";
import { pack } from "tar-stream";
import { buffer } from "node:stream/consumers";
import { gzipSync } from "node:zlib";

const signal = new AbortController().signal;
const owner = { provider: "demo", account: "one" };
const sha = (bytes: Buffer) => createHash("sha512").update(bytes).digest();
const sample = Buffer.from("synthetic tarball");
const hash = sha(sample);
const integrity = "sha512-" + hash.toString("base64");
const url = "https://registry.npmjs.org/sample/-/sample-1.0.0.tgz";
const artifact: Artifact = {
  name: "sample",
  version: "1.0.0",
  kind: "tarball",
  hashes: [hash.toString("hex")],
  url,
};
async function tempDir(t: TestContext) {
  const temp = await realpath(
    await mkdtemp(path.join(tmpdir(), "cs packages ü ")),
  );
  t.after(() => rm(temp, { recursive: true, force: true, maxRetries: 5 }));
  return temp;
}
async function fixture(t: TestContext) {
  const temp = await tempDir(t);
  const root = path.join(temp, "repo");
  const file = async (name: string, body: string) => {
    const p = path.join(root, name);
    await mkdir(path.dirname(p), { recursive: true });
    await writeFile(p, body);
  };
  await file("a/package.json", "{}");
  await file(
    "a/package-lock.json",
    JSON.stringify({
      lockfileVersion: 3,
      packages: {
        "": {},
        "node_modules/sample": { version: "1.0.0", resolved: url, integrity },
      },
    }),
  );
  await file("b/package.json", "{}");
  await file(
    "b/package-lock.json",
    JSON.stringify({
      lockfileVersion: 3,
      packages: {
        "": {},
        "node_modules/sample": { version: "1.0.0", resolved: url, integrity },
      },
    }),
  );
  const wheel = Buffer.from("fixture wheel");
  const whash = createHash("sha256").update(wheel).digest("hex");
  await file("c/requirements.txt", "other==2.0 --hash=sha256:" + whash);
  await git(root, ["init", "-b", "main"]);
  const commit = async () => {
    await git(root, ["add", "."]);
    await git(root, [
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "commit",
      "-m",
      "test",
    ]);
    return (await git(root, ["rev-parse", "HEAD"])).trim();
  };
  const tree = await commit();
  const calls: string[] = [];
  const filename = "other-2.0-py3-none-any.whl";
  const src = "https://files.pythonhosted.org/packages/aa/bb/cd/" + filename;
  const replies = new Map([
    [url, sample],
    [src, wheel],
  ]);
  const metadata = (target: string) =>
    replies.set(
      "https://pypi.org/pypi/other/2.0/json",
      Buffer.from(
        JSON.stringify({
          urls: [{ url: target, filename, digests: { sha256: whash } }],
        }),
      ),
    );
  metadata(src);
  const verified = path.join(temp, "verified");
  const tools = new Dependencies(
    new VerifiedStore(
      path.join(temp, "empty"),
      async (u) => {
        calls.push(u);
        const reply = replies.get(u);
        if (!reply) throw Error("unexpected request");
        return reply;
      },
      verified,
    ),
  );
  const projects = new Projects(
    { list: () => [], write: () => assert.fail() },
    () => true,
    { run: async () => assert.fail("Unexpected command") },
    temp,
    tools,
  );
  const preview = (
    await projects.handle(owner, { type: "inspect" }, async () => root)
  ).preview!;
  const targets = defaults(preview.found);
  const settings = { branch: "main", name: "Test", targets, links: [] };
  const request = async (approval?: string, o = owner) => {
    const result = await projects.handle(
      o,
      { type: "dependencies", settings, ticket: preview.ticket, approval },
      async () => assert.fail(),
    );
    return result.dependencies!;
  };
  return {
    request,
    settings,
    tree,
    targets,
    root,
    file,
    commit,
    tools,
    calls,
    src,
    metadata,
    verified,
    replies,
  };
}

test("one cross-directory approval covers a shared tarball and a bounded wheel lookup, never a command", async (t) => {
  const f = await fixture(t);
  const preview = await f.request();
  assert.equal(preview.downloads.length, 2);
  assert.deepEqual(preview.downloads[0].dirs, ["a", "b"]);
  assert.deepEqual(preview.downloads[1].hosts, [
    "pypi.org",
    "files.pythonhosted.org",
  ]);
  assert.deepEqual(f.calls, []);
  await assert.rejects(
    f.request(preview.approval, { ...owner, account: "other" }),
  );
  assert.deepEqual(f.calls, []);
  const done = await f.request(preview.approval);
  assert.equal(done.failure, undefined);
  assert.equal(done.downloads.length, 0);
  assert.equal(done.approval, undefined);
  assert.deepEqual(
    [...f.calls].sort(),
    [url, "https://pypi.org/pypi/other/2.0/json", f.src].sort(),
  );
  await assert.rejects(f.request(preview.approval), /again/);
  assert.equal((await f.request()).downloads.length, 0);
  assert.equal(f.calls.length, 3);
});
test("a stale selection, changed revision or restarted desktop cannot authorize requests", async (t) => {
  const f = await fixture(t);
  const preview = await f.request();
  f.targets[1].enabled = false;
  await assert.rejects(f.request(preview.approval), /changed/);
  const context = {
    root: f.root,
    tree: f.tree,
    targets: f.targets,
    scope: "test",
    active: () => true,
  };
  const service = f.tools;
  const token = (await service.handle(context, signal)).approval;
  assert.ok(token);
  await assert.rejects(
    new Dependencies().handle(context, signal, token),
    /changed/,
  );
  await f.file("a/package.json", '{"name":"new"}');
  const tree = await f.commit();
  await assert.rejects(
    service.handle({ ...context, tree }, signal, token),
    /changed/,
  );
  await assert.rejects(f.request(), /changed/);
  assert.deepEqual(f.calls, []);
});
test("unexpected wheel destinations stop before the request and partial retries keep verified bytes", async (t) => {
  const f = await fixture(t);
  f.metadata(
    "https://files.pythonhosted.org.evil.invalid/packages/aa/" +
      path.basename(f.src),
  );
  const first = await f.request((await f.request()).approval);
  assert.match(first.failure!, /wheel/);
  assert.equal(first.downloads.length, 1);
  assert.equal(f.calls.length, 2);
  f.metadata(f.src);
  const retry = await f.request(first.approval);
  assert.equal(retry.downloads.length, 0);
  assert.equal(f.calls.filter((u) => u === url).length, 1);
  const cache = path.join(f.verified, contentPath(hash.toString("hex")));
  await writeFile(cache, "tampered");
  const corrupt = await f.request();
  assert.equal(corrupt.downloads[0].invalid, true);
  f.replies.set(url, Buffer.from("invalid response"));
  const failed = await f.request(corrupt.approval);
  assert.match(failed.failure!, /integrity/);
  assert.equal(await readFile(cache, "utf8"), "tampered");
  f.replies.set(url, sample);
  assert.equal((await f.request(failed.approval)).downloads.length, 0);
  assert.deepEqual(await readFile(cache), sample);
});
test("cancelling one subscriber preserves the shared transfer and single verification", async (t) => {
  const root = await tempDir(t);
  let finish!: (value: Buffer) => void;
  let calls = 0;
  const pending = new Promise<Buffer>((resolve) => {
    finish = resolve;
  });
  const store = new VerifiedStore(
    root,
    async () => {
      calls++;
      return pending;
    },
    path.join(root, "verified"),
  );

  const controller = new AbortController();
  const first = store.obtain(artifact, controller.signal);
  const second = store.obtain(artifact, signal);
  controller.abort();
  await assert.rejects(first, /abort/i);
  finish(sample);
  assert.equal(await second, sample.length);
  assert.equal(calls, 1);
  assert.equal(await store.obtain(artifact, signal), 0);
  assert.equal(calls, 1);
});
test("public adapters reject non-registry inputs, incomplete pins and escaping tar entries", async (t) => {
  const dir = await tempDir(t);
  await writeFile(
    path.join(dir, "pnpm-lock.yaml"),
    "lockfileVersion: '9.0'\npackages:\n  a@1.0.0:\n    resolution: { tarball: https://example.invalid/ }",
  );
  await assert.rejects(inventory("pnpm", dir), /public/);
  await writeFile(path.join(dir, "go.mod"), "require example.org/test v1.2.3");
  await assert.rejects(inventory("go", dir), /go.sum/);
  await writeFile(
    path.join(dir, "Cargo.lock"),
    '[[package]]\nname="external"\nversion="1.0.0"\nsource="git+https://example.invalid"',
  );
  await assert.rejects(inventory("cargo", dir), /crates.io/);
  const tar = pack();
  tar.entry({ name: "package/../escape" }, "bad");
  tar.finalize();
  const data = gzipSync(await buffer(tar));
  await assert.rejects(
    install(dir, "pnpm", artifact, { data }, signal),
    /Unsafe/,
  );
});

test("cancelling an approval or transfer cannot trigger a late write or a replay", async (t) => {
  const f = await fixture(t);
  const ctx = {
    root: f.root,
    tree: f.tree,
    targets: f.targets,
    scope: "cancel",
    active: () => true,
  };
  const session = f.tools;
  const report = await session.handle(ctx, signal);
  session.discard(report.approval!);
  await assert.rejects(session.handle(ctx, signal, report.approval), /changed/);
  assert.equal(f.calls.length, 0);
  const started = Promise.withResolvers<void>();
  const response = Promise.withResolvers<Buffer>();
  const controller = new AbortController();
  const store = new VerifiedStore(
    f.verified,
    async () => {
      started.resolve();
      return response.promise;
    },
    f.verified,
  );
  const pending = store.obtain(artifact, controller.signal);
  await started.promise;
  controller.abort();
  response.resolve(sample);
  await assert.rejects(pending, /abort/i);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(await store.read(artifact, signal), undefined);
});
test("a pinned uv wheel satisfies the matching pip requirement without metadata requests", async (t) => {
  const f = await fixture(t);
  const hash = createHash("sha256").update(f.replies.get(f.src)!).digest("hex");
  await f.file(
    "d/uv.lock",
    'version = 1\n[[package]]\nname="other"\nversion="2.0"\nsource={registry="https://pypi.org/simple"}\nwheels=[{url="' +
      f.src +
      '",hash="sha256:' +
      hash +
      '"}]\n',
  );
  const tree = await f.commit();
  const context = {
    root: f.root,
    tree,
    scope: "mixed",
    active: () => true,
    targets: [
      f.targets[2],
      { ...f.targets[2], dir: "d", manager: "uv" as const },
    ],
  };
  const report = await f.tools.handle(context, signal);
  if (report.directories[1].problem?.includes("Install uv")) {
    assert.deepEqual(report.downloads[0].dirs, ["c"]);
    return;
  }
  assert.equal(report.downloads.length, 1);
  assert.deepEqual(report.downloads[0].hosts, ["files.pythonhosted.org"]);
  assert.deepEqual(report.downloads[0].dirs.sort(), ["c", "d"]);
  const ready = await f.tools.handle(context, signal, report.approval);
  assert.equal(ready.downloads.length, 0);
  assert.deepEqual(f.calls, [f.src]);
});
