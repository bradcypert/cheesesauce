import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { GitHubReviews } from "../src/reading/github";
import { Reading } from "../src/reading/service";
import { journal } from "../src/workspace/journal";
import { IsolatedChecks } from "../src/tasks/checks";
import {
  outline,
  expand,
  generated,
  textMatches,
} from "../src/reading/outline";
import { parsePatch } from "../src/review/diff";
import { git } from "../src/tasks/git";
import type { Task } from "../src/tasks/types";
import { family, serverFor } from "../src/reading/language";
import type { Position, PullKey, Source } from "../src/reading/types";

if (process.platform !== "win32")
  test("resolve Homebrew's Rust launcher before entering the offline review", async (t) => {
    const root = await mkdtemp(path.join(tmpdir(), "review tools "));
    const bin = path.join(root, "opt/rustup/bin");
    const installed = path.join(root, "toolchains/stable/bin/rust-analyzer");
    const previous = process.env.CHEESESAUCE_LSP_DIR;
    t.after(async () => {
      if (previous === undefined) delete process.env.CHEESESAUCE_LSP_DIR;
      else process.env.CHEESESAUCE_LSP_DIR = previous;
      await rm(root, { recursive: true, force: true });
    });
    await mkdir(bin, { recursive: true });
    await mkdir(path.dirname(installed), { recursive: true });
    await writeFile(installed, "");
    await writeFile(path.join(bin, "rust-analyzer"), "#!/bin/sh\nexit 1\n", {
      mode: 0o755,
    });
    await writeFile(
      path.join(bin, "rustup"),
      `#!/bin/sh
[ "$*" = "which rust-analyzer" ] || exit 1
echo "$CHEESESAUCE_LSP_DIR/../../../toolchains/stable/bin/rust-analyzer"
`,
      { mode: 0o755 },
    );
    process.env.CHEESESAUCE_LSP_DIR = bin;
    assert.equal((await serverFor("rust"))?.exe, await realpath(installed));
    process.env.CHEESESAUCE_LSP_DIR = path.dirname(installed);
    assert.equal((await serverFor("rust"))?.exe, await realpath(installed));
  });

const key: PullKey = {
  host: "github",
  account: "7",
  repository: "org/project",
  repositoryId: "98",
  number: 3,
};
const owner = { provider: "agent", account: "personal" };
const head = "1".repeat(40),
  base = "2".repeat(40),
  merge = "3".repeat(40);
function fixture() {
  const api = {
    actor: 7,
    current: head,
    reads: [] as string[],
    changed: false,
    bad: false,
  };
  const host = new GitHubReviews(async (url, method = "GET") => {
    assert.equal(method, "GET");
    api.reads.push(url);
    if (url === "user") return { id: api.actor };
    if (url.endsWith("/pulls/3"))
      return {
        state: "open",
        number: 3,
        title: "Test",
        user: { login: "someone" },
        head: { sha: api.current, ref: "feature" },
        base: {
          sha: base,
          ref: "main",
          repo: { id: 98, full_name: key.repository },
        },
        changed_files: 101,
      };
    if (url.includes("/compare/")) return { merge_base_commit: { sha: merge } };
    if (url.includes("/files?")) {
      if (api.changed) api.current = "5".repeat(40);
      if (url.endsWith("page=2"))
        return [
          {
            filename: ".env",
            patch: "@@ -0,0 +1 @@\n+secret",
            additions: 1,
            deletions: 0,
          },
        ];
      return Array.from({ length: 100 }, (_, i) => ({
        filename: i + ".ts",
        patch: "@@ -1 +1 @@\n-a\n+b",
        additions: i === 2 ? 3 : 1,
        deletions: 1,
      }));
    }
    if (url.includes("check-runs")) throw Error("Access denied");
    if (url.includes("/git/commits/"))
      return {
        sha: url.split("/").at(-1),
        tree: { sha: url.endsWith(head) ? "e".repeat(40) : "f".repeat(40) },
      };
    if (url.includes("/git/trees/"))
      return {
        sha: url.split("/").at(-1)?.split("?")[0],
        truncated: false,
        tree: ["index.txt", "caller.txt", "link.txt", ".env", "other.js"].map(
          (name, i) => ({
            path: name,
            mode: i === 2 ? "120000" : "100644",
            sha: String(i + 4).repeat(40),
            size: 5,
          }),
        ),
      };
    if (url.includes("/git/blobs/"))
      return {
        encoding: "base64",
        sha: api.bad ? "a".repeat(40) : url.split("/").at(-1),
        content: Buffer.from("hello").toString("base64"),
      };
    return [];
  });
  const db = journal(new DatabaseSync(":memory:"));
  const reading = new Reading(
    new Map([["github", host]]),
    () => [],
    new IsolatedChecks("unused", "unused"),
    "unused",
    db,
  );
  return { reading, api, host, db };
}
test("host pins the comparison, pages all files and labels missing checks and partial files", async () => {
  const { host, api } = fixture();
  const pr = await host.open(key);
  assert.equal(pr.files.length, 101);
  assert.equal(pr.files.at(-1)?.rows.length, 0);
  assert.match(pr.files[2].note, /Incomplete/);
  assert.match(pr.warnings.join(" "), /Checks incomplete/);
  assert.equal(pr.mergeBase, merge);
  const snapshots = host.sources(pr);
  assert.deepEqual((await snapshots.old.list()).paths, [
    "index.txt",
    "caller.txt",
    "other.js",
  ]);
  assert.equal(await snapshots.next.read("index.txt"), "hello");
  assert.ok(api.reads.some((r) => r.includes("trees/" + "f".repeat(40))));
  assert.ok(api.reads.some((r) => r.includes("trees/" + "e".repeat(40))));
  await assert.rejects(snapshots.old.read("link.txt"));
  api.bad = true;
  await assert.rejects(snapshots.old.read("index.txt"), /verify/);
  api.changed = true;
  await assert.rejects(host.open(key), /changed/);
});
test("private feedback survives loss of access, stays out of Home, and cannot follow a changed account", async () => {
  const { reading, api, db } = fixture();
  const open = async () =>
    (await reading.handle(owner, { type: "open", key })).launch!;
  const { source } = await open();
  await reading.handle(owner, {
    type: "save",
    source,
    key: "notes",
    value: "private",
  });
  assert.deepEqual(db.read(owner), {});
  await assert.rejects(
    reading.handle({ ...owner, account: "other" }, { type: "verify", source }),
  );
  api.actor = 12;
  await assert.rejects(open(), /account/);
  await assert.rejects(
    reading.handle(owner, {
      type: "read",
      source,
      path: "index.txt",
      side: "next",
    }),
  );
  assert.ok(!api.reads.some((x) => x.includes("blobs")));
  const second = await reading.handle(owner, {
    type: "open",
    key: { ...key, account: "12" },
  });
  assert.deepEqual(second.launch?.memory, {});
  api.actor = 7;
  assert.equal((await open()).memory.notes, "private");
  api.current = merge;
  await assert.rejects(
    reading.handle(owner, { type: "verify", source }),
    /changed/,
  );
  await reading.handle(owner, { type: "close", source });
  await assert.rejects(
    reading.handle(owner, { type: "save", source, key: "notes", value: null }),
  );
});
test("navigation consent binds source, language and side, with a separate text fallback", async () => {
  const { reading, api } = fixture();
  const { source } = (await reading.handle(owner, { type: "open", key }))
    .launch!;
  const position: Position = {
    path: "index.txt",
    side: "next",
    line: 1,
    column: 0,
  };
  const { preview } = await reading.handle(owner, {
    type: "preview",
    source,
    position,
  });
  assert.deepEqual(preview?.paths, ["index.txt", "caller.txt"]);
  assert.equal(preview?.server, "");
  assert.ok(!api.reads.some((x) => x.includes("blobs")));
  const request = { type: "enable" as const, source, token: preview!.token };
  await assert.rejects(reading.handle(owner, { ...request, token: "no" }));
  const { inspection } = await reading.handle(owner, request);
  assert.ok(
    inspection?.hits.some(
      (h) => h.kind === "Text match" && h.path === "caller.txt",
    ),
  );
  await assert.rejects(reading.handle(owner, request));
  for (const pos of [
    { ...position, side: "old" as const },
    { ...position, path: "other.js" },
  ]) {
    assert.equal(
      (await reading.handle(owner, { type: "lookup", source, position: pos }))
        .inspection,
      undefined,
    );
  }
  await assert.rejects(
    reading.handle(owner, {
      type: "read",
      source,
      path: "../private",
      side: "old",
    }),
  );
});
test("local review reads saved trees, including the previous revision, never the live checkout", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "local-review-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await git(root, ["init", "-q"]);
  async function tree(text: string) {
    await writeFile(path.join(root, "source.ts"), text);
    await git(root, ["add", "source.ts"]);
    return (await git(root, ["write-tree"])).trim();
  }
  const old = await tree("previous"),
    next = await tree("reviewed");
  await writeFile(path.join(root, "source.ts"), "unrelated private edit");
  const task = {
    ...owner,
    id: "task",
    root,
    base: { sha: base },
    revision: { tree: next },
    review: { history: [{ revision: { tree: old } }] },
  } as Task;
  const book = journal(new DatabaseSync(":memory:"));
  const reader = new Reading(
    new Map(),
    () => [task],
    new IsolatedChecks("unused", "unused"),
    root,
    book,
  );
  const source: Source = { kind: "local", task: "task", base: old, head: next };
  const request = {
    type: "read" as const,
    source,
    path: "source.ts",
    side: "next" as const,
  };
  assert.equal((await reader.handle(owner, request)).text, "reviewed");
  assert.equal(
    (await reader.handle(owner, { ...request, side: "old" })).text,
    "previous",
  );
  await assert.rejects(
    reader.handle(owner, { ...request, source: { ...source, head } }),
  );
  await assert.rejects(reader.handle({ ...owner, account: "other" }, request));
});
test("each changed line has a stop, stable across moves but reopened on edits or ambiguity", () => {
  const patch =
    "diff --git a/index.ts b/index.ts\n@@ -3,3 +3,4 @@\n function first() {\n- return old\n+ return fresh\n }\n+function second() {}";
  const files = parsePatch(patch);
  const units = outline(files, "v1");
  assert.deepEqual(
    units.map((u) => u.name),
    ["first", "second"],
  );
  assert.deepEqual(
    units.flatMap((u) => u.rows),
    [2, 3, 5],
  );
  assert.deepEqual(
    outline(parsePatch(patch.replaceAll("3,", "30,")), "v2").map((u) => u.id),
    units.map((u) => u.id),
  );
  assert.notEqual(
    outline(parsePatch(patch.replace("fresh", "changed")), "v2")[0].id,
    units[0].id,
  );
  assert.notEqual(outline([...files, ...files], "v2")[0].id, units[0].id);
  assert.equal(textMatches(files, "fresh", "old").length, 0);
  assert.equal(textMatches(files, "old", "old")[0].line, 4);
  assert.ok(generated("package-lock.json"));
  const all = expand(files[0], {
    side: "next",
    text: "header\n\nfunction first() {\n return fresh\n}\nfunction second() {}\nfooter\n",
  });
  assert.equal(all[0].line.text, "header");
  assert.equal(all.at(-1)?.line.text, "footer");
  assert.equal(all.find((r) => r.index === 3)?.line.next, 4);
  assert.equal(all.find((r) => r.index === 2)?.line.old, 4);
});
test("mixed-language outline recognizes declarations and retains ordinary hunks", () => {
  const cases = [
    ["m.go", "func (s Store) Save() {}", "Save"],
    ["main.rs", "pub fn read() {}", "read"],
    ["a.py", "async def load():", "load"],
    ["test.js", "test('shortcut',()=>{})", "shortcut"],
    ["x.ts", "export interface Options {}", "Options"],
    ["style.css", "a {}", "Line 1"],
  ];
  const files = cases.map(
    ([path, code]) =>
      parsePatch(
        "diff --git a/" + path + " b/" + path + "\n@@ -0,0 +1 @@\n+" + code,
      )[0],
  );
  assert.deepEqual(
    outline(files, "v").map((u) => u.name),
    cases.map((c) => c[2]),
  );
  assert.equal(family("a.tsx"), family("b.jsx"));
  assert.equal(family("test.py"), "python");
  assert.equal(family("a.rb"), "");
});

test("a server stopping mid-lookup leaves text navigation, drafts and another language usable", async (t) => {
  const { host, db } = fixture();
  const temp = await mkdtemp(path.join(tmpdir(), "review-offline-"));
  t.after(() => rm(temp, { recursive: true, force: true, maxRetries: 4 }));
  let attempts = 0;
  const stopped = {
    run: async () => {
      attempts++;
      throw Error("server stopped");
    },
  };
  const reader = new Reading(
    new Map([["github", host]]),
    () => [],
    stopped,
    temp,
    db,
    async (lang) =>
      lang === "typescript"
        ? { name: "test", exe: "unused", modules: "" }
        : undefined,
  );
  const { source } = (await reader.handle(owner, { type: "open", key }))
    .launch!;
  const position: Position = {
    path: "other.js",
    side: "next",
    line: 1,
    column: 0,
  };
  const preview = async (path: string) =>
    (
      await reader.handle(owner, {
        type: "preview",
        source,
        position: { ...position, path },
      })
    ).preview!;
  const enable = async (path: string) =>
    (
      await reader.handle(owner, {
        type: "enable",
        source,
        token: (await preview(path)).token,
      })
    ).inspection!;
  assert.equal((await enable("index.txt")).hits.length, 2);
  assert.equal(attempts, 0);
  const fallback = await enable("other.js");
  assert.equal(attempts, 1);
  assert.match(fallback.warning!, /unavailable/);
  assert.equal(fallback.hits[0].kind, "Text match");
  await reader.handle(owner, {
    type: "save",
    source,
    key: "writing",
    value: "draft survives",
  });
  assert.equal(
    (
      await reader.handle(owner, {
        type: "lookup",
        source,
        position: { ...position, path: "index.txt" },
      })
    ).inspection?.hits.length,
    2,
  );
  assert.equal(
    (await reader.handle(owner, { type: "open", key })).launch?.memory.writing,
    "draft survives",
  );
  reader.close();
});

test("a superseded preview cannot replace newer consent or start a server", async () => {
  const { host, db } = fixture();
  const pending = Promise.withResolvers<void>();
  const ready = Promise.withResolvers<void>();
  const reader = new Reading(
    new Map([["github", host]]),
    () => [],
    new IsolatedChecks("unused", "unused"),
    "unused",
    db,
    async (lang) => {
      if (lang === "typescript") {
        ready.resolve();
        await pending.promise;
      }
      return undefined;
    },
  );
  const { source } = (await reader.handle(owner, { type: "open", key }))
    .launch!;
  const preview = (path: string) =>
    reader.handle(owner, {
      type: "preview",
      source,
      position: { path, side: "next", line: 1, column: 1 },
    });
  const late = preview("other.js");
  await ready.promise;
  const latest = await preview("index.txt");
  pending.resolve();
  await assert.rejects(late);
  assert.equal(
    (
      await reader.handle(owner, {
        type: "enable",
        source,
        token: latest.preview!.token,
      })
    ).inspection?.hits.length,
    2,
  );
});
