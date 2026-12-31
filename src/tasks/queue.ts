import { future, when, type Start } from "../schedules/time";
import { randomUUID, createHash } from "node:crypto";
import { repositoryIdentity, verifyRepository } from "../explore/repository";
import { describe } from "../session";
import { git } from "./git";
import type { TaskStore } from "./service";
import type { Task, TaskAction, QueueEntry, RunOptions } from "./types";

const digest = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
function approval(t: Task, policy: RunOptions, memory = t.queue?.memory) {
  return digest([
    t.id,
    t.provider,
    t.account,
    t.model,
    ...(memory ? [memory] : []),
    ...(t.executor ? [t.executor] : []),
    t.version,
    t.plan,
    ...(t.routine ? [t.routine] : []),
    t.base,
    t.root,
    t.checkoutIdentity,
    t.repositoryName,
    t.folder,
    t.branch,
    t.combined,
    t.feature,
    t.recipe,
    ...(t.project ? [t.project] : []),
    t.fix,
    t.delivery?.destination,
    t.delivery?.pull,
    t.delivery?.pushed,
    t.delivery?.branch,
    policy,
  ]);
}
export const coding = (t: Task) =>
  t.phase === "preparing" ||
  t.phase === "implementing" ||
  t.phase === "testing";
function conflict(t: Task, list: Task[]) {
  const files = new Set(t.plan.files.map((f) => f.normalize().toLowerCase()));
  const blockers = list.flatMap((other) => {
    if (other === t || !coding(other)) return [];
    const d = other.delivery;
    if (
      t.folder === other.folder ||
      (t.fix &&
        d?.destination?.repositoryId === t.fix.key.repositoryId &&
        (d.branch ?? other.branch) === t.delivery?.branch)
    ) {
      return [{ task: other, paths: [], exclusive: true }];
    }
    if (
      other.root !== t.root &&
      (!t.repositoryName || t.repositoryName !== other.repositoryName)
    )
      return [];
    const paths = other.plan.files.filter((f) =>
      files.has(f.normalize().toLowerCase()),
    );
    return paths.length ? [{ task: other, paths, exclusive: false }] : [];
  });
  if (!blockers.length) return;
  const exclusive = blockers.some((b) => b.exclusive);
  return {
    conflict: exclusive
      ? undefined
      : digest(blockers.map((b) => [b.task.id, b.task.run?.id, b.paths])),
    reason: blockers
      .map(
        ({ task, paths, exclusive }) =>
          (exclusive ? "Same worktree or PR branch as " : "Overlaps ") +
          (task.fix?.title ?? task.issue.title) +
          (paths.length ? " · " + paths.join(", ") : ""),
      )
      .join(" · "),
  };
}
async function tip(t: Task) {
  if (t.fix || t.sourceSession) return;
  const ref = t.base.name === "HEAD" ? "HEAD" : "refs/heads/" + t.base.name;
  return (
    await git(t.root, ["rev-parse", "--verify", ref + "^{commit}"])
  ).trim();
}
type Action = Extract<TaskAction, { type: "queue" }>;

// Only an approved, immutable plan can wait for automatic dispatch. Later
// review passes and resumes retain their interactive, revision-bound checks.
export class CodingQueue {
  private draining = false;
  private revision = 0;
  private suspended = false;
  private maximum: number;
  constructor(
    private store: TaskStore,
    private list: () => Task[],
    private notify: () => void,
    private verify: (t: Task) => Promise<void>,
    private start: (
      t: Task,
      policy: RunOptions,
      memory?: Task["memory"],
    ) => void,
    private now: () => number = Date.now,
  ) {
    this.maximum = store.limit?.() === 1 ? 1 : 2;
  }
  get limit() {
    return this.maximum;
  }
  get busy() {
    return this.draining;
  }
  ensureExclusive(t: Task, includeOverlap = false) {
    const block = conflict(t, this.list());
    if (block && (includeOverlap || !block.conflict))
      throw Error(block.reason + ". Wait for the other run to finish.");
  }
  get full() {
    return this.list().filter(coding).length >= this.limit;
  }
  private waiting() {
    return this.list()
      .filter(
        (t) =>
          t.phase === "queued" && t.queue && !t.queue.schedule && !t.queue.hold,
      )
      .sort((a, b) => a.queue!.order - b.queue!.order);
  }
  setLimit(n: number) {
    if (n !== 1 && n !== 2) throw Error("Choose one or two coding runs.");
    this.store.setLimit?.(n);
    this.maximum = n;
    this.notify();
    this.dispatch();
  }
  private save(t: Task, entry?: QueueEntry) {
    const next: Task = {
      ...t,
      phase: entry ? "queued" : t.combined ? "review" : "draft",
      queue: entry,
      scheduled: entry?.schedule ?? (entry ? t.scheduled : undefined),
      updated: Date.now(),
    };
    this.store.save(next);
    Object.assign(t, next);
    this.notify();
  }
  recover(t: Task) {
    if (t.phase !== "queued") return;
    if (!t.queue) {
      this.save(t);
      return;
    }
    if (!t.queue.hold && !t.queue.schedule)
      this.save(t, {
        ...t.queue,
        id: randomUUID(),
        hold: "restart",
        allowOverlap: undefined,
        reason: "Resume after restart",
      });
  }
  tick(now: number, missed: boolean) {
    if (this.suspended) return;
    let released = false;
    for (const t of this.list()) {
      const q = t.queue;
      if (!q?.schedule || q.hold || q.schedule.at > now) continue;
      if (missed)
        this.save(t, {
          ...q,
          id: randomUUID(),
          hold: "missed",
          reason: "Missed · " + when(q.schedule),
        });
      else {
        this.release(t, q);
        released = true;
      }
    }
    if (released) this.dispatch();
  }
  private release(t: Task, q: QueueEntry) {
    this.save(t, {
      ...q,
      id: randomUUID(),
      schedule: undefined,
      order: this.position("last"),
      since: this.now(),
      hold: undefined,
      reason: undefined,
    });
  }
  close() {
    this.suspended = true;
    this.revision++;
    for (const t of this.waiting()) this.recover(t);
  }
  open() {
    this.suspended = false;
  }
  async approve(
    t: Task,
    policy: RunOptions,
    queueIfBusy: boolean,
    memory?: Task["memory"],
    schedule?: Start,
  ) {
    if (this.suspended) throw Error("Reopen the desktop to start work.");
    const initial = schedule ? undefined : conflict(t, this.list());
    if (!schedule && !initial && !this.full && !this.waiting().length) {
      this.start(t, policy, memory);
      return;
    }
    if (!schedule && !initial && !queueIfBusy)
      throw Error(
        "All coding slots are busy. Review the plan again to queue it.",
      );
    const stamp = approval(t, policy, memory);
    const identity = t.checkoutIdentity ?? (await repositoryIdentity(t.root));
    const branchTip = await tip(t);
    if (
      this.suspended ||
      t.phase !== "draft" ||
      !this.list().includes(t) ||
      stamp !== approval(t, policy, memory)
    )
      throw Error("The task changed. Review the plan again.");
    const entry: QueueEntry = {
      id: randomUUID(),
      options: policy,
      order: this.position("last"),
      since: this.now(),
      schedule: schedule ? future(schedule, this.now()) : undefined,
      identity,
      tip: branchTip,
      approval: stamp,
      memory,
    };
    if (initial) Object.assign(entry, initial, { hold: "conflict" });
    this.save(t, entry);
    this.dispatch();
  }
  stageApproved(t: Task, policy: RunOptions, memory?: Task["memory"]) {
    if (this.suspended || !t.checkoutIdentity)
      throw Error("Reopen the project.");
    t.phase = "queued";
    t.queue = {
      id: randomUUID(),
      options: policy,
      order: this.position("last"),
      since: this.now(),
      identity: t.checkoutIdentity,
      tip: t.sourceSession ? undefined : t.base.sha,
      memory,
      approval: approval(t, policy, memory),
    };
  }
  private position(op: "first" | "last") {
    const order = this.list().flatMap((t) => (t.queue ? [t.queue.order] : []));
    return op === "first"
      ? Math.min(0, ...order) - 1
      : Math.max(0, ...order) + 1;
  }
  act(t: Task, a: Action) {
    const q = t.queue;
    if (!q || t.phase !== "queued" || q.id !== a.entry)
      throw Error("This queue entry changed. Check its current state.");
    const next = { ...q, id: randomUUID() };
    if (q.schedule && a.operation !== "remove") {
      if (a.operation === "now") this.release(t, q);
      else if (a.operation === "reschedule" && a.schedule)
        this.save(t, {
          ...next,
          hold: undefined,
          reason: undefined,
          schedule: future(a.schedule, this.now()),
        });
      else throw Error("Choose how to handle the scheduled start.");
      this.dispatch();
      return;
    }
    switch (a.operation) {
      case "remove":
        this.save(t);
        break;
      case "hold":
        if (q.hold) throw Error("Already held.");
        this.save(t, {
          ...next,
          hold: "manual",
          reason: "On hold · resume when ready",
        });
        break;
      case "resume":
      case "separate": {
        if (!q.hold || q.hold === "stale")
          throw Error("Dequeue and review this plan again.");
        if (
          a.operation === "separate" &&
          (!q.conflict || a.conflict !== q.conflict || q.hold !== "conflict")
        )
          throw Error("Review the overlapping files again.");
        this.save(t, {
          ...next,
          hold: undefined,
          reason: undefined,
          conflict: undefined,
          allowOverlap: a.operation === "separate" ? q.conflict : undefined,
        });
        break;
      }
      case "first":
      case "last":
        this.save(t, { ...next, order: this.position(a.operation) });
        break;
      default:
        throw Error("Unknown queue operation.");
    }
    this.dispatch();
  }
  dispatch() {
    this.revision++;
    if (this.suspended || this.draining || this.full || !this.waiting().length)
      return;
    this.draining = true;
    void this.drain().finally(() => {
      this.draining = false;
      this.dispatch();
    });
  }
  private async drain() {
    while (!this.suspended && !this.full) {
      const t = this.waiting()[0];
      if (!t) return;
      const q = t.queue!,
        sequence = this.revision;
      try {
        if (approval(t, q.options) !== q.approval)
          throw Error("The approved plan changed.");
        await verifyRepository({ root: t.root, identity: q.identity, info: t });
        if ((await tip(t)) !== q.tip) throw Error("The local branch moved.");
        await this.verify(t);
        if (
          this.suspended ||
          sequence !== this.revision ||
          this.full ||
          q !== t.queue ||
          !this.list().includes(t)
        )
          continue;
        if (approval(t, q.options) !== q.approval)
          throw Error("The approved plan changed.");
        const overlap = conflict(t, this.list());
        if (
          overlap &&
          (!overlap.conflict || overlap.conflict !== q.allowOverlap)
        ) {
          this.save(t, {
            ...q,
            ...overlap,
            id: randomUUID(),
            hold: "conflict",
          });
          continue;
        }
        this.start(t, q.options, q.memory);
      } catch (e) {
        if (q !== t.queue || this.suspended) continue;
        const held: QueueEntry = {
          ...q,
          id: randomUUID(),
          hold: "stale",
          reason:
            describe(e) +
            (t.combined
              ? " Dequeue and inspect the combined review."
              : " Dequeue and review the plan."),
        };
        try {
          this.save(t, held);
        } catch {
          // Never retry a dispatch automatically after storage fails. On disk the
          // previous entry is still queued and will be held on restart.
          t.queue = held;
          this.notify();
        }
      }
    }
  }
}
