import { randomUUID } from "node:crypto";
import { describe } from "../session";
import type { TaskStore } from "../tasks/service";
import type { Task } from "../tasks/types";
import type { Audience } from "../workspace/model";
import {
  blocker,
  type Routine,
  type Recipe,
  type Request,
  type Sample,
} from "./model";
import { calendar } from "./time";

type Prepared = { sample: Sample; task: Task };
export class Routines {
  private all = new Map<string, Routine>();
  private starting = new Set<string>();
  private epoch = 0;
  private previews = new Map<string, string>();
  constructor(
    private store: TaskStore,
    private active: (o: Audience) => boolean,
    private tasks: () => Task[],
    private prepare: (o: Audience, recipe: Recipe) => Promise<Prepared>,
    private enqueue: (task: Task, r: Routine) => void,
    private notify: (task?: Task) => void,
    private now: () => number,
  ) {
    for (const r of store.routines?.() ?? []) this.all.set(r.id, r);
  }
  list() {
    return [...this.all.values()].filter((r) => this.active(r));
  }
  suspend() {
    this.epoch++;
    this.previews.clear();
  }
  private save(r: Routine, task?: Task) {
    if (!this.store.saveRoutine) throw Error("Schedule storage unavailable.");
    this.store.saveRoutine(r.id, r, task);
    this.all.set(r.id, r);
    this.notify(task);
  }
  private current(owner: Audience, target: { id: string; token: string }) {
    const r = this.all.get(target.id);
    if (
      !r ||
      r.provider !== owner.provider ||
      r.account !== owner.account ||
      r.token !== target.token ||
      !this.active(owner)
    )
      throw Error("Schedule changed. Review the latest dates.");
    return r;
  }
  async handle(
    owner: Audience,
    a: Request,
    stillAllowed?: () => boolean,
  ): Promise<Sample | undefined> {
    if (!this.active(owner)) throw Error("Reconnect the workspace account.");
    if (a.op === "preview" || a.op === "enable") {
      const epoch = this.epoch;
      const { sample } = await this.prepare(owner, a.recipe);
      if (!this.active(owner) || epoch !== this.epoch)
        throw Error("Workspace changed.");
      if (a.op === "preview") {
        const ticket = randomUUID();
        if (this.previews.size >= 32)
          this.previews.delete(this.previews.keys().next().value!);
        this.previews.set(ticket, sample.stamp);
        return { ...sample, stamp: ticket };
      }
      if (sample.stamp !== this.previews.get(a.stamp))
        throw Error("Permissions changed. Preview again.");
      const prior = a.edit ? this.current(owner, a.edit) : undefined;
      if (prior && prior.recipe.project !== sample.recipe.project)
        throw Error("Choose the original project.");
      this.previews.delete(a.stamp);
      this.save({
        ...sample,
        provider: owner.provider,
        account: owner.account,
        id: prior?.id ?? randomUUID(),
        revision: (prior?.revision ?? 0) + 1,
        token: randomUUID(),
        next: calendar(sample.recipe)(this.now()),
      });
      return;
    }
    const r = this.current(owner, a);
    const changed = { ...r, token: randomUUID() };
    const next = calendar(r.recipe);
    switch (a.op) {
      case "remove":
        if (!this.store.saveRoutine)
          throw Error("Schedule storage unavailable.");
        this.store.saveRoutine(r.id);
        this.all.delete(r.id);
        this.notify();
        break;
      case "pause":
        this.save({ ...changed, paused: true });
        break;
      case "resume":
        this.save({ ...changed, paused: false, next: next(this.now()) });
        break;
      case "skip":
        this.save({
          ...changed,
          missed: undefined,
          next: r.missed ? r.next : next(r.next.at),
        });
        break;
      case "run":
        await this.launch(r, false, stillAllowed);
        break;
      default:
        throw Error("Unknown schedule action.");
    }
  }
  async tick(now: number, missed: boolean, previous: number) {
    await Promise.all(
      this.list().map(async (r) => {
        if (r.paused || r.next.at > now || this.starting.has(r.id)) return;
        const next = calendar(r.recipe);
        if (
          !missed &&
          r.next.at > previous &&
          !r.next.skipped &&
          !r.missed &&
          !blocker(r, this.tasks()) &&
          next(r.next.at).at > now
        ) {
          await this.launch(r, true);
          return;
        }
        let due = r.next,
          count = r.missed?.count ?? 0,
          at = due.at;
        while (due.at <= now) {
          at = due.at;
          count++;
          due = next(at);
        }
        const reason =
          r.missed?.reason ??
          (r.next.skipped
            ? "Clock change skipped this local time."
            : missed || r.next.at <= previous
              ? "Cheesesauce was away."
              : "Previous run needs attention.");
        this.save({
          ...r,
          token: randomUUID(),
          next: due,
          missed: {
            first: r.missed ? r.missed.first : r.next.at,
            at,
            count,
            reason,
          },
        });
      }),
    );
  }
  private async launch(r: Routine, due: boolean, stillAllowed?: () => boolean) {
    if (this.starting.has(r.id) || blocker(r, this.tasks()))
      throw Error("Finish reviewing the previous run first.");
    const epoch = this.epoch,
      now = this.now();
    const at = due ? r.next.at : (r.missed?.at ?? now);
    const next = due ? calendar(r.recipe)(at) : r.next;
    this.starting.add(r.id);
    try {
      // Only read local state before the transaction. If interrupted here,
      // the old due date becomes a missed start on return.
      const { sample, task } = await this.prepare(r, r.recipe);
      if (
        (stillAllowed && !stillAllowed()) ||
        epoch !== this.epoch ||
        this.all.get(r.id) !== r ||
        !this.active(r)
      )
        throw Error("Schedule or workspace changed.");
      if (sample.stamp !== r.stamp)
        throw Error(
          "Project setup changed. Edit and approve the routine again.",
        );
      if (blocker(r, this.tasks())) throw Error("Previous run needs review.");
      task.routine = {
        id: r.id,
        revision: r.revision,
        at,
        manual: !due && !r.missed,
      };
      task.scheduled = { at, zone: r.recipe.zone };
      this.enqueue(task, r);
      // The task (including immutable approval and occurrence key) and
      // the advanced cursor become durable together, before queue dispatch.
      this.save(
        {
          ...r,
          token: randomUUID(),
          next,
          missed: undefined,
          sha: task.base.sha,
        },
        task,
      );
    } catch (e) {
      if (
        (!stillAllowed || stillAllowed()) &&
        this.all.get(r.id) === r &&
        this.active(r) &&
        epoch === this.epoch
      )
        this.save({
          ...r,
          token: randomUUID(),
          next,
          missed: {
            first: r.missed ? r.missed.first : at,
            at,
            count: r.missed?.count ?? 1,
            reason: describe(e),
          },
        });
      if (!due) throw e;
    } finally {
      this.starting.delete(r.id);
    }
  }
}
