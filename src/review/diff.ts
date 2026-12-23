// Shared between the main process (validates anchors) and the diff renderer.
export type Line = {
  old?: number;
  next?: number;
  kind: "add" | "del" | "context" | "meta";
  text: string;
  hunk: number;
};
export type FileDiff = {
  oldPath: string;
  path: string;
  rows: Line[];
  added: number;
  removed: number;
  note: string;
};
export type Point = {
  file: number;
  row: number;
  end?: number;
  delta?: boolean;
};
export type Anchor = Point & {
  revision: number;
  oldPath: string;
  path: string;
  side: "old" | "next";
  line: number;
  last: number;
  quote: string;
  before: string;
  after: string;
};
export function parsePatch(patch: string): FileDiff[] {
  return patch
    .split(/^diff --git /m)
    .slice(1)
    .map((part) => {
      const [header, ...lines] = part.replace(/\n$/, "").split("\n");
      const paths = header.match(/^a\/(.*?) b\/(.+)$/);
      let oldPath = paths?.[1] ?? header,
        path = paths?.[2] ?? header,
        old = 0,
        next = 0,
        hunk = 0,
        added = 0,
        removed = 0;
      const rows: Line[] = [],
        notes: string[] = [];
      for (const raw of lines) {
        const span = raw.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
        if (span) {
          old = Number(span[1]);
          next = Number(span[2]);
          hunk++;
          rows.push({ kind: "meta", text: raw, hunk });
          continue;
        }
        if (!hunk) {
          if (raw.startsWith("--- a/"))
            oldPath = raw.slice(6).replace(/\t$/, "");
          else if (raw.startsWith("+++ b/"))
            path = raw.slice(6).replace(/\t$/, "");
          else if (raw.startsWith("rename from ")) oldPath = raw.slice(12);
          else if (raw.startsWith("rename to ")) path = raw.slice(10);
          else if (
            /^(?:Binary files|new file|deleted file|old mode|new mode|similarity)/.test(
              raw,
            )
          )
            notes.push(raw);
          continue;
        }
        const text = raw.slice(1);
        switch (raw[0]) {
          case "+":
            rows.push({ kind: "add", next: next++, text, hunk });
            added++;
            break;
          case "-":
            rows.push({ kind: "del", old: old++, text, hunk });
            removed++;
            break;
          case " ":
            rows.push({
              kind: "context",
              old: old++,
              next: next++,
              text,
              hunk,
            });
            break;
          default:
            rows.push({ kind: "meta", text: raw, hunk });
        }
      }
      return { oldPath, path, rows, added, removed, note: notes.join(" · ") };
    });
}
export function anchor(
  files: FileDiff[],
  point: Point,
  revision: number,
): Anchor {
  const { file, row, delta } = point,
    end = point.end ?? row;
  const f = files[file],
    first = f?.rows[row],
    last = f?.rows[end];
  if (
    ![row, end, file].every(Number.isSafeInteger) ||
    !first ||
    !last ||
    first.kind === "meta" ||
    last.kind === "meta" ||
    end < row ||
    end - row > 99 ||
    first.hunk !== last.hunk
  )
    throw Error("Choose up to 100 lines within one diff hunk.");
  const side = first.kind === "del" ? "old" : "next";
  const range = f.rows.slice(row, end + 1);
  if (range.some((r) => !r[side]))
    throw Error("Select consecutive lines on the same side of the diff.");
  const quote = range.map((r) => r.text).join("\n");
  if (quote.length > 16000) throw Error("Choose a shorter range.");
  return {
    revision,
    file,
    row,
    end,
    delta: !!delta,
    oldPath: f.oldPath,
    path: f.path,
    side,
    line: first[side]!,
    last: last[side]!,
    quote,
    before: f.rows[row - 1]?.text.slice(-256) ?? "",
    after: f.rows[end + 1]?.text.slice(0, 256) ?? "",
  };
}
export function locate(
  files: FileDiff[],
  a: Anchor,
  revision: number,
  delta = false,
): Point | undefined {
  if (a.revision === revision && !!a.delta === delta)
    return { file: a.file, row: a.row, end: a.end };
  // The previous revision is the exact left side of a round comparison.
  if (delta && a.revision === revision - 1 && a.side === "next") {
    const file = files.findIndex((f) => f.oldPath === a.path);
    if (file < 0) return;
    const rows = files[file].rows;
    const row = rows.findIndex((r) => r.old === a.line);
    const end = rows.findIndex((r) => r.old === a.last);
    if (
      row >= 0 &&
      end >= row &&
      rows
        .slice(row, end + 1)
        .filter((r) => r.old)
        .map((r) => r.text)
        .join("\n") === a.quote
    )
      return { file, row, end };
    return;
  }
  // Deletions in a round comparison refer to the previous revision, not the base.
  if (a.side === "old" && (a.delta || delta)) return;
  const first = a.quote.split("\n", 1)[0];
  const hits: Point[] = [],
    context: Point[] = [];
  for (const [file, f] of files.entries()) {
    if (f.path !== a.path && f.oldPath !== a.path) continue;
    const n = a.last - a.line + 1;
    f.rows.forEach((r, row) => {
      if (!r[a.side] || r.text !== first) return;
      const range = f.rows.slice(row, row + n);
      if (
        range.length !== n ||
        range.some((l) => l.hunk !== r.hunk || !l[a.side]) ||
        range.map((l) => l.text).join("\n") !== a.quote
      )
        return;
      const hit = { file, row, end: row + n - 1 };
      hits.push(hit);
      if (
        f.rows[row - 1]?.text.slice(-256) === a.before &&
        f.rows[row + n]?.text.slice(0, 256) === a.after
      )
        context.push(hit);
    });
  }
  return hits.length === 1
    ? hits[0]
    : context.length === 1
      ? context[0]
      : undefined;
}
export const label = (a: Anchor) =>
  a.path +
  ":" +
  a.line +
  (a.last !== a.line ? "–" + a.last : "") +
  (a.side === "old" ? " (old)" : "");
