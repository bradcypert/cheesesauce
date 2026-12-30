import { FixSession } from "./fixes";
import type { Tasks } from "../tasks/service";
import { Replies } from "./replies";
import { Publication } from "./publication";
import { RecentReviews } from "./recent";
import type { PublishRequest } from "./types";
import type { AgentProvider } from "../provider";
import { ReviewWork } from "./work";
import { randomUUID } from "node:crypto";
import path from "node:path";
import type { Audience } from "../workspace/model";
import type { journal } from "../workspace/journal";
import type { Task } from "../tasks/types";
import type { IsolatedChecks } from "../tasks/checks";
import { manifest, blob, permitted } from "../tasks/git";
import { family, serverFor, type Server } from "./language";
import { Index } from "./lsp";
import type { ReviewHost, Comparison, Snapshot } from "./host";
import type {
  Source,
  Request,
  Response,
  PullData,
  Position,
  Inspection,
} from "./types";

function local(t: Task, tree: string): Snapshot {
  let listing: ReturnType<typeof manifest> | undefined;
  const files = () => (listing ??= manifest(t, tree));
  return {
    async list() {
      return { paths: [...(await files()).keys()], limited: false };
    },
    async read(name) {
      const id = (await files()).get(name);
      if (!id) throw Error("File not in this revision.");
      return blob(t, id);
    },
  };
}
type Open = {
  fixes?: FixSession;
  publication?: Publication;
  replies?: Replies;
  parent?: string;
  work: ReviewWork;
  owner: string;
  store: Audience;
  host: ReviewHost;
  data: PullData;
  comparison: Comparison;
};
type Preview = {
  token: string;
  key: string;
  server?: Server;
  paths: string[];
  position: Position;
  limited: boolean;
};
type Active = { index?: Index; files: Map<string, string>; limited: boolean };
function inspectText(active: Active, p: Position): Inspection {
  const row = active.files.get(p.path)?.split("\n")[p.line - 1];
  const name =
    row &&
    Array.from(row.matchAll(/[\p{L}\p{N}_$]+/gu)).find(
      (m) => m.index <= p.column && p.column < m.index + m[0].length,
    )?.[0];
  if (!name) throw Error("Select a name in the approved source.");
  const hits: Inspection["hits"] = [];
  for (const [file, text] of active.files) {
    const lines = text.split("\n");
    for (let i = 0; i < lines.length && hits.length < 120; i++) {
      const column = lines[i].indexOf(name);
      if (column >= 0)
        hits.push({
          path: file,
          side: p.side,
          line: i + 1,
          column,
          text: lines[i].slice(0, 600),
          kind: "Text match",
        });
    }
  }
  return {
    hits,
    warning:
      "Text matches only · " +
      (active.limited ? "partial source · " : "") +
      active.files.size +
      " files searched.",
  };
}
export class Reading {
  readonly recent: RecentReviews;
  private open = new Map<string, Open>();
  private active = new Map<string, Active>();
  private preview?: Preview;
  private lookup?: { key: string; controller: AbortController };
  constructor(
    private hosts: Map<string, ReviewHost>,
    private tasks: () => Task[],
    private runner: Pick<IsolatedChecks, "run">,
    private temp: string,
    private book: ReturnType<typeof journal>,
    private discover = serverFor,
    private agents: AgentProvider[] = [],
    private authorized: (owner: Audience) => boolean = () => true,
    private fixTasks?: Tasks,
    private memories?: import("../memory/service").ProjectMemory,
  ) {
    this.recent = new RecentReviews(book, hosts);
  }
  close(key = "") {
    if (this.lookup?.key.startsWith(key)) this.lookup.controller.abort();
    if (this.preview?.key.startsWith(key)) this.preview = undefined;
    for (const [id, value] of this.active)
      if (id.startsWith(key)) {
        value.index?.close();
        this.active.delete(id);
      }
    if (!key) {
      for (const review of this.open.values()) {
        review.work.close();
        review.publication?.close();
        review.replies?.close();
      }
      this.open.clear();
    }
  }
  async handle(owner: Audience, req: Request): Promise<Response> {
    const actor = JSON.stringify([owner.provider, owner.account]);
    if (req.type === "resolvePull") {
      const api = this.hosts.get("github")?.authors;
      if (!api) throw Error("GitHub unavailable.");
      return { resolvedKey: await api.resolve(req.url) };
    }
    if (req.type === "open") {
      const k = req.key,
        host = this.hosts.get(k.host);
      if (!host) throw Error("Unknown review host.");
      const data = await host.open(k),
        ticket = randomUUID();
      const store = {
        provider: "review",
        account: JSON.stringify([
          actor,
          k.host,
          k.account,
          k.repositoryId,
          k.number,
        ]),
      };
      if (this.open.size >= 6) throw Error("Close other reviews and retry.");
      if (!data.mine) this.recent.remember(owner, data);
      const publication = new Publication(this.book, store, host, data, () =>
        this.authorized(owner),
      );
      const comparison = host.sources(data);
      const replies =
        data.mine && host.authors
          ? new Replies(
              data,
              host.authors,
              this.book,
              store,
              owner,
              this.agents,
              () => this.authorized(owner),
            )
          : undefined;
      const fixes =
        data.mine && host.authors && this.fixTasks
          ? new FixSession(
              data,
              host.authors,
              this.fixTasks,
              owner,
              () => this.open.has(ticket) && this.authorized(owner),
            )
          : undefined;
      this.open.set(ticket, {
        fixes,
        publication,
        replies,
        work: new ReviewWork(
          data,
          comparison,
          host,
          owner,
          this.agents,
          this.runner,
          this.temp,
          this.memories,
        ),
        owner: actor,
        store,
        host,
        data,
        comparison,
      });
      return {
        launch: {
          source: { kind: "pull", ticket },
          pull: data,
          publication: publication.status(),
          pendingReply: replies?.status(),
          linkedFix: fixes?.linked()?.id,
          fixComparison: fixes?.comparison(),
          memory: this.book.read(store),
        },
      };
    }
    const s: Source = req.source;
    const key = JSON.stringify([actor, s]) + "/";
    const controller = new AbortController();
    const { signal } = controller;
    if (
      req.type === "lookup" ||
      req.type === "enable" ||
      req.type === "preview"
    ) {
      this.lookup?.controller.abort();
      this.lookup = { key, controller };
    }
    let comparison: Comparison;
    if (s.kind === "pull") {
      const open = this.open.get(s.ticket);
      if (!open || open.owner !== actor) throw Error("Reopen this review.");
      if (req.type === "previewFix" || req.type === "startFix") {
        if (open.parent || !open.fixes)
          throw Error("Reopen your PR to plan a fix.");
        return open.fixes.handle(req);
      }
      if (
        req.type === "previewReply" ||
        req.type === "sendReply" ||
        req.type === "recoverReply" ||
        req.type === "suggestReply" ||
        req.type === "stopReply" ||
        req.type === "failedLog"
      ) {
        if (!open.replies) throw Error("Open your own pull request to reply.");
        return open.replies.handle(req);
      }
      if (req.type === "sinceReview") {
        const last = open.data.mine
          ? open.fixes?.comparison()?.from
          : open.publication?.status().baseline?.head;
        if (!last || !open.host.publication || this.open.size >= 6)
          throw Error("No earlier review available.");
        const data = await open.host.publication.since(open.data, last);
        if (!this.open.has(s.ticket)) throw Error("Review closed.");
        const ticket = randomUUID();
        this.open.set(ticket, {
          ...open,
          publication: undefined,
          replies: undefined,
          parent: s.ticket,
          data,
          comparison: open.host.sources(data),
        });
        return {
          launch: { pull: data, source: { kind: "pull", ticket }, memory: {} },
        };
      }
      if (
        [
          "previewReview",
          "submitReview",
          "cancelReview",
          "recoverReview",
          "visitReview",
          "markReviewed",
        ].includes(req.type)
      ) {
        if (!open.publication)
          throw Error("Return to the full comparison to submit.");
        return open.publication.handle(req as PublishRequest);
      }
      if (
        open.parent &&
        [
          "prepareQuestion",
          "prepareChecks",
          "confirmWork",
          "stopWork",
          "save",
        ].includes(req.type)
      )
        throw Error("This comparison is read-only.");
      if (
        req.type === "prepareChecks" ||
        req.type === "prepareQuestion" ||
        req.type === "confirmWork" ||
        req.type === "stopWork"
      )
        return open.work.handle(req);
      if (req.type === "save") {
        this.book.save(open.store, req.key, req.value);
        return {};
      }
      if (req.type === "close") {
        open.publication?.close();
        open.replies?.close();
        if (!open.parent) open.work.close();
        for (const [id, v] of this.open)
          if (v.parent === s.ticket) {
            this.open.delete(id);
            this.close(
              JSON.stringify([actor, { kind: "pull", ticket: id }]) + "/",
            );
          }
        this.open.delete(s.ticket);
        this.close(key);
        return {};
      }
      if (req.type === "cancel") {
        if (this.lookup?.key === key) this.lookup.controller.abort();
        return {};
      }
      if (
        req.type === "lookup" &&
        ![...this.active.keys()].some((id) => id.startsWith(key))
      )
        return {};
      try {
        await open.host.verify(open.data);
      } catch (e) {
        open.work.stop();
        this.close(key);
        throw e;
      }
      signal.throwIfAborted();
      if (!this.open.has(s.ticket)) throw Error("Review closed.");
      comparison = open.comparison;
    } else {
      const t = this.tasks().find(
        (t) =>
          !t.archived &&
          t.id === s.task &&
          t.account === owner.account &&
          t.provider === owner.provider,
      );
      const revisions = [
        ...(t?.review?.history.map((r) => r.revision.tree) ?? []),
        t?.revision?.tree,
      ];
      const valid =
        t &&
        revisions.some(
          (tree, i) =>
            tree &&
            s.head === tree &&
            (s.base ===
              (t.review?.history[i]?.base ?? t.feature?.start ?? t.base.sha) ||
              (i > 0 && s.base === revisions[i - 1])),
        );
      if (!t || !valid) throw Error("Reopen the local review.");
      if (req.type === "close") {
        this.close(key);
        return {};
      }
      if (req.type === "cancel") {
        if (this.lookup?.key === key) this.lookup.controller.abort();
        return {};
      }
      comparison = { old: local(t, s.base), next: local(t, s.head) };
    }
    if (req.type === "verify") return {};
    if (req.type === "read") {
      if (!permitted(req.path) || !["next", "old"].includes(req.side))
        throw Error("Invalid source.");
      return { text: await comparison[req.side].read(req.path) };
    }
    if (
      req.type !== "preview" &&
      req.type !== "enable" &&
      req.type !== "lookup"
    )
      throw Error("Unknown action.");
    const plan = this.preview;
    const p = req.type === "enable" ? plan?.position : req.position;
    if (
      !p ||
      !permitted(p.path) ||
      !["old", "next"].includes(p.side) ||
      !Number.isSafeInteger(p.line) ||
      p.line < 1 ||
      !Number.isSafeInteger(p.column) ||
      p.column < 0
    )
      throw Error("Select a source location.");
    const lang = family(p.path),
      snapshot = comparison[p.side],
      id = key + p.side + "/" + (lang || path.extname(p.path));
    if (req.type === "preview") {
      const { paths, limited } = await snapshot.list();
      if (!paths.includes(p.path))
        throw Error("This file is unavailable or excluded.");
      const dir = path.posix.dirname(p.path);
      const score = (f: string) =>
        f === p.path
          ? 0
          : f === "go.mod"
            ? 1
            : path.posix.dirname(f) === dir
              ? 2
              : 3;
      const eligible = paths
        .filter(
          (f) =>
            permitted(f) &&
            (lang
              ? family(f) === lang || (lang === "go" && f === "go.mod")
              : path.extname(f) === path.extname(p.path)),
        )
        .sort((a, b) => score(a) - score(b));
      signal.throwIfAborted();
      const server = await this.discover(lang);
      signal.throwIfAborted();
      const chosen = eligible.slice(0, s.kind === "pull" ? 80 : 300);
      const token = randomUUID();
      this.preview = {
        token,
        key,
        paths: chosen,
        position: p,
        server,
        limited: limited || chosen.length < eligible.length,
      };
      return {
        preview: {
          language: lang,
          paths: chosen,
          token,
          server: server
            ? [server.name, server.exe, server.modules]
                .filter(Boolean)
                .join(" · ")
            : "",
          limited: this.preview.limited,
          remote: s.kind === "pull",
          side: p.side,
        },
      };
    }
    if (req.type === "enable") {
      if (
        !plan ||
        plan.token !== req.token ||
        plan.key !== key ||
        this.preview !== plan
      )
        throw Error("Preview again before enabling.");
      this.preview = undefined;
      const files = new Map<string, string>();
      let bytes = 0,
        limited = plan.limited;
      const queue = plan.paths.slice();
      await Promise.all(
        Array.from({ length: 4 }, async () => {
          while (queue.length) {
            signal.throwIfAborted();
            const name = queue.shift()!;
            try {
              const text = await snapshot.read(name);
              bytes += Buffer.byteLength(text);
              if (bytes > 8000000) {
                limited = true;
                return;
              }
              files.set(name, text);
            } catch {
              limited = true;
            }
          }
        }),
      );
      signal.throwIfAborted();
      if (!files.has(p.path)) throw Error("Could not load the selected file.");
      this.active.get(id)?.index?.close();
      if (this.active.size >= 6) {
        const first = this.active.keys().next().value!;
        this.active.get(first)?.index?.close();
        this.active.delete(first);
      }
      this.active.set(id, {
        files,
        limited,
        index: plan.server
          ? new Index(this.runner, this.temp, lang, plan.server, files)
          : undefined,
      });
    }
    const active = this.active.get(id);
    if (!active) return {};
    if (!active.files.has(p.path))
      return {
        inspection: {
          hits: [],
          warning:
            "Outside the approved files. Preview this source to include it.",
        },
      };
    if (!active.index || active.index.stopped)
      return { inspection: inspectText(active, p) };
    try {
      const inspection = await active.index.inspect(p, signal);
      signal.throwIfAborted();
      if (active.limited)
        inspection.warning =
          "Partial source. Some files were skipped. " +
          (inspection.warning ?? "");
      return { inspection };
    } catch {
      signal.throwIfAborted();
      active.index.close();
      const fallback = inspectText(active, p);
      return {
        inspection: {
          ...fallback,
          warning: "Language server unavailable. " + fallback.warning,
        },
      };
    }
  }
}
