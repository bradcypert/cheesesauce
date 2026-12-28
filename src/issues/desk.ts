import { randomUUID } from "node:crypto";
import type { AgentProvider } from "../provider";
import { describe } from "../session";
import type {
  DeskState,
  Draft,
  Issue,
  Reference,
  Requests,
  RequestName,
  Scope,
} from "./types";
import { sameScope, editable } from "./types";
import { Rejected, type Tracker } from "./tracker";
import { suggest, validate } from "./agent";

export type LocalState = { scope?: Scope; drafts: Draft[] };
export interface IssueStorage {
  read(): LocalState;
  write(data: LocalState): void;
}
function current(a: Issue, b: Issue) {
  return (
    [
      "id",
      "key",
      "version",
      "title",
      "body",
      "state",
      "labels",
      "assignees",
      "comments",
      "moreComments",
      "statusName",
    ] as const
  ).every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));
}
export class IssueDesk {
  private data: LocalState;
  private agent?: AbortController;
  private publishing = false;
  private configuring = false;
  private generation = 0;
  constructor(
    private trackers: Tracker[],
    private store: IssueStorage,
    private agents: AgentProvider[],
    private external: (url: string) => Promise<void>,
  ) {
    this.data = store.read();
    for (const d of this.data.drafts)
      if (d.status === "publishing") {
        d.status = "uncertain";
        d.note =
          "The app closed before confirmation. Check the tracker before taking further action.";
        d.revision++;
      }
    store.write(this.data);
  }
  close() {
    this.agent?.abort();
  }
  private tracker(id: string) {
    const t = this.trackers.find((t) => t.info.id === id);
    if (!t) throw Error("Unknown issue provider.");
    return t;
  }
  private async verifyAccess(scope: Scope) {
    const t = this.tracker(scope.provider);
    const [user, project] = await Promise.all([
      t.identity(),
      t.project(scope.project.name),
    ]);
    if (
      scope !== this.data.scope ||
      !sameScope(scope, { provider: t.info.id, user, project }) ||
      project.private !== scope.project.private ||
      project.visibility !== scope.project.visibility
    )
      throw Error(
        "Account, project or visibility changed. Reconnect and review your drafts.",
      );
    return project;
  }
  private async state(connected?: Scope): Promise<DeskState> {
    const scope = this.data.scope;
    const providers = this.trackers.map((t) => t.info);
    if (
      !scope ||
      (scope !== connected &&
        !(await this.verifyAccess(scope).catch(() => false)))
    )
      return { providers, drafts: [] };
    return {
      providers,
      scope,
      drafts: this.data.drafts.filter((d) => sameScope(d.scope, scope)),
    };
  }
  private find(ref: Reference) {
    const d = this.data.drafts.find(
      (d) => d.id === ref.id && sameScope(this.data.scope, d.scope),
    );
    if (!d || d.revision !== ref.revision)
      throw Error("The draft changed. Review it again.");
    return d;
  }
  private async destination(provider: string, name: string): Promise<Scope> {
    const tracker = this.tracker(provider);
    const [user, project] = await Promise.all([
      tracker.identity(),
      tracker.project(name),
    ]);
    return { provider, user, project };
  }
  async saveFromSession(
    id: string,
    scope: Scope,
    fields: { title: string; body: string },
    source: { session: string; message: number },
  ) {
    const generation = this.generation;
    const live = await this.destination(scope.provider, scope.project.name);
    if (
      this.configuring ||
      this.publishing ||
      generation !== this.generation ||
      !sameScope(scope, live) ||
      live.project.private !== scope.project.private ||
      live.project.visibility !== scope.project.visibility
    )
      throw Error("Check the current tracker account and destination again.");
    const prior = this.data.drafts.find((d) => d.id === id);
    if (prior) {
      if (
        !sameScope(prior.scope, live) ||
        prior.source?.session !== source.session
      )
        throw Error("Already saved in a different destination.");
      return;
    }
    this.save([{ proposal: { kind: "create", fields, source } }], live, id);
  }
  private save(
    items: Requests["save"][0]["items"],
    scope: Scope,
    sourceId?: string,
  ) {
    const updates = new Set<string>();
    const drafts = items.map(({ proposal, ref }): Draft => {
      if (
        !this.tracker(scope.provider).info.capabilities.includes(proposal.kind)
      )
        throw Error("Unsupported tracker action.");
      if (ref && !editable(this.find(ref)))
        throw Error("This change cannot be edited.");
      const { kind, fields, before, reason, source } = validate(proposal);
      if (source?.pull && before && kind === "comment") {
        const key = JSON.stringify([before.id, source.pull]);
        if (
          updates.has(key) ||
          this.data.drafts.some(
            (d) =>
              d.id !== ref?.id &&
              d.kind === "comment" &&
              d.before?.id === before.id &&
              d.source?.pull === source.pull &&
              sameScope(d.scope, scope),
          )
        )
          throw Error(
            "This PR update is already in Drafts or Activity. Check the existing entry.",
          );
        updates.add(key);
      }
      if (
        this.tracker(scope.provider).info.singleAssignee &&
        (fields.assignees?.length ?? 0) > 1
      )
        throw Error("Choose a single assignee for this tracker.");
      return {
        kind,
        fields,
        before,
        reason,
        source,
        id: ref?.id ?? sourceId ?? randomUUID(),
        revision: (ref?.revision ?? 0) + 1,
        status: "draft",
        scope,
        updated: Date.now(),
      };
    });
    const next = [
      ...drafts,
      ...this.data.drafts.filter((d) => !drafts.some((a) => d.id === a.id)),
    ];
    this.store.write({ ...this.data, drafts: next });
    this.data.drafts = next;
    return drafts;
  }
  private async publish(t: Tracker, scope: Scope, refs: Reference[]) {
    if (
      !refs.length ||
      refs.length > 30 ||
      new Set(refs.map((r) => r.id)).size !== refs.length
    )
      throw Error("Select up to 30 distinct changes.");
    const drafts = refs.map((r) => this.find(r));
    if (drafts.some((d) => !editable(d) || d.status === "conflict"))
      throw Error("Review the latest drafts before publishing.");
    this.publishing = true;
    try {
      const project = await this.verifyAccess(scope);
      for (const d of drafts) {
        let sent = false;
        try {
          validate(d);
          if (d.before) {
            const fresh = await t.get(project, d.before.key);
            if (!current(fresh, d.before)) {
              d.status = "conflict";
              d.note =
                "This issue changed since your draft. Review the latest version.";
              continue;
            }
          }
          d.status = "publishing";
          d.revision++;
          this.store.write(this.data);
          sent = true;
          const { display, url, warning } = await t.publish(project, {
            kind: d.kind,
            fields: d.fields,
            before: d.before,
          });
          d.status = "published";
          d.result = { display, url };
          d.note = warning;
        } catch (error) {
          const uncertain = sent && !(error instanceof Rejected);
          d.status = uncertain ? "uncertain" : "failed";
          d.note = uncertain
            ? "Delivery uncertain. Check the tracker and link the result before creating another draft."
            : describe(error);
        } finally {
          d.updated = Date.now();
          d.revision++;
          this.store.write(this.data);
        }
      }
      return drafts;
    } finally {
      this.publishing = false;
    }
  }
  async handle<K extends RequestName>(
    name: K,
    args: Requests[K][0],
    expected?: Scope,
  ): Promise<Requests[K][1]> {
    if (name === "state") return this.state();
    if (name === "stop") {
      this.close();
      return;
    }
    if (this.publishing) throw Error("Wait for publishing to finish.");
    if (this.configuring) throw Error("Wait for the account change to finish.");
    if (name === "configure") {
      const req = args as Requests["configure"][0],
        tracker = this.tracker(req.provider);
      if (!tracker.configure || this.agent)
        throw Error("Cannot change this connection right now.");
      this.configuring = true;
      try {
        await tracker.configure(req.key);
        this.generation++;
        if (this.data.scope?.provider === req.provider) {
          this.data.scope = undefined;
          this.store.write(this.data);
        }
        return this.state();
      } finally {
        this.configuring = false;
      }
    }
    if (name === "locate") {
      const { id, session } = args as Requests["locate"][0];
      const draft = this.data.drafts.find(
        (d) => d.id === id && d.source?.session === session,
      );
      if (!draft) throw Error("This draft is no longer available.");
      const { scope } = draft;
      return this.handle(
        "connect",
        { provider: scope.provider, project: scope.project.name },
        scope,
      );
    }
    if (name === "destination") {
      const { provider, project } = args as Requests["destination"][0];
      return this.destination(provider, project);
    }
    if (name === "projects") {
      const req = args as Requests["projects"][0],
        t = this.tracker(req.provider);
      const [user, projects] = await Promise.all([
        t.identity(),
        t.projects(req.cursor),
      ]);
      return { user, projects };
    }
    if (name === "connect") {
      const generation = this.generation;
      const req = args as Requests["connect"][0],
        t = this.tracker(req.provider);
      const [user, project] = await Promise.all([
        t.identity(),
        t.project(req.project),
      ]);
      if (
        req.link &&
        (req.link.provider !== t.info.id ||
          req.link.user !== user.id ||
          req.link.project !== project.id)
      )
        throw Error(
          "The linked tracker or account changed. Check project settings.",
        );
      if (
        req.issue &&
        (await t.get(project, req.issue.key)).id !== req.issue.id
      )
        throw Error("The issue moved or changed.");
      if (
        this.publishing ||
        this.agent ||
        this.configuring ||
        this.generation !== generation
      )
        throw Error("Finish the current operation before switching projects.");
      if (
        expected &&
        (!sameScope(expected, { provider: t.info.id, user, project }) ||
          project.private !== expected.project.private ||
          project.visibility !== expected.project.visibility)
      )
        throw Error("The tracker account or project changed.");
      this.data.scope = { provider: t.info.id, user, project };
      this.store.write(this.data);
      return this.state(this.data.scope);
    }
    const scope = this.data.scope;
    if (!scope || !sameScope(expected, scope))
      throw Error("Select the project again to continue.");
    const t = this.tracker(scope.provider),
      p = scope.project;
    if (["save", "restore", "discard", "link", "suggest"].includes(name)) {
      await this.verifyAccess(scope);
      if (this.publishing || this.configuring)
        throw Error("Wait for the current operation to finish.");
    }
    switch (name) {
      case "search":
        return t.search(p, args as Requests["search"][0]);
      case "detail":
        return t.get(p, (args as { key: string }).key);
      case "catalog":
        return t.catalog(p);
      case "comments": {
        const { key, cursor } = args as Requests["comments"][0];
        return t.comments(p, key, cursor);
      }
      case "open":
        if (typeof args !== "string" || !t.validUrl(args))
          throw Error("Invalid issue link.");
        return this.external(args);
      case "suggest": {
        if (this.agent) throw Error("An issue request is already running.");
        const req = args as Requests["suggest"][0],
          a = this.agents.find((a) => a.info().id === req.provider);
        if (!a) throw Error("Choose an agent.");
        this.agent = new AbortController();
        try {
          const result = await suggest(
            a,
            req,
            this.agent.signal,
            t.info.singleAssignee,
          );
          await this.verifyAccess(scope);
          return result;
        } finally {
          this.agent = undefined;
        }
      }
      case "save":
        return this.save((args as Requests["save"][0]).items, scope);
      case "restore": {
        const d = this.find(args as Reference);
        if (d.status !== "uncertain")
          throw Error("This change is already accounted for.");
        d.status = "draft";
        d.note = "You verified the earlier attempt did not go through.";
        d.revision++;
        this.store.write(this.data);
        return;
      }
      case "discard": {
        const d = this.find(args as Reference);
        if (!editable(d)) throw Error("This entry is already final.");
        this.data.drafts = this.data.drafts.filter((item) => item !== d);
        this.store.write(this.data);
        return;
      }
      case "link": {
        const { ref, key } = args as Requests["link"][0];
        const issue = await t.get(p, key);
        if (this.publishing || !sameScope(scope, this.data.scope))
          throw Error("Review the current destination.");
        const d = this.find(ref);
        if (!editable(d) && d.status !== "uncertain")
          throw Error("Entry already confirmed.");
        if (d.before && d.before.id !== issue.id)
          throw Error("Choose the original issue.");
        d.result = { display: issue.display, url: issue.url };
        d.status = "linked";
        d.note = "Linked locally. No changes sent.";
        d.revision++;
        this.store.write(this.data);
        return d;
      }
      case "publish":
        return this.publish(t, scope, args as Reference[]);
      default:
        throw Error("Unknown issue request.");
    }
  }
}
