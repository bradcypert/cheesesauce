import type { FileDiff, Line } from "../review/diff";
import type { Hit, Position, Side } from "./types";
export type Unit = {
  file: number;
  rows: number[];
  name: string;
  id: string;
  test: boolean;
  generated: boolean;
};
export const isTest = (s: string) =>
  /(^|[./_-])(tests?|specs?|__tests__)([./_-]|$)|^Test[A-Z]/i.test(s);
export function generated(path: string) {
  return /(?:^|\/)(?:dist|generated|vendor|__generated__)(?:\/|$)|(?:\.min\.(?:js|css)|\.generated\.\w+|\.pb\.go|\.lock|package-lock.json|pnpm-lock.yaml|go.sum)$/i.test(
    path,
  );
}
function declaration(line: string) {
  const match = line
    .trim()
    .match(
      /^(?:(?:export|default|async|declare|public|abstract|static|pub(?:\([^)]*\))?)\s+)*(?:(?:function\*?|class|interface|enum|type|def|fn|struct|trait|impl|func(?:\s+\([^)]*\))?)\s+([\w$]+)|(?:const|let|var)\s+([\w$]+).*?=>|(?:test|describe|it)\s*\(\s*["'\x60]([^"'\x60]+))/,
    );
  return match?.slice(1).find(Boolean);
}
function fingerprint(value: string) {
  let a = 5381,
    b = 2166136261;
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    a = Math.imul(a, 33) ^ c;
    b = Math.imul(b ^ c, 16777619);
  }
  return (a >>> 0).toString(36) + "." + (b >>> 0).toString(36);
}
export function outline(files: FileDiff[], version: string) {
  const units: Unit[] = [];
  const count = new Map<string, number>();
  files.forEach((f, file) => {
    let last: Unit | undefined, name: string | undefined;
    const recognized = /\.(?:[cm]?[jt]sx?|pyi?|go|rs)$/i.test(f.path);
    f.rows.forEach((line, row) => {
      if (line.kind === "meta") {
        if (line.text.startsWith("@@")) {
          last = undefined;
          name = recognized
            ? declaration(line.text.split("@@")[2] ?? "")
            : undefined;
        }
        return;
      }
      const title = recognized ? declaration(line.text) : undefined;
      if (title && title !== name) {
        name = title;
        last = undefined;
      }
      if (line.kind === "context") return;
      if (!last) {
        last = {
          file,
          rows: [],
          name: name ?? "Line " + (line.next ?? line.old),
          id: "",
          test:
            isTest(f.path) ||
            isTest(name ?? "") ||
            /^\s*(?:test|it|describe)\s*\(/.test(line.text),
          generated: generated(f.path),
        };
        units.push(last);
      }
      last.rows.push(row);
    });
  });
  for (const u of units) {
    const f = files[u.file];
    const content = u.rows.map((i) => [f.rows[i].kind, f.rows[i].text]);
    u.id = fingerprint(
      JSON.stringify([
        f.oldPath,
        f.path,
        u.name.replace(/^Line \d+$/, ""),
        content,
      ]),
    );
    count.set(u.id, (count.get(u.id) ?? 0) + 1);
  }
  // Where identical edits repeat, a read mark only applies to this exact comparison.
  units.forEach((u, i) => {
    if (count.get(u.id)! > 1) u.id += ":" + version + ":" + i;
  });
  return units;
}
export function textMatches(files: FileDiff[], word: string, side: Side) {
  const hits: Hit[] = [];
  for (const f of files)
    for (const line of f.rows) {
      const n = line[side],
        column = line.text.indexOf(word);
      if (n && column >= 0)
        hits.push({
          path: side === "old" ? f.oldPath : f.path,
          side,
          line: n,
          column,
          text: line.text.slice(0, 600),
          kind: "Text match",
        });
      if (hits.length >= 100) return hits;
    }
  return hits;
}
export function changed(files: FileDiff[], hit: Position) {
  return files.some(
    (f) =>
      (hit.side === "old" ? f.oldPath : f.path) === hit.path &&
      f.rows.some(
        (r) =>
          r[hit.side] === hit.line && (r.kind === "add" || r.kind === "del"),
      ),
  );
}
export type Display = { line: Line; index?: number };
export function expand(
  f: FileDiff,
  whole?: { side: Side; text: string },
): Display[] {
  if (!whole) return f.rows.map((line, index) => ({ line, index }));
  const lines = whole.text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  const result: Display[] = [];
  const { side } = whole;
  let next = 1;
  function fill(until: number) {
    while (next < until && next <= lines.length) {
      result.push({
        line: {
          kind: "context",
          text: lines[next - 1],
          hunk: -1,
          [side]: next,
        },
      });
      next++;
    }
  }
  f.rows.forEach((line, index) => {
    if (line.kind === "meta") {
      const span = line.text.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))?/);
      if (span) {
        const i = side === "old" ? 1 : 3;
        fill(Number(span[i]) + (span[i + 1] === "0" ? 1 : 0));
      }
      return;
    }
    const n = line[side];
    if (n) {
      fill(n);
      next = n + 1;
    }
    result.push({ line, index });
  });
  fill(lines.length + 1);
  return result;
}
