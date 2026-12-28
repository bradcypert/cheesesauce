import { randomUUID } from "node:crypto";
import { digest } from "../combine/merge";
import { RateLimited } from "../issues/tracker";
import { describe } from "../session";
import type { Task, Result } from "../tasks/types";
import type { Feature } from "./model";
import type { Features } from "./service";
import { candidates, verified } from "./repositories";
import {
  eligible,
  needsInspection,
  pendingStep,
  type MergeAction,
  type MergeBatch,
  type MergeHost,
  type MergeReport,
  type MergeRow,
  type MergeStep,
} from "./merges";

const stale = "Merge conditions changed. Review a fresh preview.";
function local(f: Feature, list: Task[]) {
  return digest([
    f.id,
    f.account,
    f.provider,
    f.version,
    f.history?.[0]?.at,
    verified(f, list),
    candidates(f, list).map(({ project, task: t }) => [
      project.id,
      t?.id,
      t?.base,
      t?.revision?.tree,
      t?.review?.accepted,
      t?.review?.serial,
      t?.delivery?.pushed,
      t?.delivery?.commits.at(-1),
      t?.delivery?.destination,
      t?.delivery?.pull,
      t?.delivery?.branch,
      t?.checks,
    ]),
  ]);
}
function stepsFor(
  report: MergeReport,
  a: Extract<MergeAction, { op: "preview" | "ready" }>,
  list: Task[],
): MergeStep[] {
  const ready = eligible(report.rows);
  const choices =
    a.op === "ready"
      ? [{ project: a.project, method: "READY" as const }]
      : a.choices;
  if (
    !Array.isArray(choices) ||
    !choices.length ||
    choices.length > report.rows.length
  )
    throw Error("Select consecutive ready PRs.");
  return choices.map(({ project, method }, i) => {
    const row =
      a.op === "ready"
        ? report.rows.find((r) => r.project === project)
        : ready[i];
    const o = row?.observation;
    const task = list.find((t) => t.id === row?.task);
    if (
      !row?.target ||
      !o ||
      !task?.revision ||
      row.project !== project ||
      (method === "READY"
        ? a.op !== "ready" ||
          !o.canReady ||
          o.stage !== "draft" ||
          o.head !== task.delivery?.pushed ||
          o.base !== task.base.sha
        : o.stage !== "open" || !o.methods.includes(method))
    )
      throw Error(stale);
    const text = method === "MERGE" || method === "SQUASH";
    return {
      project,
      name: row.name,
      task: task.id,
      target: row.target,
      method,
      node: o.node,
      head: o.head,
      base: o.base,
      tree: task.revision.tree,
      evidence: o.evidence,
      review: o.review,
      checks: o.checks,
      warnings: o.warnings,
      queueMethod: o.queueMethod,
      ...(text
        ? { headline: o.title + " (#" + row.target.pull.number + ")", body: "" }
        : {}),
    };
  });
}
function changed(row: MergeRow | undefined, s: MergeStep) {
  const o = row?.observation;
  if (
    !row ||
    !o ||
    row.task !== s.task ||
    o.node !== s.node ||
    digest(row.target) !== digest(s.target)
  )
    return row?.blockers[0] ?? "PR identity changed";
  if (o.head !== s.head) return "PR head changed to " + o.head.slice(0, 9);
  if (o.stage === "merged") {
    if (!s.sent) return "Merged outside this batch";
    if (!row.merged || !o.result || o.result.tree !== s.tree)
      return "Merged tree differs from the tested revision";
    if ((s.result ?? s.expected) && (s.result ?? s.expected) !== o.result.sha)
      return "Merge commit changed";
    return;
  }
  if (s.result) return "Previous merge no longer confirmed";
  if (o.base !== s.base) return "Target changed to " + o.base.slice(0, 9);
  if (
    o.entry &&
    (!s.sent || s.method !== "QUEUE" || (s.entry && s.entry !== o.entry.id))
  )
    return "Unexpected queue entry";
  if (s.entry && !o.entry)
    return "Removed from GitHub’s queue. Check the failed run or branch rules.";
  if (row.blockers.length) return row.blockers[0];
  if (o.evidence !== s.evidence)
    return "Review, checks or merge settings changed";
}

export class FeatureMerges {
  private previews = new Map<string, MergeBatch>();
  private admitted = new Set<string>();
  private timers = new Map<string, NodeJS.Timeout>();
  private reports = new Map<string, MergeReport>();
  private locked = new Set<string>();
  private backoff = 0;
  private closed = false;
  private session = 0;
  constructor(
    private features: Features,
    private list: () => Task[],
    private host: MergeHost | undefined,
    private verify: (t: Task) => Promise<void>,
    private saveTask: (t: Task) => void,
  ) {}
  changeAccount() {
    this.session++;
    this.previews.clear();
    this.reports.clear();
    this.admitted.clear();
    for (const f of this.features.all())
      this.pause(f, "Account changed. Review remaining merges.");
  }
  close() {
    this.closed = true;
    this.admitted.clear();
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }
  recover() {
    for (const f of this.features.all())
      if (pendingStep(f.merge)) this.schedule(f.id, 0);
  }
  private schedule(id: string, delay: number) {
    clearTimeout(this.timers.get(id));
    if (this.closed) return;
    const timer = setTimeout(
      () => {
        this.timers.delete(id);
        void this.tick(id).catch(() => {});
      },
      Math.max(delay, this.backoff - Date.now()),
    );
    timer.unref();
    this.timers.set(id, timer);
  }
  private save(f: Feature, b: MergeBatch) {
    this.features.recordMerge(f.id, structuredClone(b));
    if (b.paused || !pendingStep(b)) this.admitted.delete(b.id);
  }
  private pause(f: Feature, reason: string) {
    if (!f.merge || f.merge.paused || !pendingStep(f.merge)) return;
    this.admitted.delete(f.merge.id);
    this.save(f, { ...f.merge, paused: reason });
  }
  private async read(f: Feature): Promise<MergeReport> {
    const session = this.session;
    const tasks = this.list(),
      shared = verified(f, tasks);
    const rows = await Promise.all(
      candidates(f, tasks).map(
        async ({ project, task: t }): Promise<MergeRow> => {
          const row: MergeRow = {
            project: project.id,
            name: project.name,
            task: t?.id,
            merged: false,
            blockers: [],
          };
          const d = t?.delivery;
          if (!t || !d?.pull || !d.destination) {
            row.blockers.push("Open a draft PR");
            return row;
          }
          row.target = {
            destination: d.destination,
            pull: d.pull,
            branch: d.branch ?? t.branch,
          };
          try {
            if (!this.host)
              throw Error("Merge status unavailable for this host");
            if (this.backoff > Date.now())
              throw Error("GitHub rate limit reached. Try again later.");
            const o = (row.observation = await this.host.readiness(row.target));
            if (
              this.closed ||
              this.session !== session ||
              this.features.get(f.id) !== f ||
              t.delivery !== d ||
              !this.list().includes(t)
            )
              throw Error(stale);
            if (
              o.head !== d.pushed ||
              o.head !== d.commits.at(-1)?.sha ||
              d.commits.at(-1)?.tree !== t.revision?.tree
            )
              row.blockers.push(
                "Published head differs from the reviewed revision",
              );
            if (o.stage === "merged") {
              if (!o.result || o.result.tree !== t.revision?.tree)
                row.blockers.push(
                  "Check the merged tree against the tested revision",
                );
              row.merged = !row.blockers.length;
            } else {
              if (o.base !== t.base.sha || t.base.name !== d.destination.base)
                row.blockers.push("Review target update");
              if (
                !t.revision ||
                t.review?.accepted !== t.revision.tree ||
                t.changed ||
                t.phase !== "review" ||
                d.pendingPush ||
                d.pendingCommit ||
                d.mergeParent
              )
                row.blockers.push("Accept and publish the current revision");
              if (!shared)
                row.blockers.push("Pass the shared check on these revisions");
              row.blockers.push(...o.blockers);
            }
            if (d.pendingReady && o.stage === "draft") {
              o.warnings.push(
                "Earlier ready request unconfirmed. Check GitHub before retrying.",
              );
            }
            const old = d.lifecycle;
            if (
              (d.pendingReady && o.stage !== "draft") ||
              old?.stage !== o.stage ||
              old.head !== o.head ||
              old.mergeSha !== o.result?.sha
            ) {
              if (o.stage !== "draft") delete d.pendingReady;
              d.lifecycle = {
                stage: o.stage,
                checked: Date.now(),
                head: o.head,
                mergeSha: o.result?.sha,
                mergedAt: o.result?.at,
                mergedBy: o.result?.by,
              };
              this.saveTask(t);
            }
          } catch (e) {
            if (e instanceof RateLimited) this.backoff = Date.now() + 300000;
            row.observation = undefined;
            row.merged = false;
            row.blockers.push(describe(e));
          }
          return row;
        },
      ),
    );
    if (
      this.features.get(f.id) !== f ||
      this.closed ||
      this.session !== session
    )
      throw Error(stale);
    const report = { rows, checked: Date.now() };
    this.reports.set(f.id, report);
    return report;
  }
  // Only a live desktop approval can submit. Observations can reconcile an
  // interrupted request, but cannot re-create that authority after a restart.
  private reconcile(f: Feature, r: MergeReport) {
    if (!f.merge || !pendingStep(f.merge)) return;
    const b = structuredClone(f.merge);
    if (!this.admitted.has(b.id))
      b.paused ??= "Desktop restarted. Review remaining merges.";
    // A later batch may start after an earlier batch or a manual merge.
    // Missing evidence for *any* preceding repository must stop that batch.
    const first = r.rows.findIndex((row) => row.project === b.steps[0].project);
    const prior = r.rows.slice(0, first).find((row) => !row.merged);
    if (prior) b.paused ??= prior.name + " · Earlier merge no longer verified";
    for (const s of b.steps) {
      const row = r.rows.find((x) => x.project === s.project);
      const why = changed(row, s);
      if (why) b.paused ??= s.name + " · " + why;
      if (
        s.sent &&
        row?.observation?.node === s.node &&
        row.observation.head === s.head
      ) {
        const o = row.observation;
        if (!why && o.result) s.result = o.result.sha;
        if (o.entry && s.method === "QUEUE" && !s.entry) s.entry = o.entry.id;
      }
    }
    if (local(f, this.list()) !== b.local)
      b.paused ??= "Local reviews or shared verification changed";
    if (digest(b) !== digest(f.merge)) this.save(f, b);
  }
  private async checkLocal(f: Feature, b: MergeBatch) {
    if (local(f, this.list()) !== b.local) throw Error(stale);
    for (const s of b.steps.filter((s) => !s.result)) {
      const t = this.list().find((t) => t.id === s.task);
      if (!t) throw Error(stale);
      await this.verify(t);
    }
    if (
      this.features.get(f.id) !== f ||
      local(f, this.list()) !== b.local ||
      this.closed
    )
      throw Error(stale);
  }
  private available(f: Feature, b: MergeBatch) {
    for (const other of this.features.all()) {
      const prior = other.merge;
      if (!prior || !pendingStep(prior)) continue;
      if (other === f && needsInspection(prior))
        throw Error(
          "Inspect the previous submission on GitHub before approving another batch.",
        );
      if (other === f && !prior.paused)
        throw Error("Stop the current batch first.");
      if (
        other !== f &&
        prior.steps.some(
          (s) =>
            !s.result &&
            b.steps.some((x) => x.node === s.node) &&
            (!prior.paused || (s.sent && !s.inspected)),
        )
      )
        throw Error("This PR already belongs to another merge batch.");
    }
  }
  private async send(f: Feature) {
    const b = structuredClone(f.merge!),
      s = pendingStep(b);
    if (!s || s.sent || !this.admitted.has(b.id) || this.closed || b.paused)
      return;
    s.sent = Date.now();
    this.save(f, b);
    try {
      const result = await this.host!.submit(s);
      if (this.closed) return;
      if (this.features.get(f.id) !== f || f.merge?.id !== b.id) {
        this.schedule(f.id, 1500);
        return;
      }
      s.entry = result.entry;
      s.expected = result.sha;
      b.paused = f.merge.paused;
      this.save(f, b);
    } catch (e) {
      if (e instanceof RateLimited) this.backoff = Date.now() + 300000;
      if (!this.closed)
        this.pause(
          f,
          s.name +
            " · Submission unconfirmed. Check GitHub before trying again.",
        );
    }
    this.schedule(f.id, 1500);
  }
  async tick(id: string) {
    if (this.closed) return;
    if (this.locked.has(id)) {
      this.schedule(id, 2500);
      return;
    }
    const f = this.features.get(id);
    if (!pendingStep(f.merge)) return;
    this.locked.add(id);
    try {
      const step = pendingStep(f.merge)!;
      if (!step.sent && this.admitted.has(f.merge!.id))
        await this.checkLocal(f, f.merge!);
      const r = await this.read(f);
      this.reconcile(f, r);
      const next = pendingStep(f.merge);
      if (!next) return;
      if (next.sent) {
        const o = r.rows.find((x) => x.project === next.project)?.observation;
        if (!o?.entry && Date.now() - next.sent > 60000)
          this.pause(f, "No confirmed result. Inspect the PR before retrying.");
        if (!o) this.schedule(id, 300000);
        else if (o.entry || !f.merge?.paused) this.schedule(id, 30000);
      } else if (!f.merge?.paused) {
        if (step.sent) this.schedule(id, 250);
        else await this.send(f);
      }
    } catch (e) {
      if (!this.closed) this.pause(f, describe(e));
    } finally {
      this.locked.delete(id);
    }
  }
  async handle(a: MergeAction): Promise<Result> {
    const f = this.features.get(a.feature);
    const session = this.session;
    if (!f.projects || f.mode !== "one" || this.closed)
      throw Error("Open a feature with one PR per repository.");
    const result = (report: MergeReport, preview?: MergeBatch): Result => ({
      tasks: this.list(),
      merges: structuredClone({ ...report, batch: f.merge }),
      mergePreview: preview && {
        token: preview.id,
        steps: structuredClone(preview.steps),
      },
    });
    const cached = this.reports.get(f.id);
    if (a.op === "stop") {
      if (f.merge?.id !== a.batch) throw Error(stale);
      this.pause(f, "Stopped. Check any request already sent to GitHub.");
      return result(cached ?? { rows: [], checked: 0 });
    }
    if (
      a.op === "status" &&
      cached &&
      (this.locked.has(f.id) ||
        (!a.force && Date.now() - cached.checked < 90000))
    )
      return result(cached);
    if (this.locked.has(f.id)) throw Error("Wait for the current merge check.");
    this.locked.add(f.id);
    try {
      if (a.op === "approve") {
        const b = this.previews.get(f.id);
        this.previews.delete(f.id);
        if (!b || b.id !== a.token || !this.host) throw Error(stale);
        this.available(f, b);
        await this.checkLocal(f, b);
        const r = await this.read(f);
        if (session !== this.session) throw Error(stale);
        const first = b.steps[0];
        const ready = first.method === "READY";
        const current = stepsFor(
          r,
          ready
            ? { ...a, op: "ready", project: first.project }
            : {
                ...a,
                op: "preview",
                choices: b.steps.map((s) => ({
                  project: s.project,
                  method: s.method as Exclude<typeof s.method, "READY">,
                })),
              },
          this.list(),
        );
        if (
          local(f, this.list()) !== b.local ||
          digest(current) !== digest(b.steps)
        )
          throw Error(stale);
        this.available(f, b);
        if (ready) {
          const task = this.list().find((t) => t.id === first.task);
          if (!task?.delivery) throw Error(stale);
          task.delivery.pendingReady = first.head;
          this.saveTask(task);
          try {
            await this.host.submit(first);
          } catch (error) {
            if (error instanceof RateLimited)
              this.backoff = Date.now() + 300000;
            // GitHub may have accepted the mutation before transport failed.
            const observed = await this.read(f);
            if (
              observed.rows.find((row) => row.task === first.task)?.observation
                ?.stage === "open"
            )
              return result(observed);
            throw error;
          }
          return result(await this.read(f));
        }
        this.save(f, b);
        this.admitted.add(b.id);
        await this.send(f);
        return result(r);
      }
      const r = await this.read(f);
      this.reconcile(f, r);
      if (a.op === "inspected") {
        const b = structuredClone(f.merge),
          step = pendingStep(b);
        const o = r.rows.find(
          (row) => row.project === step?.project,
        )?.observation;
        if (
          !b ||
          b.id !== a.batch ||
          !needsInspection(b) ||
          !step ||
          !o ||
          o.node !== step.node ||
          o.entry ||
          o.stage !== "open" ||
          step.expected
        )
          throw Error(
            "Check the current PR and queue on GitHub before retrying.",
          );
        step.inspected = true;
        this.save(f, b);
        return result(r);
      }
      if (a.op === "status") {
        if (pendingStep(f.merge)?.sent && !this.timers.has(f.id))
          this.schedule(f.id, 30000);
        return result(r);
      }
      if (a.op !== "preview" && a.op !== "ready") throw Error(stale);
      const b = {
        id: randomUUID(),
        local: local(f, this.list()),
        steps: stepsFor(r, a, this.list()),
      };
      this.available(f, b);
      this.previews.set(f.id, b);
      return result(r, b);
    } finally {
      this.locked.delete(f.id);
    }
  }
}
