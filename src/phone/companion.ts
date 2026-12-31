import { randomUUID } from "node:crypto";
import type { Project } from "../projects/model";
import type { Tasks } from "../tasks/service";
import { assigned, type Task, type TaskAction } from "../tasks/types";
import type { Audience } from "../workspace/model";
import { belongsTo } from "../workspace/projects";
import { describeTask, explain, routineReport, taskReport } from "./reports";
import type { Decision, RemoteTask, Report } from "./types";

type Source = Audience & { project: Project };
type Grant = Source & {
  key: string;
  shared: boolean;
  ids: Map<string, string>;
};
type Target = {
  key: string;
  stamp: string;
  report: Omit<Report, "ticket" | "key">;
  command: (d: Decision) => TaskAction;
};
const owner = (a: Audience, b: Audience) =>
  a.provider === b.provider && a.account === b.account;
const changed = "Work or access changed. Review the latest report.";
const pending = "Checking with desktop…";
function id(g: Grant, local: string) {
  const key = g.ids.get(local) ?? randomUUID();
  g.ids.set(local, key);
  return key;
}
function taskKey(g: Grant, t: Task) {
  // Follow a scheduled occurrence into the queue and its first run. A
  // replacement run gets a fresh key so a draft can never switch targets.
  const queue = "queue/" + t.id;
  const run = t.run && "task/" + t.id + "/" + t.run.id;
  if (run && g.ids.has(run)) return g.ids.get(run)!;
  const occurrence =
    t.routine && !t.routine.manual && !t.pastRuns?.length
      ? "routine/" + t.routine.id + "/" + t.routine.at
      : undefined;
  const key =
    g.ids.get(queue) ??
    (occurrence ? g.ids.get(occurrence) : undefined) ??
    randomUUID();
  if (occurrence) g.ids.delete(occurrence);
  if (run) g.ids.delete(queue);
  g.ids.set(run ?? queue, key);
  return key;
}
function command(t: Task, d: Decision): TaskAction {
  if (d.op === "run" || d.op === "skip")
    return {
      type: "queue",
      id: t.id,
      entry: t.queue!.id,
      operation: d.op === "run" ? "now" : "remove",
    };
  return {
    type: d.op,
    id: t.id,
    run: t.run!.id,
    instruction: d.op === "steer" ? d.instruction : undefined,
  };
}

// One companion per pairing. A ticket represents exactly one displayed
// checkpoint. Losing the response never requires replaying the mutation.
export class Companion {
  private grants = new Map<string, Grant>();
  private issued?: { ticket: string; key: string; stamp: string };
  private receipts = new Map<string, string>();
  private busy = false;
  constructor(
    private tasks: Pick<Tasks, "list" | "remoteStatus" | "handle"> & {
      routines: Pick<Tasks["routines"], "list">;
    },
    private sources: () => Source[],
  ) {}
  private refresh() {
    const next = new Map<string, Grant>();
    for (const s of this.sources()) {
      const p = s.project;
      const fingerprint = JSON.stringify([
        s.provider,
        s.account,
        p.id,
        p.root,
        p.identity,
        p.origin,
        p.version,
      ]);
      const old = this.grants.get(fingerprint);
      next.set(fingerprint, {
        ...s,
        key: old?.key ?? randomUUID(),
        shared: old?.shared ?? false,
        ids: old?.ids ?? new Map(),
      });
    }
    this.grants = next;
    return [...next.values()];
  }
  projects() {
    return this.refresh().map(({ key, shared, project, provider }) => ({
      key,
      shared,
      name: project.name,
      provider,
    }));
  }
  share(key: string, shared: boolean) {
    const g = this.refresh().find((g) => g.key === key);
    if (!g || typeof shared !== "boolean")
      throw Error("Reopen Phone control and select a current project.");
    g.shared = shared;
    if (!shared) g.ids.clear();
  }
  private collect(selected?: string) {
    const grants = this.refresh().filter((g) => g.shared);
    const list = this.tasks.list(),
      routines = this.tasks.routines.list();
    const waiting = list
      .filter((t) => t.queue && !t.queue.hold && !t.queue.schedule)
      .sort((a, b) => a.queue!.order - b.queue!.order);
    let target: Target | undefined;
    const rows = this.tasks.remoteStatus((t, row) => {
      const g = grants.find((g) => owner(g, t) && belongsTo(g.project, t));
      if (!g || (!t.queue && !t.run && !t.approved && !t.routine)) return;
      const key = taskKey(g, t);
      const schedule = routines.find(
        (r) =>
          owner(r, t) &&
          r.id === t.routine?.id &&
          r.recipe.project === g.project.id,
      );
      const { group, actions, problem } = describeTask(
        t,
        row,
        waiting.indexOf(t) + 1,
        g.project.version,
      );
      row.activity = {
        key,
        group,
        project: g.project.name,
        kind: t.routine
          ? "Routine"
          : t.scheduled || t.queue?.schedule
            ? "Scheduled task"
            : "Task",
        start: t.queue?.schedule ?? t.scheduled,
        updated: t.updated,
        next:
          schedule && !schedule.paused
            ? { zone: schedule.recipe.zone, at: schedule.next.at }
            : undefined,
      };
      if (key !== selected) return;
      const r = t.run;
      target = {
        key,
        stamp: JSON.stringify([
          t.id,
          t.phase,
          t.version,
          t.approved,
          t.plan,
          t.base,
          t.project,
          t.memory,
          assigned(t),
          t.queue,
          row.run,
          r?.id,
          r?.tree,
          r?.pause,
          r?.remaining,
          r?.step,
          r?.used,
          r?.guidance.length,
          r?.reason,
          t.revision?.tree,
          t.changed,
          actions,
        ]),
        report: { ...taskReport(t, problem), actions },
        command: (d) => command(t, d),
      };
    });
    for (const r of routines) {
      const g = grants.find(
        (g) => owner(g, r) && g.project.id === r.recipe.project,
      );
      if (!g || (!r.missed && r.paused)) continue;
      const m = r.missed,
        key = id(g, "routine/" + r.id + "/" + (m?.at ?? r.next.at));
      const zone = r.recipe.zone;
      rows.push({
        title: r.recipe.title,
        status: m
          ? m.count === 1
            ? "Missed start"
            : m.count + " missed starts"
          : "Scheduled",
        active: false,
        activity: {
          key,
          project: g.project.name,
          group: m ? "Needs you" : "Upcoming",
          kind: "Routine",
          start: { at: m?.at ?? r.next.at, zone },
          updated: m?.at ?? r.next.at,
          next: m && !r.paused ? { at: r.next.at, zone } : undefined,
        },
      });
      if (key !== selected) continue;
      const report = routineReport(r, list);
      target = {
        key,
        stamp: JSON.stringify([r.token, r.missed, r.next, report.actions]),
        report,
        command: (d) => ({
          type: "routine",
          owner: { provider: r.provider, account: r.account },
          request: {
            op: d.op === "run" ? "run" : "skip",
            id: r.id,
            token: r.token,
          },
        }),
      };
    }
    return { rows, target, shared: grants.length };
  }
  state(selected?: string, reconcile?: string) {
    const { rows, target, shared } = this.collect(selected);
    // If the request never arrived, retire its ticket before permitting a
    // fresh decision. A delayed request can no longer be accepted.
    if (reconcile && this.issued?.ticket === reconcile) this.issued = undefined;
    let report: Report | undefined;
    if (target) {
      const { key, stamp } = target;
      if (this.issued?.key !== key || this.issued.stamp !== stamp)
        this.issued = { key, stamp, ticket: randomUUID() };
      report = { ...target.report, key, ticket: this.issued.ticket };
    } else this.issued = undefined;
    return {
      tasks: rows,
      shared,
      report,
      receipt: reconcile
        ? (this.receipts.get(reconcile) ??
          "No confirmation. Check the latest state before trying again.")
        : undefined,
    };
  }
  async act(d: Decision, connected: () => boolean) {
    if (
      !d ||
      typeof d.ticket !== "string" ||
      typeof d.key !== "string" ||
      !connected()
    )
      return changed;
    const prior = this.receipts.get(d.ticket);
    if (prior) return prior;
    const ticket = this.issued;
    if (
      this.busy ||
      !ticket ||
      ticket.ticket !== d.ticket ||
      ticket.key !== d.key
    )
      return changed;
    this.issued = undefined;
    const { target } = this.collect(d.key);
    if (
      !target ||
      target.stamp !== ticket.stamp ||
      !target.report.actions.includes(d.op)
    )
      return changed;
    if (
      d.op === "steer" &&
      (typeof d.instruction !== "string" ||
        !d.instruction.trim() ||
        d.instruction.length > 500)
    )
      return "Send between 1 and 500 characters.";
    this.busy = true;
    if (this.receipts.size >= 100)
      this.receipts.delete(this.receipts.keys().next().value!);
    this.receipts.set(ticket.ticket, pending);
    let result: string;
    try {
      await this.tasks.handle(
        target.command(d),
        undefined,
        () => connected() && this.collect(d.key).target?.stamp === ticket.stamp,
      );
      result = {
        pause: "Pause requested at the next safe checkpoint.",
        steer: "Guidance received for the next agent step.",
        resume: "Resume accepted. Checking the worktree.",
        run: "One start sent to the desktop queue.",
        skip: "Missed start skipped. No work started.",
      }[d.op];
    } catch (e) {
      result = explain(e);
    } finally {
      this.busy = false;
      this.issued = undefined;
    }
    this.receipts.set(ticket.ticket, result);
    return result;
  }
}
