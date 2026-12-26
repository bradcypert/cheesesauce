import type { Audience, Incoming, SourceResult } from "../workspace/model";
import type { journal } from "../workspace/journal";
import type { ReviewHost } from "./host";
import type { PullData, PullKey } from "./types";
import { replyDestination } from "./replies";
import { publicationState } from "./publication";

const id = (k: PullKey) =>
  JSON.stringify(["revisit", k.host, k.account, k.repositoryId, k.number]);
const url = (k: PullKey) =>
  "https://github.com/" + k.repository + "/pull/" + k.number;
export class RecentReviews {
  constructor(
    private book: ReturnType<typeof journal>,
    private hosts: Map<string, ReviewHost>,
  ) {}
  private tracked(owner: Audience) {
    const audience = {
      provider: "review-index",
      account: JSON.stringify([owner.provider, owner.account]),
    };
    const saved: { key: PullKey; head: string; base: string; at: number }[] =
      JSON.parse(this.book.read(audience).recent ?? "[]");
    return { audience, saved };
  }
  remember(owner: Audience, { key, head, base }: PullData) {
    const { audience, saved } = this.tracked(owner);
    const prior = saved.find((p) => id(p.key) === id(key));
    const recent = [
      {
        key,
        head: prior?.head ?? head,
        base: prior?.base ?? base,
        at: Date.now(),
      },
      ...saved.filter((p) => id(p.key) !== id(key)),
    ].slice(0, 12);
    this.book.save(audience, "recent", JSON.stringify(recent));
  }
  async revisit(owner: Audience, sources: SourceResult[]) {
    const result = sources.map((s) => ({
      ...s,
      rows: s.rows.map((r) => ({ ...r })),
    }));
    for (const row of result.flatMap((s) => s.rows)) {
      if (!row.authored || !row.scope) continue;
      const target = replyDestination({
        host: row.scope.provider,
        account: row.account,
        repository: row.project,
        repositoryId: row.scope.project.id,
        number: Number(row.display.split("#").at(-1)),
      });
      if (this.book.read(target).pending)
        row.authored = { ...row.authored, pendingReply: true };
    }
    const rows: Incoming[] = [];
    const { saved } = this.tracked(owner);
    for (let i = 0; i < saved.length; i += 3)
      await Promise.all(
        saved.slice(i, i + 3).map(async (entry) => {
          const k = entry.key,
            api = this.hosts.get(k.host)?.publication;
          if (
            !api ||
            !sources.some(
              (s) => s.owner === k.account && s.name.startsWith("GitHub · "),
            )
          )
            return;
          const matches = (r: Incoming) =>
            r.kind === "review" &&
            r.scope?.provider === k.host &&
            r.account === k.account &&
            r.url?.toLowerCase() === url(k).toLowerCase();
          try {
            const live = await api.status(k);
            const state = publicationState(this.book, k);
            const last = state.baseline ?? entry;
            const changed = last.head !== live.head || last.base !== live.base;
            const reason = state.pending
              ? "Review submission unconfirmed"
              : changed
                ? last.head !== live.head
                  ? "New commits to review"
                  : "Review base changed"
                : undefined;
            const current = result.flatMap((s) => s.rows).find(matches);
            const version =
              live.head + ":" + live.base + (state.pending ? ":pending" : "");
            if (current) {
              current.title = live.title;
              if (reason) {
                current.reason = reason + " · " + current.display;
                current.version = version;
                current.urgent = true;
              }
              return;
            }
            rows.push({
              id: id(k),
              provider: "GitHub",
              account: k.account,
              kind: "review",
              project: k.repository,
              title: live.title,
              display: "PR #" + k.number,
              version,
              updated: entry.at,
              reason: (reason ?? "Resume review") + " · PR #" + k.number,
              urgent: !!reason,
              resumed: true,
              url: url(k),
              scope: {
                provider: k.host,
                user: { id: k.account, name: live.login },
                project: {
                  id: k.repositoryId,
                  name: k.repository,
                  private: true,
                },
              },
            });
          } catch {
            // A fresher access check overrides a cached discovery entry.
            for (const feed of result)
              feed.rows = feed.rows.filter((r) => !matches(r));
          }
        }),
      );
    if (rows.length)
      result.push({
        name: "GitHub · Recent reviews",
        rows,
        checked: Date.now(),
      });
    return result;
  }
  async link(owner: Audience, item: string) {
    const entry = this.tracked(owner).saved.find((e) => id(e.key) === item);
    if (!entry) return;
    const k = entry.key,
      api = this.hosts.get(k.host)?.publication;
    if (!api) return;
    await api.status(k);
    return url(k);
  }
}
