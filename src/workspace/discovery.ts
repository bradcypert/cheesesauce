import {
  pending,
  sameScope,
  type Identity,
  type Page,
  type Draft,
  type Scope,
} from "../issues/types";
import { RateLimited, Rejected, type Tracker } from "../issues/tracker";
import { scopeId, type Incoming, type SourceResult } from "./model";

const feedNames = {
  authored: "My PRs",
  assignments: "Assignments",
  reviews: "Review requests",
  teamReviews: "Team reviews",
};
export type Feed = keyof typeof feedNames;
export type IncomingPage = Page<Incoming> & {
  removed?: string[];
  denied?: boolean;
  throttled?: boolean;
};
export interface Source extends Pick<Tracker, "identity" | "project" | "info"> {
  readonly supportsAuthored?: boolean;
  readonly supportsTeamReviews?: boolean;
  incoming(feed: Feed, user: Identity, cursor?: string): Promise<IncomingPage>;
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
// Preserve earlier rows on transient failures, never after an access denial.
export class Discovery {
  private cache = new Map<string, SourceResult>();
  private generation = 0;
  private running?: Promise<SourceResult[]>;
  private scanningTeams = false;
  constructor(
    private sources: Source[],
    private drafts: () => Draft[],
  ) {}
  invalidate() {
    this.cache.clear();
    this.generation++;
    this.running = undefined;
  }
  discover(force: boolean, includeTeams = false): Promise<SourceResult[]> {
    if (this.running) {
      if (this.scanningTeams === includeTeams) return this.running;
      const generation = this.generation;
      return this.running.then(() =>
        generation === this.generation
          ? this.discover(force, includeTeams)
          : [],
      );
    }
    this.scanningTeams = includeTeams;
    const pending = this.collect(force, includeTeams).finally(() => {
      if (this.running === pending) this.running = undefined;
    });
    this.running = pending;
    return pending;
  }
  private async collect(
    force: boolean,
    includeTeams: boolean,
  ): Promise<SourceResult[]> {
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
            const requested: Feed[] = ["assignments", "reviews"];
            if (source.supportsAuthored) requested.push("authored");
            if (includeTeams && source.supportsTeamReviews)
              requested.push("teamReviews");
            const feeds = await Promise.all(
              requested.map(async (feed) => {
                const title = name + " · " + feedNames[feed];
                const prior = saved.find((s) => s.name === title);
                if (
                  feed !== "authored" &&
                  !force &&
                  prior?.checked &&
                  Date.now() - prior.checked < 180000 &&
                  !prior.warning &&
                  !prior.partial
                )
                  return prior;
                const result = await this.scan(
                  source,
                  user,
                  feed,
                  title,
                  prior,
                );
                if (feed === "reviews" && source.supportsTeamReviews)
                  result.supportsTeamReviews = true;
                return result;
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
    const removed = new Set<string>();
    let cursor: string | undefined,
      partial = false,
      throttled = false,
      denied = false;
    try {
      for (let page = 0; page < 3; page++) {
        const result = await source.incoming(feed, user, cursor);
        for (const id of result.removed ?? []) {
          removed.add(id);
          rows.delete(id);
        }
        for (const row of result.items)
          if (
            row.account === user.id &&
            !removed.has(row.id) &&
            !rows.has(row.id)
          )
            rows.set(row.id, row);
        throttled ||= !!result.throttled;
        partial ||= !!result.partial || throttled;
        denied ||= !!result.denied;
        cursor = result.next;
        if (!cursor || throttled) break;
      }
    } catch (e) {
      if (e instanceof RateLimited) throttled = true;
      else if (e instanceof Rejected)
        return {
          name,
          rows: [],
          warning: "Access unavailable. Check your account and permissions.",
        };
      partial = true;
    }
    if (partial && !denied && feed !== "authored")
      for (const row of prior?.rows ?? [])
        if (!rows.has(row.id) && !removed.has(row.id)) rows.set(row.id, row);
    return {
      name,
      owner: user.id,
      rows: [...rows.values()],
      checked: partial || denied ? prior?.checked : Date.now(),
      partial: partial || denied,
      limited: !!cursor && !partial && !denied,
      warning: denied
        ? "Some items could not be verified. Check repository access or try again later."
        : throttled
          ? "Rate limit reached. Earlier items may be stale. Try refreshing later."
          : partial
            ? feed === "authored"
              ? "Some pull requests could not be verified. Refresh to retry."
              : prior?.checked
                ? "Partial results. Earlier items may be stale."
                : "Incomplete response. Refresh to try again."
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
    // Bound concurrent requests without permanently hiding later projects.
    const projects = [...scopes.values()];
    for (let start = 0; start < projects.length; start += 4) {
      await Promise.all(
        projects.slice(start, start + 4).map(async (scope: Scope) => {
          try {
            const project = await source.project(scope.project.name);
            if (sameScope(scope, { ...scope, user, project }))
              allowed.add(scopeId(scope));
          } catch {
            /* Private drafts stay hidden until access is confirmed. */
          }
        }),
      );
    }
    return [
      {
        name: source.info.name + " · Drafts",
        owner: user.id,
        checked: Date.now(),
        partial: allowed.size !== scopes.size,
        warning:
          allowed.size !== scopes.size
            ? "Some draft projects could not be verified. Reconnect to see their drafts."
            : undefined,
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
