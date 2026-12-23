import path from "node:path";
import { randomUUID } from "node:crypto";
import type { AgentProvider } from "../provider";
import type { Issue, Scope } from "../issues/types";
import { describe } from "../session";
import { validate, work } from "./agent";
import { inspect, createWorkspace, snapshot } from "./git";
import type { CheckRunner } from "./checks";
import {
  runningTask,
  type Repository,
  type Task,
  type TaskAction,
  type Result,
} from "./types";

export interface TaskStore {
  list(): Task[];
  save(t: Task): void;
}
export class Tasks {
  private tasks: Task[];
  private chosen?: Repository;
  private runs = new Map<string, AbortController>();
  constructor(
    private store: TaskStore,
    private agents: AgentProvider[],
    private root: string,
    private runner: CheckRunner,
    private issue: (scope: Scope, key: string) => Promise<Issue>,
    private notify: () => void,
  ) {
    this.tasks = store.list();
    for (const t of this.tasks) {
      if (!runningTask(t.phase)) continue;
      t.error = "Interrupted when the app closed. No actions were replayed.";
      for (const c of t.checks)
        if (c.status === "running") c.status = "cancelled";
      t.phase = t.approved ? "review" : "draft";
      store.save(t);
    }
  }
  async recover() {
    for (const t of this.tasks.filter((t) => t.phase === "review"))
      await this.capture(t);
  }
  close() {
    for (const ctrl of this.runs.values()) ctrl.abort();
  }
  get busy() {
    return this.runs.size > 0;
  }
  list() {
    return this.tasks
      .filter((t) =>
        this.agents.some(
          (p) => p.info().id === t.provider && p.info().active === t.account,
        ),
      )
      .sort((a, b) => b.updated - a.updated);
  }
  private persist(t: Task) {
    this.store.save(t);
    this.notify();
  }
  private agent(t: Task) {
    const p = this.agents.find(
      (p) => p.info().id === t.provider && p.info().active === t.account,
    );
    if (
      !p ||
      !p.info().capabilities.readOnly ||
      !p.info().models.some((m) => m.id === t.model)
    )
      throw Error("Reconnect the original agent account and model.");
    return p;
  }
  async choose(folder: string) {
    this.chosen = await inspect(folder);
    return this.chosen;
  }
  private async capture(t: Task) {
    try {
      const next = await snapshot(t);
      if (t.revision && t.revision.tree !== next.tree) {
        t.reviewedSnapshot ??= t.revision;
        t.changed = true;
      }
      t.revision = next;
    } catch (e) {
      t.changed = true;
      t.error = [t.error, describe(e)].filter(Boolean).join("\n").slice(-2000);
    }
    this.persist(t);
  }
  async handle(
    a: TaskAction,
    open?: (folder: string) => Promise<string>,
  ): Promise<Result> {
    if (a.type === "start") {
      const repo = this.chosen;
      const base = repo?.branches.find(
        (b) => b.name === a.base.name && b.sha === a.base.sha,
      );
      if (!repo || repo.ticket !== a.ticket || !base)
        throw Error("Choose the starting repository and branch again.");
      const account = this.agents
        .find((p) => p.info().id === a.provider)
        ?.info().active;
      if (!account) throw Error("Connect an agent first.");
      const issue = await this.issue(a.scope, a.key);
      const id = randomUUID();
      const t: Task = {
        id,
        issue,
        scope: a.scope,
        root: repo.root,
        base,
        provider: a.provider,
        model: a.model,
        account,
        branch: "cheesesauce/" + id.slice(0, 12),
        folder: path.join(this.root, id),
        phase: "draft",
        version: 0,
        plan: { body: "", files: [], checks: [] },
        events: [],
        messages: [],
        checks: [],
        updated: Date.now(),
      };
      this.agent(t);
      this.tasks.unshift(t);
      this.begin(
        t,
        false,
        a.instruction ||
          "Inspect the repository and propose a plan for this issue.",
      );
      return { tasks: this.list(), id };
    }
    if (!("id" in a)) return { tasks: this.list() };
    const t = this.list().find((t) => t.id === a.id);
    if (!t) throw Error("This task is unavailable for the current account.");
    if (a.type === "stop") {
      this.runs.get(t.id)?.abort();
    } else if (a.type === "open") {
      if (!t.approved || !open) throw Error("No worktree yet.");
      const error = await open(t.folder);
      if (error) throw Error(error);
    } else if (a.type === "refresh") {
      if (t.phase !== "review" || this.runs.has(t.id))
        throw Error("Wait for the run to finish.");
      await this.capture(t);
    } else if ("version" in a) {
      if (t.phase !== "draft" || this.runs.has(t.id) || a.version !== t.version)
        throw Error("The plan changed. Review the latest version.");
      const plan = validate(a.plan);
      if (a.type === "approve") {
        if (!t.version || !plan.body.trim() || !plan.files.length)
          throw Error("Specify the plan and files before approval.");
        if (JSON.stringify(plan) !== JSON.stringify(t.plan))
          throw Error(
            "Save the edited plan and review its new version before approving.",
          );
        this.begin(t, true);
      } else if (a.type === "save" || a.type === "discuss") {
        if (a.type === "discuss") this.agent(t);
        if (JSON.stringify(plan) !== JSON.stringify(t.plan)) {
          t.plan = plan;
          t.version++;
          t.updated = Date.now();
          this.persist(t);
        }
        if (a.type === "discuss" && a.instruction?.trim())
          this.begin(t, false, a.instruction.trim());
      }
    }
    return { tasks: this.list() };
  }
  private begin(t: Task, implement: boolean, instruction?: string) {
    const p = this.agent(t);
    if (implement) {
      t.approved = t.version;
      t.checks = t.plan.checks.map((command) => ({
        command,
        status: "skipped",
        output: "",
      }));
    }
    t.phase = implement ? "implementing" : "planning";
    t.error = undefined;
    t.updated = Date.now();
    if (instruction) t.messages.push({ role: "user", text: instruction });
    const ctrl = new AbortController();
    this.runs.set(t.id, ctrl);
    this.persist(t);
    void this.run(t, p, ctrl.signal, implement);
  }
  private async run(
    t: Task,
    p: AgentProvider,
    signal: AbortSignal,
    implement: boolean,
  ) {
    const log = (line: string) => {
      t.events.push(line);
      this.persist(t);
    };
    try {
      if (implement) {
        log("Creating " + t.branch + " at " + t.base.sha.slice(0, 10));
        await createWorkspace(t);
        signal.throwIfAborted();
        if (t.plan.checks.length) {
          log("Verifying test isolation");
          await this.runner.run(t.folder, "", signal, () => {});
        }
      }
      await work(t, p, signal, log, implement);
      signal.throwIfAborted();
      if (!implement) {
        t.version++;
        return;
      }
      t.phase = "testing";
      this.persist(t);
      const before = await snapshot(t);
      t.revision = before;
      for (const check of t.checks) {
        signal.throwIfAborted();
        check.status = "running";
        log("$ " + check.command);
        try {
          const outcome = await this.runner.run(
            t.folder,
            check.command,
            signal,
            (chunk) => {
              check.output = (check.output + chunk).slice(-64000);
              this.notify();
            },
          );
          Object.assign(check, outcome);
        } catch (e) {
          check.status = signal.aborted ? "cancelled" : "failed";
          check.output += "\n" + describe(e);
        }
        this.persist(t);
        signal.throwIfAborted();
      }
    } catch (e) {
      t.error = signal.aborted
        ? implement
          ? "Stopped. Partial work is preserved."
          : "Planning stopped."
        : describe(e);
    } finally {
      t.phase = implement ? "review" : "draft";
      t.updated = Date.now();
      if (implement) await this.capture(t);
      this.runs.delete(t.id);
      this.persist(t);
    }
  }
}
