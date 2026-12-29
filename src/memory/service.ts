import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import type { ProjectStore } from "../projects/service";
import type { Audience } from "../workspace/model";
import type { Project } from "../projects/model";
import type { Task } from "../tasks/types";
import type { PullKey } from "../reading/types";
import {
  forPull,
  forTask,
  latest,
  guidance,
  maxChars,
  maxEntries,
  type Book,
  type Draft,
  type Entry,
  type Ref,
  type Request,
  type Selection,
  type Source,
} from "./model";
import { extract, safe, similar } from "./capture";
export type Turn = ReturnType<ProjectMemory["turn"]>;
export class MemoryChanged extends Error {
  constructor() {
    super(
      "Project memory changed. Review the selected revisions before sending again.",
    );
  }
}
function checked(d: Draft): Draft {
  const text = d.text.trim(),
    path = d.path.trim(),
    topics = [...new Set(d.topics.map((t) => t.trim()).filter(Boolean))];
  if (
    !text ||
    text.length > 500 ||
    !safe(text) ||
    !["Decision", "Convention"].includes(d.kind)
  )
    throw Error(
      "Use a short decision or convention without sensitive data, links or code.",
    );
  if (
    path &&
    (path.length > 180 ||
      path
        .split("/")
        .some(
          (s) =>
            s !== "**" &&
            (!/^[\w.@-]*\*?[\w.@-]*$/.test(s) || !s || s === "." || s === ".."),
        ))
  )
    throw Error(
      "Use a relative path with at most one * per segment or ** for nested directories.",
    );
  if (topics.length > 8 || topics.some((t) => !/^[-\p{L}\d_]{1,32}$/u.test(t)))
    throw Error("Use up to eight single-word topics.");
  return { kind: d.kind, text, path, topics };
}
export class ProjectMemory {
  constructor(
    private db: DatabaseSync,
    private projects: ProjectStore,
    private authorized: (o: Audience) => boolean,
    private notify: (error?: string) => void,
  ) {
    db.exec(
      "CREATE TABLE IF NOT EXISTS project_memory (scope TEXT PRIMARY KEY, data TEXT NOT NULL)",
    );
  }
  private key(o: Audience, p: Pick<Project, "id" | "identity">) {
    if (
      !o.account ||
      !this.authorized(o) ||
      !this.projects
        .list(o)
        .some((x) => x.id === p.id && x.identity === p.identity)
    )
      throw Error("Project memory unavailable for this account or checkout.");
    return JSON.stringify([o.provider, o.account, p.id, p.identity]);
  }
  private read(key: string): Book {
    const row = this.db
      .prepare("SELECT data FROM project_memory WHERE scope=?")
      .get(key);
    return row ? JSON.parse(String(row.data)) : { capture: true, history: [] };
  }
  private write(key: string, b: Book) {
    this.db
      .prepare("INSERT OR REPLACE INTO project_memory(scope,data) VALUES(?,?)")
      .run(key, JSON.stringify(b));
    this.notify();
  }
  private require(b: Book, r: Ref) {
    const e = b.history.findLast((e) => e.id === r.id);
    if (!e || e.revision !== r.revision) throw new MemoryChanged();
    return e;
  }
  manage(o: Audience, id: string, identity: string, a: Request) {
    const key = this.key(o, { id, identity }),
      b = this.read(key);
    if (a.type === "read") return b;
    if (a.type === "capture") b.capture = a.enabled === true;
    else {
      const e = a.ref ? this.require(b, a.ref) : undefined;
      const source: Source = { kind: a.type === "undo" ? "undo" : "manual" };
      const change = {
        id: e?.id ?? randomUUID(),
        revision: (e?.revision ?? 0) + 1,
        source,
        at: Date.now(),
        protected: true,
      };
      if (a.type === "save")
        b.history.push({
          ...checked(a.draft),
          ...change,
          state: "active",
          reason: e ? "Edited" : "Added",
        });
      else if (e && a.type === "undo") {
        const prior = b.history.find(
          (h) => h.id === e.id && h.revision === e.revision - 1,
        );
        b.history.push({
          ...(prior ?? e),
          ...change,
          state: prior?.state ?? "deleted",
          reason: "Undid revision " + e.revision,
        });
      } else if (e && ["pause", "resume", "delete"].includes(a.type)) {
        const state =
          a.type === "pause"
            ? "paused"
            : a.type === "resume"
              ? "active"
              : "deleted";
        b.history.push({
          ...e,
          ...change,
          state,
          reason:
            state === "active"
              ? "Resumed"
              : state === "paused"
                ? "Paused"
                : "Deleted",
        });
      } else throw Error("Unknown memory change.");
    }
    this.write(key, b);
    return b;
  }
  chat(o: Audience, repo?: { identity: string; root: string }, id?: string) {
    const ps = this.projects
      .list(o)
      .filter((p) =>
        repo
          ? p.root === repo.root && p.identity === repo.identity
          : p.id === id,
      );
    return ps.length === 1 ? ps[0] : undefined;
  }
  task(t: Task) {
    return forTask(this.projects.list(t), t);
  }
  pull(o: Audience, k: PullKey) {
    return forPull(this.projects.list(o), k);
  }
  resolve(o: Audience, p?: Project, s?: Selection) {
    if (!s) return [];
    if (
      !p ||
      p.id !== s.project ||
      p.identity !== s.identity ||
      !Array.isArray(s.refs) ||
      s.refs.length > maxEntries
    )
      throw new MemoryChanged();
    const b = this.read(this.key(o, p));
    const entries = s.refs.map((r) => this.require(b, r));
    if (
      entries.some((e) => e.state !== "active") ||
      entries.reduce((n, e) => n + e.text.length, 0) > maxChars ||
      new Set(entries.map((e) => e.id)).size !== entries.length
    )
      throw new MemoryChanged();
    return guidance(entries);
  }
  turn(
    o: Audience,
    p: Project | undefined,
    s: Selection | undefined,
    input: string,
    source: Source,
  ) {
    const items = this.resolve(o, p, s);
    if (!p || !s) return;
    const key = this.key(o, p);
    const initial = this.read(key),
      turn = source.turn ?? randomUUID();
    const capture = initial.capture && !!input.trim();
    return {
      project: p.id,
      items,
      capture,
      verify: () => {
        try {
          this.resolve(o, p, s);
        } catch {
          throw new MemoryChanged();
        }
      },
      finish: (hint?: unknown) => {
        if (!capture) return;
        try {
          const d = extract(input, hint);
          if (!d) return;
          const b = this.read(this.key(o, p));
          if (
            !b.capture ||
            b.history.some(
              (e) =>
                e.source.turn === turn ||
                e.text.toLowerCase() === d.text.toLowerCase(),
            )
          )
            return;
          const candidates = latest(b).filter(
            (e) => e.state !== "deleted" && similar(e, d),
          );
          const prior = candidates[0];
          const update =
            prior &&
            candidates.length === 1 &&
            prior.state === "active" &&
            !prior.protected &&
            initial.history.some(
              (e) => e.id === prior.id && e.revision === prior.revision,
            ) &&
            /\b(instead|from now on|going forward|replace|now use|no longer)\b/i.test(
              d.text,
            );
          const conflict = !!prior && !update;
          b.history.push({
            ...checked(d),
            id: update ? prior.id : randomUUID(),
            revision: update ? prior.revision + 1 : 1,
            state: conflict ? "conflict" : "active",
            at: Date.now(),
            source: { ...source, turn },
            reason: conflict
              ? "Similar guidance exists. Review before using."
              : update
                ? "Updated from a correction"
                : "Saved from a developer instruction",
          });
          this.write(key, b);
        } catch {
          this.notify(
            "Could not save project memory. Your response is still available.",
          );
        }
      },
    };
  }
}
