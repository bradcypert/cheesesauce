import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { AgentProvider } from "../provider";
import type { Audience } from "../workspace/model";
import type { Projects } from "../projects/service";
import type { Session } from "../shared";
import { repositoryIdentity } from "../explore/repository";
import type { Tasks } from "../tasks/service";
import {
  basis,
  blank,
  readiness,
  type Action,
  type Idea,
  type Preview,
  type Result,
  type Change,
  type Section,
} from "./model";
import { breakdown, change, discuss, inspectCode, scopes, text } from "./agent";

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
function apply(i: Idea, patch: Change, section?: Section) {
  const before = i.paper;
  const keys = Object.keys(patch).filter(
    (k) => !same(before[k as keyof Change], patch[k as keyof Change]),
  );
  if (section && keys.length)
    i.previous = {
      paper: before,
      planned: i.planned,
      split: i.split,
      fields: keys,
    };
  if (!section && keys.length) i.previous = undefined;
  i.paper = { ...before, ...patch };
  if (section === "plan" && keys.length) i.planned = basis(i.paper, "plan");
  if (section === "tasks" && patch.steps) i.split = basis(i.paper, "tasks");
}

export class Ideas {
  private previews = new Map<string, Preview>();
  private asking = new Set<string>();
  constructor(
    private db: DatabaseSync,
    private agents: AgentProvider[],
    private projects: Projects,
    private tasks: Tasks,
    private sessions: () => Session[],
  ) {
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS ideas (id TEXT PRIMARY KEY, owner TEXT NOT NULL, data TEXT NOT NULL)",
    );
  }
  private agent(o: Audience) {
    const p = this.agents.find(
      (a) => a.info().id === o.provider && a.info().active === o.account,
    );
    if (!o.account || !p) throw Error("Reconnect the original agent account.");
    return p;
  }
  private owner(o: Audience) {
    this.agent(o);
    return JSON.stringify([o.provider, o.account]);
  }
  private get(o: Audience, id: string, version?: number) {
    const data = this.db
      .prepare("SELECT data FROM ideas WHERE owner=? AND id=?")
      .get(this.owner(o), id)?.data;
    if (!data) throw Error("Reopen the idea with its original account.");
    const i: Idea = JSON.parse(String(data));
    if (version !== undefined && i.version !== version)
      throw Error("This idea changed. Reopen it to see the latest edits.");
    return i;
  }
  private linked(id: string) {
    return this.tasks.features.all().find((f) => f.source.idea === id);
  }
  private save(i: Idea) {
    if (this.linked(i.id))
      throw Error(
        "Implementation has started. Review progress in the feature.",
      );
    i.version++;
    i.updated = Date.now();
    this.db
      .prepare("INSERT OR REPLACE INTO ideas VALUES(?,?,?)")
      .run(i.id, this.owner(i), JSON.stringify(i));
    this.previews.delete(i.id);
    return { idea: i };
  }
  private async checkout(o: Audience, project: string, version: number) {
    const repo = await this.projects.checkout(o, project, version);
    const root = repo.root,
      base = repo.branches[0],
      identity = await repositoryIdentity(root);
    const setup = await this.projects.resolve({
      ...o,
      root,
      base,
      checkoutIdentity: identity,
    });
    if (!setup || setup.id !== project || setup.version !== version)
      throw Error("Review the latest project settings.");
    return { root, base, identity, setup };
  }
  async handle(o: Audience, a: Action): Promise<Result> {
    const agent = this.agent(o);
    if (a.type === "list") {
      const linked = new Set(
        this.tasks.features.all().map((f) => f.source.idea),
      );
      return {
        rows: this.db
          .prepare(
            "SELECT data FROM ideas WHERE owner=? ORDER BY json_extract(data,'$.updated') DESC",
          )
          .all(this.owner(o))
          .map((row) => {
            const i: Idea = JSON.parse(String(row.data));
            return {
              id: i.id,
              updated: i.updated,
              title: i.paper.title || "Untitled idea",
              project: i.project,
              stage: linked.has(i.id)
                ? "Implementation"
                : i.paper.steps.length
                  ? "Tasks"
                  : i.paper.approach
                    ? "Plan"
                    : "Brief",
            };
          }),
      };
    }
    if (a.type === "create") {
      const seed = text(a.text);
      if (!agent.info().models.some((m) => m.id === a.model))
        throw Error("Choose an available model.");
      const i: Idea = {
        id: randomUUID(),
        version: 0,
        updated: 0,
        account: o.account,
        provider: o.provider,
        model: a.model,
        project: a.project,
        paper: {
          ...blank(),
          title: seed.trim().split("\n")[0].slice(0, 90),
          goal: seed,
        },
        messages: [],
      };
      if (a.session) {
        const session = this.sessions().find(
          (s) =>
            s.id === a.session &&
            s.provider === o.provider &&
            s.account === o.account,
        );
        if (!session || !Array.isArray(a.messages) || a.messages.length > 12)
          throw Error("Choose up to 12 messages from this conversation.");
        i.session = session.id;
        for (const n of [...new Set(a.messages)].sort((a, b) => a - b)) {
          const m = session.messages[n];
          if (!Number.isSafeInteger(n) || !m || m.role === "notice")
            throw Error("Review the selected conversation.");
          i.messages.push({ role: m.role, text: text(m.text, 16000) });
        }
      }
      i.messages.push({ role: "user", text: seed });
      return this.save(i);
    }
    if (a.type === "open")
      return { idea: this.get(o, a.id), feature: this.linked(a.id)?.id };
    if (!Number.isSafeInteger(a.version))
      throw Error("Review the latest version.");
    const i = this.get(o, a.id, a.version);
    if (this.linked(i.id)) throw Error("This idea already has a feature.");
    switch (a.type) {
      case "edit":
        apply(i, change(a.patch));
        break;
      case "undo": {
        if (!i.previous) throw Error("There is no agent edit to undo.");
        const { paper, planned, split } = i.previous;
        Object.assign(i, { paper, planned, split, previous: undefined });
        break;
      }
      case "use":
        if (!i.pending) throw Error("Review the suggestion first.");
        apply(i, i.pending.patch, i.pending.section);
        i.pending = undefined;
        break;
      case "keep":
        i.pending = undefined;
        break;
      case "confirmPlan":
        i.planned = basis(i.paper, "plan");
        break;
      case "confirmTasks":
        breakdown(i);
        i.split = basis(i.paper, "tasks");
        break;
      case "ask": {
        if (i.pending || this.asking.has(i.id))
          throw Error("Finish the previous suggestion first.");
        if (
          a.section === "tasks" &&
          (!i.paper.approach.trim() ||
            !i.paper.success.trim() ||
            i.planned !== basis(i.paper, "plan"))
        )
          throw Error("Review the approach and success criteria first.");
        const instruction = text(a.text, 4000, true);
        this.asking.add(i.id);
        try {
          const answer = await discuss(agent, i, a.section, instruction);
          const latest = this.get(o, i.id);
          if (instruction.trim())
            latest.messages.push({ role: "user", text: instruction });
          latest.messages.push({ role: "assistant", text: answer.message });
          const conflict = !same(latest.paper, i.paper);
          const replace =
            a.section === "tasks"
              ? !!latest.paper.steps.length
              : a.section === "plan" && !!latest.paper.approach;
          if ((conflict || replace) && Object.keys(answer.patch).length)
            latest.pending = {
              patch: answer.patch,
              section: a.section,
              conflict,
            };
          else apply(latest, answer.patch, a.section);
          return this.save(latest);
        } finally {
          this.asking.delete(i.id);
        }
      }
      case "inspect":
      case "approve": {
        const problem = readiness(i);
        if (problem || this.asking.has(i.id))
          throw Error(problem || "Wait for the agent.");
        const plan = breakdown(i);
        if (a.type === "inspect") {
          const { root, base, setup } = await this.checkout(
            o,
            a.project,
            a.projectVersion,
          );
          const result = await inspectCode(agent, i, root, base, setup);
          this.get(o, i.id, i.version);
          const preview = {
            id: i.id,
            version: i.version,
            ticket: randomUUID(),
            base,
            project: setup,
            ...result,
          };
          this.previews.set(i.id, preview);
          return { preview };
        }
        const v = this.previews.get(i.id);
        if (!v || v.ticket !== a.ticket || v.version !== i.version)
          throw Error("Inspect the current plan and checkout again.");
        const reviewed = scopes(i, v.project, a.scopes);
        if (!same(reviewed, a.scopes))
          throw Error(
            "Keep the saved project checks and review the exact task scopes.",
          );
        const { root, base, identity, setup } = await this.checkout(
          i,
          v.project.id,
          v.project.version,
        );
        if (!same(base, v.base) || !same(setup, v.project))
          throw Error(
            "The branch or setup changed. Inspect the repository again.",
          );
        this.get(o, i.id, i.version);
        if (this.previews.get(i.id) !== v || this.asking.has(i.id))
          throw Error("Review the current batch.");
        const feature = this.tasks.features.fromIdea(
          i,
          root,
          base,
          identity,
          plan,
          setup,
          reviewed,
        );
        this.previews.delete(i.id);
        await this.tasks.advanceIdea(feature);
        return { feature };
      }
      default:
        throw Error("Unknown idea action.");
    }
    return this.save(i);
  }
}
