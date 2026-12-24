import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Index } from "../src/reading/lsp";
import { family, serverFor } from "../src/reading/language";
import { IsolatedChecks } from "../src/tasks/checks";
import { executable } from "../src/codex/runtime";
const examples: Record<string, Record<string, string>> = {
  TypeScript: {
    "lib.ts": "export interface Info { name: string }",
    "index.ts": "export {Info} from './lib'",
    "caller.ts": "import {Info} from './index'; const u: Info = {name:'a'}",
    "other.ts": "export interface Info { age: number }",
  },
  JavaScript: {
    "lib.js": "export function Info() { return 1 }",
    "caller.js": "import {Info as load} from './lib'; load()",
    "other.js": "function Info() {} Info()",
  },
  Go: {
    "go.mod": "module review.local/example\n",
    "lib/lib.go":
      "package lib\ntype View struct{}\nfunc (View) Info() int { return 1 }",
    "caller.go":
      'package main\nimport "review.local/example/lib"\nfunc main(){ lib.View{}.Info() }',
    "other.go": "package main\ntype Widget struct{}\nfunc (Widget) Info() {}",
  },
  Rust: {
    "src/lib.rs": "pub mod libpart;\nmod caller;\nmod other;",
    "src/libpart.rs": "pub fn Info() -> i32 { 1 }",
    "src/caller.rs":
      "use crate::libpart::Info as load;\npub fn run() { load(); }",
    "src/other.rs": "fn Info() {}",
  },
  Python: {
    "module.py": "def Info():\n    return 1",
    "caller.py": "from module import Info as load\nload()",
    "other.py": "def Info():\n    return 2",
  },
};
for (const [name, example] of Object.entries(examples))
  for (const side of ["old", "next"] as const) {
    if (process.env.TEST_LANGUAGE && name !== process.env.TEST_LANGUAGE)
      continue;
    test(
      name + " · " + side + " · real definitions and references",
      async (t) => {
        const dir = await mkdtemp(path.join(tmpdir(), "reading ü "));
        const runner = new IsolatedChecks(
          executable(
            path.resolve(
              "node_modules/@openai/codex-" +
                process.platform +
                "-" +
                process.arch +
                "/vendor",
            ),
          ),
          path.join(dir, "checks"),
          path.resolve("release/native/windows-check.exe"),
        );
        const source = Object.keys(example).find((p) =>
          example[p].includes("Info"),
        )!;
        const lang = family(source);
        const server = await serverFor(lang);
        assert.ok(server, "Install " + name + " language server");
        const files = new Map(
          Object.entries(example).map(([p, code]) => [
            p,
            (side === "old" && p === source ? "\n" : "") + code + "\n",
          ]),
        );
        const index = new Index(runner, dir, lang, server, files, (reason) =>
          t.diagnostic(reason),
        );
        t.after(async () => {
          index.close();
          await rm(dir, { recursive: true, force: true, maxRetries: 8 });
        });
        const lines = files.get(source)!.split("\n"),
          row = lines.findIndex((l) => l.includes("Info"));
        const answer = await index.inspect(
          {
            path: source,
            line: row + 1,
            column: lines[row].indexOf("Info") + 1,
            side,
          },
          new AbortController().signal,
        );
        assert.ok(
          answer.hits.some(
            (h) =>
              h.kind === "Definition" &&
              h.path === source &&
              h.line === row + 1,
          ),
          JSON.stringify(answer),
        );
        assert.ok(
          answer.hits.some(
            (h) =>
              h.path.includes("caller") &&
              (name === "TypeScript"
                ? h.column > 30
                : name === "JavaScript"
                  ? h.column > 30
                  : name === "Go"
                    ? h.line === 3
                    : h.line === 2),
          ),
          JSON.stringify(answer),
        );
        assert.ok(!answer.hits.some((h) => h.path.includes("other")));
        assert.ok(answer.hits.every((h) => h.side === side));
      },
    );
  }
