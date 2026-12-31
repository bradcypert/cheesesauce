import { blob } from "./git";
import type { Task } from "./types";

// Full text stays on the desktop for matching edits. Only bounded views of
// the pinned Git blobs enter the prompt, including on stateless providers.
export const taskFileLimit = 4_000_000;
const contextLimit = 450_000;
const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

export async function taskText(
  t: Pick<Task, "root">,
  path: string,
  oid: string,
) {
  try {
    return await blob(t, oid, taskFileLimit);
  } catch (e) {
    throw Error(
      path +
        ": " +
        (e instanceof Error ? e.message : "Unable to read task source."),
    );
  }
}

type Query = { path: string; start?: number; end?: number; search?: string };
type View =
  | { path: string; text: string }
  | {
      path: string;
      start: number;
      totalLines: number;
      lines: string[];
      clipped: boolean;
    }
  | {
      path: string;
      search: string;
      matches: { line: number; text: string }[];
      limited: boolean;
    }
  | { find: string; paths: string[]; limited: boolean };

function query(value: unknown): Query {
  if (typeof value === "string") value = { path: value };
  const q = value as Query;
  if (
    !q ||
    typeof q.path !== "string" ||
    !q.path ||
    q.path.length > 512 ||
    (q.start !== undefined &&
      (!Number.isSafeInteger(q.start) || q.start < 1)) ||
    (q.end !== undefined &&
      (!Number.isSafeInteger(q.end) || q.end < (q.start ?? 1))) ||
    (q.search !== undefined &&
      (typeof q.search !== "string" ||
        !q.search.trim() ||
        q.search.length > 200 ||
        /[\r\n\0]/.test(q.search)))
  )
    throw Error(
      "Invalid source request. Use a path and a line range or a short search phrase.",
    );
  return { path: q.path, start: q.start, end: q.end, search: q.search };
}

function view(q: Query, text: string): View {
  const { path, search } = q;
  if (
    !q.start &&
    !q.end &&
    !search &&
    text.length <= 128000 &&
    size(text) <= 160000
  )
    return { path, text };
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  const start = q.start ?? 1;
  if (search) {
    const matches = [];
    for (let i = start - 1; i < lines.length; i++) {
      const pos = lines[i].indexOf(search);
      if (pos < 0) continue;
      if (matches.length === 30)
        return { path, search, matches, limited: true };
      matches.push({
        line: i + 1,
        text: lines[i].slice(Math.max(0, pos - 100), pos + search.length + 160),
      });
    }
    return { path, search, matches, limited: false };
  }
  const end = Math.min(lines.length, q.end ?? lines.length, start + 159);
  const excerpt: string[] = [];
  let bytes = 0;
  for (let i = start - 1; i < end; i++) {
    bytes += size(lines[i]) + 1;
    if (bytes > 24000) {
      if (!excerpt.length)
        return {
          path,
          start,
          totalLines: lines.length,
          lines: [lines[i].slice(0, 3000)],
          clipped: true,
        };
      break;
    }
    excerpt.push(lines[i]);
  }
  return {
    path,
    start,
    totalLines: lines.length,
    lines: excerpt,
    clipped: excerpt.length < end - start + 1,
  };
}

export class TaskSources {
  private views = new Map<string, { value: View; bytes: number }>();
  constructor(
    private task: Pick<Task, "root">,
    private files: Map<string, string>,
    private signal: AbortSignal,
    private log: (s: string) => void,
    private onRead?: (path: string) => void,
  ) {}
  private add(key: string, value: View) {
    this.views.delete(key);
    this.views.set(key, { value, bytes: size(value) + 1 });
  }
  find(term: unknown) {
    if (typeof term !== "string" || !term.trim() || term.length > 200)
      throw Error("Use a short filename fragment.");
    const paths = [...this.files.keys()].filter((p) =>
      p.toLowerCase().includes(term.toLowerCase()),
    );
    this.add("find:" + term, {
      find: term,
      paths: paths.slice(0, 60),
      limited: paths.length > 60,
    });
  }
  async read(request: unknown, required = false) {
    if (
      !Array.isArray(request) ||
      (!required && (!request.length || request.length > 8))
    )
      throw Error("Request up to eight source excerpts at a time.");
    for (const value of request) {
      this.signal.throwIfAborted();
      const q = query(value),
        name = q.path,
        key = JSON.stringify(q);
      const existing = this.views.get(key);
      if (existing) {
        this.add(key, existing.value);
        continue;
      }
      const oid = this.files.get(name);
      if (!oid) {
        if (!required) this.add(key, { path: name, text: "[Unavailable]" });
        continue;
      }
      this.log("Read " + name);
      try {
        this.add(key, view(q, await taskText(this.task, name, oid)));
        this.onRead?.(name);
      } catch (e) {
        if (required) throw e;
        this.add(key, { path: name, text: "[Unreadable or too large]" });
      }
    }
  }
  input(data: object, correction: string, limit = contextLimit) {
    const contents: Record<string, string> = Object.create(null),
      excerpts: View[] = [];
    const payload = { ...data, contents, excerpts, correction };
    let remaining = limit - size(payload);
    // A later request can bring any omitted range back into view.
    for (const { value, bytes } of [...this.views.values()].reverse()) {
      if (bytes > remaining) continue;
      remaining -= bytes;
      if ("text" in value) contents[value.path] = value.text;
      else excerpts.push(value);
    }
    const input = JSON.stringify(payload);
    if (Buffer.byteLength(input) > limit)
      throw Error(
        "Task details exceed the request limit. Shorten the plan or feedback.",
      );
    return input;
  }
}
