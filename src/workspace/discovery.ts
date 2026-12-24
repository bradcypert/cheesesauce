import {
  pending,
  sameScope,
  type Identity,
  type Page,
  type Draft,
  type Scope,
} from "../issues/types";
import { Rejected, type Tracker } from "../issues/tracker";
import { scopeId, type Incoming, type SourceResult } from "./model";

export type Feed = "assignments" | "reviews";
export interface Source extends Pick<Tracker, "identity" | "project" | "info"> {
  incoming(
    feed: Feed,
    user: Identity,
    cursor?: string,
  ): Promise<Page<Incoming> & { partial?: boolean }>;
}
export function incomingId(
  provider: string,
  account: string,
  kind: string,
  id: string,
) {
  return JSON.stringify([provider, account, kind, id]);
}
export function draftRow(d: Draft, name: string): Incoming {
  const { scope } = d,
    account = scope.user.id;
  return {
    id: incomingId(scope.provider, account, "draft", d.id),
    draftId: d.id,
    provider: name,
    account,
    scope,
    project: scope.project.title ?? scope.project.name,
    display: d.before?.display ?? "New issue",
    kind: "draft",
    updated: d.updated,
    version: String(d.revision),
    title: d.fields.title || d.before?.title || "New issue",
    reason:
      d.status === "draft" ? "Saved issue draft" : "Issue draft · " + d.status,
    urgent: d.status !== "draft",
  };
}
// Cache only in the desktop process. Every scan rechecks the tracker identity.
// A partial result can add evidence but cannot withdraw earlier requests.
export class Discovery {
  private cache = new Map<string, SourceResult>();
  private generation = 0;
  private running?: Promise<SourceResult[]>;
  constructor(
    private sources: Source[],
    private drafts: () => Draft[],
  ) {}
  invalidate() {
    this.cache.clear();
    this.generation++;
    this.running = undefined;
  }
  discover(force: boolean) {
    if (this.running) return this.running;
    const pending = this.collect(force).finally(() => {
      if (this.running === pending) this.running = undefined;
    });
    this.running = pending;
    return pending;
  }
  private async collect(force: boolean): Promise<SourceResult[]> {
    const generation = this.generation;
    const result = (
      await Promise.all(
        this.sources.map(async (source) => {
          const { name, apiKey } = source.info;
          const previous = [...this.cache.values()].filter((s) =>
            s.name.startsWith(name + " · "),
          );
          const unavailable = (warning: string) => [
            { name: name + " · Connection", rows: [], warning },
          ];
          if (apiKey && !apiKey.configured) return [];
          try {
            const user = await source.identity();
            const saved = previous.filter((s) => s.owner === user.id);
            const feeds = await Promise.all(
              (["assignments", "reviews"] as const).map(async (feed) => {
                const title =
                  name +
                  " · " +
                  (feed === "reviews" ? "Review requests" : "Assignments");
                const prior = saved.find((s) => s.name === title);
                if (
                  !force &&
                  prior?.checked &&
                  Date.now() - prior.checked < 180000 &&
                  !prior.warning &&
                  !prior.partial
                )
                  return prior;
                return this.scan(source, user, feed, title, prior);
              }),
            );
            const drafts = await this.authorizedDrafts(source, user);
            if ((await source.identity()).id !== user.id)
              return unavailable("Account changed. Refresh to reconnect.");
            return [...feeds, ...drafts];
          } catch {
            return unavailable(
              "Identity unavailable. Check your connection or sign in through Issues.",
            );
          }
        }),
      )
    ).flat();
    if (generation !== this.generation) return [];
    this.cache = new Map(result.map((s) => [s.name, s]));
    return result;
  }
  private async scan(
    source: Source,
    user: Identity,
    feed: Feed,
    name: string,
    prior?: SourceResult,
  ): Promise<SourceResult> {
    const rows = new Map<string, Incoming>();
    let cursor: string | undefined,
      partial = false;
    try {
      for (let page = 0; page < 3; page++) {
        const result = await source.incoming(feed, user, cursor);
        for (const row of result.items)
          if (row.account === user.id && !rows.has(row.id))
            rows.set(row.id, row);
        partial ||= !!result.partial;
        cursor = result.next;
        if (!cursor) break;
      }
      partial ||= !!cursor;
    } catch (e) {
      if (e instanceof Rejected)
        return {
          name,
          rows: [],
          warning: "Access unavailable. Check permissions or rate limits.",
        };
      partial = true;
    }
    if (partial)
      for (const row of prior?.rows ?? [])
        if (!rows.has(row.id)) rows.set(row.id, row);
    return {
      name,
      owner: user.id,
      rows: [...rows.values()],
      checked: partial ? prior?.checked : Date.now(),
      partial,
      warning: partial
        ? "Partial results. Earlier items may be stale."
        : undefined,
    };
  }
  private async authorizedDrafts(
    source: Source,
    user: Identity,
  ): Promise<SourceResult[]> {
    const drafts = this.drafts().filter(
      (d) =>
        pending(d) &&
        d.scope.provider === source.info.id &&
        d.scope.user.id === user.id,
    );
    if (!drafts.length) return [];
    const scopes = new Map(drafts.map((d) => [scopeId(d.scope), d.scope]));
    const allowed = new Set<string>();
    await Promise.all(
      [...scopes.values()].slice(0, 20).map(async (scope: Scope) => {
        try {
          const project = await source.project(scope.project.name);
          if (sameScope(scope, { ...scope, user, project }))
            allowed.add(scopeId(scope));
        } catch {
          /* Private drafts stay hidden until access is confirmed. */
        }
      }),
    );
    return [
      {
        name: source.info.name + " · Drafts",
        owner: user.id,
        checked: Date.now(),
        partial: allowed.size !== scopes.size,
        rows: drafts
          .filter((d) => allowed.has(scopeId(d.scope)))
          .map((d) => draftRow(d, source.info.name)),
      },
    ];
  }
  async url(id: string) {
    const row = [...this.cache.values()]
      .flatMap((s) => s.rows)
      .find((r) => r.id === id);
    const source = this.sources.find((s) => s.info.name === row?.provider);
    if (
      !row?.url ||
      !source ||
      !/^https:\/\/(?:github\.com\/[\w-]+\/[\w.-]+\/pull\/[1-9]\d*|linear\.app\/[\w-]+\/inbox)$/.test(
        row.url,
      )
    )
      throw Error("Unavailable request");
    if (
      (await source.identity()).id !== row.account ||
      ![...this.cache.values()].some((s) => s.rows.includes(row))
    )
      throw Error("Account changed");
    return row.url;
  }
}
