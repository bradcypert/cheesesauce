import { recoverTask } from "../recovery/service";
import { TaskArchive } from "../archive/service";
import { createHash, randomUUID } from "node:crypto";
import { Routines } from "../schedules/service";
import type { Routine, Recipe } from "../schedules/model";
import { calendar } from "../schedules/time";
import type { ProjectMemory, Turn } from "../memory/service";
import type { Selection } from "../memory/model";
import { FeatureMerges } from "../features/merge-service";
import { verifyLocal } from "../delivery/git";
import { TargetUpdates } from "../features/target-service";
import { distribute } from "../features/planning";
import { taskDependencies } from "../dependencies/task";
import { verifyProject } from "../projects/runner";
import { mergeChecks, projectChecks, setupCommands } from "../projects/model";
import { Batches } from "../features/batch";
import { Features } from "../features/service";
import type { Feature } from "../features/model";
import { Combinations, verifyCombined } from "../combine/service";
import { verifyLinked } from "../reading/fixes";
import type { PullData } from "../reading/types";
import type { Audience } from "../workspace/model";
import type { PullFix, Delivery } from "../delivery/types";
import { runId, interrupt } from "../phone/runs";
import type { RemoteTask } from "../phone/types";
import { origin } from "../delivery/git";
import { taskStatus } from "../delivery/status";
import { Deliveries } from "../delivery/service";
import path from "node:path";
import type { AgentProvider } from "../provider";
import { sameScope, type Issue, type Scope } from "../issues/types";
import { CodingQueue } from "./queue";
import { repositoryIdentity, verifyRepository } from "../explore/repository";
import { describe } from "../session";
import { beginRun, executeRun, options, steer } from "./run";
import { NpmToolchain, type Toolchain } from "./toolchains";
import type { RunOptions } from "./types";
import { validate, work } from "./agent";
import {
  analyze,
  reviewPreview,
  change,
  recordReplies,
  startRound,
  archiveRound,
  verify,
} from "../review/service";
import { parsePatch } from "../review/diff";
import { emptyReview, type ReviewAction } from "../review/types";
import {
  inspect,
  git,
  snapshot,
  compareTrees,
  importWorkspace,
  permitted,
} from "./git";
import type { CheckRunner } from "./checks";
import {
  assigned,
  type Assignment,
  runningTask,
  canRetryImplementation,
  currentChecks,
  type Repository,
  type Task,
  type TaskAction,
  type Result,
} from "./types";

export interface TaskStore {
  routines?(): Routine[];
  saveRoutine?(id: string, r?: Routine, t?: Task): void;
  features?(): Feature[];
  projectRoots?(): string[];
  saveFeature?(
    f: Feature,
    sharing?: import("../features/share-model").RecordData,
  ): void;
  resolution?(key: string, value?: string | null): string | null | undefined;
  limit?(): number;
  setLimit?(limit: number): void;
  list(): Task[];
  save(t: Task): void;
}
export class Tasks {
  private archive: TaskArchive;
  private operations = new Map<string, number>();
  readonly features: Features;
  private batches: Batches;
  advanceIdea(id: string) {
    return this.batches.advance(id);
  }
  readonly routines: Routines;
  private lastTick?: number;
  private connected = () =>
    this.agents.map((a) => [a.info().id, a.info().active]);
  private accounts = "";
  private tasks: Task[];
  private queue: CodingQueue;
  private groups: Combinations;
  private updates: TargetUpdates;
  private merges: FeatureMerges;
  private publishing = new Set<string>();
  get limit() {
    return this.queue.limit;
  }
  private chosen?: Repository;
  private downloading = new Map<string, AbortController>();
  private checking = new Set<string>();
  private runs = new Map<string, AbortController>();
  constructor(
    private store: TaskStore,
    private agents: AgentProvider[],
    private root: string,
    private runner: CheckRunner,
    private issue: (scope: Scope, key: string) => Promise<Issue>,
    private notify: () => void,
    private deliveries?: Deliveries,
    private tools: Toolchain = new NpmToolchain(),
    private projects?: import("../projects/service").Projects,
    private taskProviders: AgentProvider[] = [],
    private memories?: ProjectMemory,
    private now: () => number = Date.now,
  ) {
    this.tasks = store.list();
    this.archive = new TaskArchive(
      this.root,
      () => this.tasks,
      () => this.list(),
      () => store.features?.() ?? this.features.all(),
      () => store.projectRoots?.() ?? [],
      (id) =>
        this.operations.has(id) ||
        this.runs.has(id) ||
        this.checking.has(id) ||
        this.groups.busy ||
        this.features.busy,
      (t) => store.save(t),
      notify,
    );
    this.features = new Features(
      store,
      () => this.list(),
      (f) =>
        agents.some(
          (p) => p.info().id === f.provider && p.info().active === f.account,
        ),
      async (f, s, id) => {
        const ticket = randomUUID();
        return this.newTask(
          {
            type: "local",
            provider: f.provider,
            model: f.model,
            base: f.base,
            ticket,
            title: s.title,
            body:
              s.goal +
              "\n\nAcceptance criteria\n" +
              s.criteria +
              "\n\nFeature outcome\n" +
              f.outcome +
              s.needs
                .map(
                  (n) =>
                    "\nRequires " +
                    f.steps.find((x) => x.key === n.key)!.title +
                    " · " +
                    n.reason,
                )
                .join(""),
            instruction: "",
          },
          { root: f.root, branches: [f.base], ticket, dirty: false },
          { id, link: f.source },
        );
      },
      (t) => {
        this.store.save(t);
        this.tasks.unshift(t);
        this.notify();
      },
      projects,
      runner,
      this.tools.dependencies,
    );
    this.updates = new TargetUpdates(
      this.features,
      () => this.list(),
      deliveries,
      projects,
      this.tools,
      (t) => this.agent(t),
      (t) => this.store.save(t),
    );
    this.merges = new FeatureMerges(
      this.features,
      () => this.list(),
      deliveries?.merges,
      async (t) => {
        if (this.checking.has(t.id) || this.runs.has(t.id))
          throw Error("Wait for the current task operation.");
        await this.features.verify(t, true);
        await verifyLocal(t);
      },
      (t) => this.persist(t),
    );
    this.groups = new Combinations(
      () => this.list(),
      root,
      (t) => this.agent(t),
      (t) => this.tools.detect(t),
      async (t, offline) => {
        this.store.save(t);
        this.tasks.unshift(t);
        if (t.plan.checks.length) {
          this.checking.add(t.id);
          try {
            t.phase = "draft";
            await this.queue.approve(
              t,
              options(t, {
                repairs: 0,
                setup: offline ? "offline" : undefined,
              }),
              true,
            );
          } catch (e) {
            t.phase = "review";
            t.error = describe(e);
            this.persist(t);
          } finally {
            this.checking.delete(t.id);
          }
        }
        this.notify();
      },
    );
    this.queue = new CodingQueue(
      store,
      () => this.list(),
      this.notify,
      async (t) => {
        if (t.feature?.batch && t.queue && t.project && this.projects) {
          const repo = await this.projects.checkout(
            t,
            t.project.id,
            t.project.version,
          );
          if (
            repo.root !== t.root ||
            !repo.branches.some(
              (b) => b.name === t.base.name && b.sha === t.base.sha,
            )
          )
            throw Error("The approved branch changed. Recheck the plan.");
        }
        if ((t.scheduled || t.routine) && t.project && this.projects)
          await this.projects.checkout(t, t.project.id, t.project.version);
        this.memories?.resolve(t, this.memories.task(t), t.queue?.memory);
        await this.agent(t).verify?.(AbortSignal.timeout(20000));
        await verifyProject(t);
        await this.features.verify(t);
        await this.updates.verifyReferences(t);
        if (t.combined) await verifyCombined(t, () => this.list(), true);
        if (t.fix) await this.verifyFix(t);
        if (t.sourceSession && !t.fix)
          await verifyRepository({
            root: t.root,
            info: t,
            identity: t.sourceSession.identity,
          });
      },
      (t, policy, memory) => this.startPlan(t, policy, memory),
      this.now,
    );
    this.batches = new Batches(
      this.features,
      () => this.list(),
      (t) => this.queue.stageApproved(t, options(t)),
      () => this.queue.dispatch(),
      (f, choice) => this.agent(f, choice),
    );
    this.routines = new Routines(
      store,
      (o) =>
        !!o.account &&
        this.agents.some(
          (p) => p.info().id === o.provider && p.info().active === o.account,
        ),
      () => this.tasks,
      (o, r) => this.prepareRoutine(o, r),
      (t, r) =>
        this.queue.stageApproved(
          t,
          options(t, { repairs: r.recipe.repairs }),
          r.recipe.memory,
        ),
      (task) => {
        if (task) {
          this.tasks.unshift(task);
          this.queue.dispatch();
        }
        this.notify();
      },
      this.now,
    );
    for (const t of this.tasks) {
      this.queue.recover(t);
      if (t.revision && !t.review) {
        t.review = emptyReview();
        if (t.reviewedSnapshot && t.reviewedSnapshot.tree !== t.revision.tree) {
          t.review.history.push({
            revision: t.reviewedSnapshot,
            checks: t.checks,
            summary: t.summary,
          });
          t.reviewedSnapshot = undefined;
        }
        store.save(t);
      }
      if (t.review?.reviewing) {
        t.review.reviewing = false;
        t.error = "Read-only review interrupted.";
        store.save(t);
      }
      if (!runningTask(t.phase)) continue;
      if (t.run) {
        t.run.reason =
          "Interrupted when the app closed. Review before continuing.";
        const last = t.run.attempts.at(-1);
        if (last && t.run.step === "check") last.checks = t.checks;
      }
      recordReplies(
        t,
        undefined,
        "Interrupted before a reply was recorded. Check the worktree.",
      );
      t.error = "Interrupted when the app closed. No actions were replayed.";
      for (const c of t.checks)
        if (c.status === "running") c.status = "cancelled";
      t.phase = t.approved ? "review" : "draft";
      store.save(t);
    }
  }
  private async prepareRoutine(owner: Audience, input: Recipe) {
    calendar(input);
    if (!this.projects || !input.executor || !Number.isInteger(input.version))
      throw Error("Select a saved project and agent.");
    const repo = await this.projects.checkout(
      owner,
      input.project,
      input.version,
    );
    const base = repo.branches[0];
    const executor = assigned(input.executor);
    const t = await this.newTask(
      {
        type: "local",
        provider: owner.provider,
        model: executor.model,
        executor,
        base,
        ticket: repo.ticket,
        instruction: "",
        title: input.title,
        body: input.plan.body,
      },
      repo,
    );
    if (t.account !== owner.account) throw Error("Account changed.");
    t.project = await this.projects.resolve(t);
    if (t.project?.id !== input.project || t.project.version !== input.version)
      throw Error("Review the project settings again.");
    const plan = validate(input.plan);
    if (!plan.body.trim() || !plan.files.length)
      throw Error("Add an instruction and at least one editable file.");
    t.plan = {
      ...plan,
      checks: mergeChecks(projectChecks(t.project), plan.checks),
    };
    t.version = 1;
    await verifyProject(t);
    this.agent(t);
    const memory = input.memory?.refs.length ? input.memory : undefined;
    if (memory && !this.memories) throw Error("Project memory unavailable.");
    this.memories?.resolve(t, this.memories.task(t), memory);
    const recipe: Recipe = {
      project: t.project.id,
      version: t.project.version,
      title: t.issue.title,
      executor,
      plan,
      repairs: options(t, { repairs: input.repairs }).repairs,
      memory,
      days: input.days,
      time: input.time,
      zone: input.zone,
    };
    const setup = t.project.targets.flatMap((x) =>
      setupCommands(x, process.platform === "win32").map((c) =>
        x.dir === "." ? c : x.dir + " · " + c,
      ),
    );
    const stamp = createHash("sha256")
      .update(
        JSON.stringify([
          t.account,
          t.provider,
          recipe,
          t.root,
          t.checkoutIdentity,
          base.name,
          t.project,
          t.plan,
          setup,
        ]),
      )
      .digest("hex");
    return {
      task: t,
      sample: {
        recipe,
        name: t.project.name,
        branch: base.name,
        sha: base.sha,
        setup,
        checks: t.plan.checks,
        stamp,
      },
    };
  }
  async tick(wake = false) {
    if (this.lastTick === undefined) return;
    const now = this.now(),
      accounts = JSON.stringify(this.connected());
    const missed =
      wake || accounts !== this.accounts || now - this.lastTick > 30000;
    const previous = this.lastTick;
    this.accounts = accounts;
    this.lastTick = now;
    this.queue.tick(now, missed);
    await this.routines.tick(now, missed, previous);
  }
  changeAccount() {
    this.archive.reset();
    this.lastTick = undefined;
    this.routines.suspend();
    this.merges.changeAccount();
    this.batches.changeAccount();
  }
  async recover() {
    this.queue.open();
    this.lastTick = this.now();
    await this.tick(true);
    this.merges.recover();
    await this.archive.recover();
    // Do not open another account's worktrees or hold the account switch
    // lock for background Git operations while signed out.
    for (const t of this.list().filter((t) => t.phase === "review"))
      await this.refresh(t);
    for (const f of this.features.all())
      if (f.batch) await this.advanceIdea(f.id);
  }
  remoteStatus(decorate?: (t: Task, row: RemoteTask) => void): RemoteTask[] {
    return this.list()
      .filter((t) => !t.archived)
      .map((t) => {
        const c = this.runs.get(t.id);
        const checks = currentChecks(t);
        const row: RemoteTask = {
          title: t.issue.title,
          status: c?.signal.aborted
            ? "Stopping"
            : c && t.phase === "review"
              ? "Analyzing review"
              : taskStatus(t) + (t.changed ? " · Checks outdated" : ""),
          run: runId(c),
          active: !!c,
          pr: t.delivery?.pull?.number,
          passed: checks.filter((x) => x.status === "passed").length,
          failed: checks.filter((x) => x.status === "failed").length,
          total: checks.length,
        };
        decorate?.(t, row);
        return row;
      })
      .sort((a, b) => Number(b.active) - Number(a.active));
  }
  stopRemote(id: string) {
    return this.list().some((t) => interrupt(this.runs.get(t.id), id));
  }
  close() {
    try {
      this.lastTick = undefined;
      this.routines.suspend();
      this.merges.close();
      this.groups.close();
      this.updates.close();
      this.queue.close();
    } finally {
      for (const ctrl of this.downloading.values()) ctrl.abort();
      for (const ctrl of this.runs.values()) ctrl.abort();
    }
  }
  get busy() {
    return (
      this.batches.busy ||
      this.archive.busy ||
      this.features.busy ||
      this.groups.busy ||
      this.queue.busy ||
      this.runs.size > 0 ||
      this.checking.size > 0
    );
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
    // Once a source revision moves, its old combined results remain inspectable.
    if (!t.combined && t.revision) {
      for (const other of this.tasks) {
        const g = other.combined;
        if (
          other.archived ||
          !g ||
          g.stale ||
          other.phase !== "review" ||
          !g.sources.some((s) => s.id === t.id && s.tree !== t.revision!.tree)
        )
          continue;
        g.stale = "A source revision changed. Compare and rebuild.";
        if (other.review) other.review.accepted = undefined;
        this.store.save(other);
      }
    }
    this.notify();
  }
  private agent(
    t: import("./types").Assignment & {
      executor?: import("./types").Assignment;
    },
    choice = assigned(t),
  ) {
    if (
      !this.agents.some(
        (p) => p.info().id === t.provider && p.info().active === t.account,
      )
    )
      throw Error("Reconnect the workspace account.");
    const p = [...this.agents, ...this.taskProviders].find(
      (p) =>
        p.info().id === choice.provider &&
        !!choice.account &&
        p.info().active === choice.account,
    );
    if (
      !p ||
      !p.info().capabilities.readOnly ||
      !p.info().models.some((m) => m.id === choice.model)
    )
      throw Error(
        "Reconnect the original agent account and model in Connection settings.",
      );
    return p;
  }
  selectProject(repo: Repository) {
    this.chosen = repo;
  }
  async choose(folder: string) {
    this.chosen = await inspect(folder);
    return this.chosen;
  }
  private async refresh(t: Task) {
    if (t.archived || this.archive.locked(t.id)) return;
    if (this.checking.has(t.id) || this.runs.has(t.id)) return;
    this.checking.add(t.id);
    try {
      await this.capture(t);
      if (t.combined) await this.checkInputs(t).catch(() => {});
    } finally {
      this.checking.delete(t.id);
    }
    this.persist(t);
  }
  private async checkInputs(t: Task) {
    if (!t.combined) return;
    try {
      await verifyCombined(t, () => this.list());
      t.combined.stale = undefined;
    } catch (e) {
      t.combined.stale = describe(e);
      if (t.review) t.review.accepted = undefined;
      this.persist(t);
      throw e;
    }
  }
  private async reviewAction(t: Task, a: ReviewAction) {
    verify(t, a);
    if (a.type === "accept" && t.attemptName && !t.revision?.patch)
      throw Error("Continue from the checkpoint before accepting changes.");
    if ((a.type === "accept" || a.type === "revise") && t.recovery?.proposal)
      throw Error("Review or decline the pending plan changes first.");
    if (a.type === "accept" && canRetryImplementation(t))
      throw Error(
        "Implementation stopped without changes. Retry the approved plan first.",
      );
    if (a.type === "accept" && t.requiresChecks)
      throw Error("Rerun checks on the restored worktree first.");
    if (this.runs.has(t.id) || this.checking.has(t.id))
      throw Error("Wait for the current operation.");
    if (a.type === "accept" || a.type === "revise" || a.type === "analyze") {
      this.checking.add(t.id);
      try {
        const fresh = await snapshot(t);
        if (fresh.tree !== a.tree) {
          await this.capture(t);
          this.persist(t);
          throw Error(
            "Files changed since this review. Inspect the refreshed diff before continuing.",
          );
        }
        verify(t, a);
        if (a.type === "revise") {
          const feedback = t
            .review!.threads.filter((th) => a.threads.includes(th.id))
            .flatMap((th) => [
              ...(th.author === "you" && !th.sent.length ? [th.text] : []),
              ...th.replies
                .filter(
                  (x) =>
                    x.author === "you" && x.revision > (th.sent.at(-1) ?? 0),
                )
                .map((x) => x.text),
            ])
            .join(" ");
          this.begin(t, true, {
            memory: a.memory,
            feedback,
            prepare: (next) => startRound(next, a.threads),
          });
          return;
        }
        if (a.type === "analyze") {
          const reviewer = a.reviewer ? assigned(a.reviewer) : assigned(t);
          const provider = this.agent(t, reviewer);
          const items = this.memories?.resolve(
            t,
            this.memories.task(t),
            a.memory,
          );
          if (
            (a.reviewer || a.preview || a.memory) &&
            reviewPreview(t, reviewer, items).stamp !== a.preview
          )
            throw Error(
              "Review the current recipient and diff before sending.",
            );
          const ctrl = this.register(t, (next) => {
            next.review!.reviewing = true;
          });
          void analyze(t, provider, ctrl.signal, reviewer, items)
            .catch((e) => {
              t.error = ctrl.signal.aborted ? "Review stopped." : describe(e);
            })
            .finally(() => {
              t.review!.reviewing = false;
              this.runs.delete(t.id);
              this.persist(t);
            });
          return;
        }
      } finally {
        this.checking.delete(t.id);
      }
    }
    change(t, a);
    this.persist(t);
    if (a.type === "accept") {
      for (const f of this.features.all()) {
        if (
          f.batch &&
          (t.feature?.id === f.id || f.steps.some((s) => s.existing === t.id))
        )
          await this.batches.advance(f.id);
      }
    }
  }
  private async capture(t: Task) {
    try {
      const next = await snapshot(t);
      t.snapshotError = undefined;
      if (t.revision && t.revision.tree !== next.tree) {
        if (t.recovery?.proposal && t.recovery.proposal.tree !== next.tree)
          t.recovery.proposal = undefined;
        const review = (t.review ??= emptyReview());
        // A submitted revision is already in history. External edits and test
        // side effects may also replace a snapshot before it has been archived.
        if (
          review.history.at(-1)?.revision.tree !== t.revision.tree ||
          !this.runs.has(t.id)
        ) {
          review.history.push({
            revision: t.revision,
            checks: t.checks,
            summary: t.summary,
            error: t.error,
            changed: t.changed,
          });
          next.delta = await compareTrees(t, t.revision.tree, next.tree).catch(
            () => undefined,
          );
        }
        review.analysis = undefined;
        review.serial++;
        review.accepted = undefined;
        t.changed = true;
      }
      if (t.revision?.tree === next.tree && next.delta === undefined)
        next.delta = t.revision.delta;
      t.revision = next;
      t.review ??= emptyReview();
    } catch (e) {
      t.changed = true;
      if (t.review) t.review.accepted = undefined;
      t.snapshotError = describe(e);
      t.error = [t.error, describe(e)].filter(Boolean).join("\n").slice(-2000);
    }
  }
  async defer(
    id: string,
    root: string,
    base: Task["base"],
    owner: { account: string; provider: string; model: string },
    title: string,
    body: string,
    link: NonNullable<Task["sourceSession"]>,
  ) {
    if (
      !this.agents.some(
        (p) =>
          p.info().id === owner.provider && p.info().active === owner.account,
      )
    )
      throw Error("Reconnect the original agent account.");
    if (
      this.list().some(
        (t) => t.id === id && t.sourceSession?.session === link.session,
      )
    )
      return;
    const ticket = randomUUID();
    await this.create(
      {
        type: "local",
        provider: owner.provider,
        model: owner.model,
        base,
        ticket,
        title,
        body,
        instruction: "",
      },
      { root, branches: [base], ticket, dirty: false },
      { id, link },
    );
  }
  checkout(ticket?: string) {
    if (!ticket || this.chosen?.ticket !== ticket)
      throw Error("Choose a trusted checkout again.");
    return this.chosen.root;
  }
  async startFix(
    owner: Audience,
    model: string,
    root: string,
    data: PullData,
    fix: PullFix,
    linked: Task | undefined,
    active: () => boolean,
    executor?: Assignment,
  ) {
    if (!this.deliveries) throw Error("Delivery unavailable.");
    const delivery = await this.deliveries.prepareFix(root, data, fix);
    const base = { name: data.branch, sha: data.head };
    const instruction =
      "Plan a focused fix for the selected PR findings. Include regression checks and explain how each finding will be verified.";
    if (linked) {
      if (
        linked.archived ||
        this.archive.locked(linked.id) ||
        this.checking.has(linked.id) ||
        this.runs.has(linked.id) ||
        !!linked.combined ||
        linked.phase === "queued" ||
        !this.list().includes(linked)
      )
        throw Error(
          "Finish any pending task operation or choose a separate checkout.",
        );
      this.checking.add(linked.id);
      try {
        await verifyLinked(linked, data.head);
        if (!active() || linked.delivery?.pushed !== data.head)
          throw Error("Reopen the PR.");
        this.begin(linked, false, {
          instruction,
          prepare: (t) => {
            archiveRound(t, []);
            for (const r of t.review!.history) r.base ??= t.base.sha;
            t.review!.history.at(-1)!.priorPlan = {
              plan: t.plan,
              messages: t.messages,
            };
            // A linked fix keeps the original implementation assignment.
            this.agent(t);
            t.review!.pending = undefined;
            t.delivery = {
              ...t.delivery,
              ...delivery,
              commits: t.delivery!.commits,
              ci: undefined,
              lifecycle: undefined,
            };
            t.fix = fix;
            t.base = base;
            t.messages = [];
            t.approved = undefined;
            t.plan = { body: "", files: [], checks: [] };
            t.checks = [];
            t.version = 0;
            t.project = undefined;
            t.recipe = undefined;
            t.setupIssue = undefined;
            t.events.push("Planning a new fix at " + data.head.slice(0, 12));
          },
        });
        return linked.id;
      } finally {
        this.checking.delete(linked.id);
      }
    }
    if (
      !active() ||
      !this.agents.some(
        (a) =>
          a.info().id === owner.provider && a.info().active === owner.account,
      )
    )
      throw Error("Reopen this PR with the original agent account.");
    const ticket = randomUUID();
    const result = await this.create(
      {
        type: "local",
        base,
        title: fix.title,
        body: "Selected findings from PR #" + data.key.number,
        executor,
        ticket,
        model,
        provider: owner.provider,
        instruction,
      },
      { root, ticket, branches: [base], dirty: false },
      undefined,
      { fix, delivery },
    );
    return result.id!;
  }
  private async newTask(
    a: Extract<TaskAction, { type: "start" | "local" | "import" }>,
    repo?: Repository,
    source?: { id: string; link: NonNullable<Task["sourceSession"]> },
    pull?: { fix: PullFix; delivery: Delivery },
  ): Promise<Task> {
    const base = repo?.branches.find(
      (b) => b.name === a.base.name && b.sha === a.base.sha,
    );
    if (!repo || repo.ticket !== a.ticket || !base)
      throw Error("Choose the starting repository and branch again.");
    const account = this.agents
      .find((p) => p.info().id === a.provider)
      ?.info().active;
    if (!account) throw Error("Connect an agent first.");
    if (
      a.type === "local" &&
      (typeof a.title !== "string" ||
        !a.title.trim() ||
        a.title.length > 256 ||
        typeof a.body !== "string" ||
        a.body.length > 65536)
    )
      throw Error("Enter a task title and keep the description under 64 KB.");
    const parentId = a.type === "local" ? a.parentId : undefined;
    if (
      parentId !== undefined &&
      !this.list().some(
        (p) =>
          p.id === parentId &&
          p.provider === a.provider &&
          p.account === account &&
          p.root === repo.root,
      )
    )
      throw Error(
        "Select the original task account and repository for a follow-up.",
      );
    const id = source?.id ?? randomUUID();
    const issue: Issue =
      a.type === "start"
        ? await this.issue(a.scope, a.key)
        : {
            id,
            key: id,
            display: "Local",
            title:
              a.type === "local"
                ? a.title.trim()
                : "Review changes in " + path.basename(repo.root),
            body:
              a.type === "local"
                ? a.body.trim()
                : "Isolated copy of the local diff against " + base.name + ".",
            state: "open",
            labels: [],
            assignees: [],
            author: "you",
            comments: 0,
            updated: new Date().toISOString(),
            version: base.sha,
            url: "",
          };
    const t: Task = {
      ...pull,
      id,
      issue,
      parentId,
      local: a.type !== "start",
      scope:
        a.type === "start"
          ? a.scope
          : {
              provider: "local",
              user: { id: account, name: "you" },
              project: {
                id: repo.root,
                name: path.basename(repo.root),
                private: true,
              },
            },
      root: repo.root,
      checkoutIdentity:
        source?.link.identity ?? (await repositoryIdentity(repo.root)),
      repositoryName: (
        pull?.fix.key.repository ??
        (await origin({ folder: repo.root }, false).catch(() => undefined))
      )?.toLowerCase(),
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
    if (a.executor) t.executor = assigned(a.executor);
    t.sourceSession = source?.link;
    return t;
  }
  private async create(
    a: Extract<TaskAction, { type: "start" | "local" | "import" }>,
    repo?: Repository,
    source?: { id: string; link: NonNullable<Task["sourceSession"]> },
    pull?: { fix: PullFix; delivery: Delivery },
  ): Promise<Result> {
    const t = await this.newTask(a, repo, source, pull);
    const { id } = t;
    if (source) {
      this.store.save(t);
      this.tasks.unshift(t);
      this.notify();
      return { tasks: this.list(), id };
    }
    this.agent(t);
    if (a.type === "import") {
      if (a.project) {
        t.project = await this.projects?.resolve(t);
        if (
          !t.project ||
          t.project.id !== a.project.id ||
          t.project.version !== a.project.version
        )
          throw Error("Select the saved project again.");
      }
      const config = validate({
        body: "Address selected feedback in the imported files. Preserve unrelated changes.",
        files: [],
        checks: a.checks,
      });
      t.revision = await importWorkspace(t);
      const files = parsePatch(t.revision.patch)
        .map((f) => f.path)
        .filter(permitted);
      t.plan = { ...config, files: [...new Set(files)] };
      t.phase = "review";
      t.version = 1;
      t.approved = 1;
      t.review = emptyReview();
      this.tasks.unshift(t);
      this.persist(t);
      return { tasks: this.list(), id };
    }
    this.begin(t, false, {
      memory: a.memory,
      instruction:
        a.instruction ||
        "Inspect the repository and propose a plan for this task.",
    });
    return { tasks: this.list(), id };
  }
  private async verifyFix(t: Task) {
    if (!this.deliveries) throw Error("Delivery unavailable.");
    await this.deliveries.verifyPlan(t);
    if (
      t.revision &&
      ((await git(t.folder, ["rev-parse", "HEAD"])).trim() !== t.base.sha ||
        (await git(t.folder, ["symbolic-ref", "HEAD"])).trim() !==
          "refs/heads/" + t.branch ||
        (await git(t.folder, ["status", "--porcelain"])))
    )
      throw Error(
        "The linked worktree changed. Review the checkout before continuing.",
      );
  }
  private startPlan(t: Task, policy: RunOptions, memory?: Selection) {
    this.begin(t, true, {
      memory,
      mode: t.combined ? "rerun" : "start",
      policy: options(t, policy),
      prepare: (next) => {
        next.queue = undefined;
        if (next.fix) {
          (next.review ??= emptyReview()).pending = [];
          next.delivery!.selected = next.fix.items;
        }
      },
    });
  }
  async handle(
    a: TaskAction,
    open?: (folder: string) => Promise<string>,
    stillAllowed?: () => boolean,
  ): Promise<Result> {
    if (a.type === "restoreTask") {
      const result = await this.archive.handle(a);
      const t = this.list().find((t) => t.id === a.id);
      if (t && !t.archived) await this.refresh(t);
      return { ...result, tasks: this.list() };
    }
    if (
      a.type === "archiveTask" ||
      a.type === "storage" ||
      a.type === "cleanup" ||
      a.type === "showFolder"
    )
      return this.archive.handle(a, open);
    if (
      "id" in a &&
      (this.archive.locked(a.id) ||
        this.list().some((t) => t.id === a.id && t.archived))
    )
      throw Error(
        "Open the archived task and restore it before making changes.",
      );
    if (this.archive.busy && ("picks" in a || "feature" in a))
      throw Error("Wait for worktree maintenance to finish.");
    const ids =
      "id" in a ? [a.id] : "picks" in a ? a.picks.map((p) => p.id) : [];
    for (const id of ids)
      this.operations.set(id, (this.operations.get(id) ?? 0) + 1);
    try {
      return await this.dispatch(a, open, stillAllowed);
    } finally {
      for (const id of ids) {
        const count = this.operations.get(id)! - 1;
        if (count) this.operations.set(id, count);
        else this.operations.delete(id);
      }
    }
  }
  private async dispatch(
    a: Exclude<TaskAction, import("../archive/model").ArchiveAction>,
    open?: (folder: string) => Promise<string>,
    stillAllowed?: () => boolean,
  ): Promise<Result> {
    if (a.type === "routine") {
      const sample = await this.routines.handle(
        a.owner,
        a.request,
        stillAllowed,
      );
      return { tasks: this.list(), routines: this.routines.list(), sample };
    }
    if (a.type === "list")
      return {
        tasks: this.list(),
        limit: this.limit,
        routines: this.routines.list(),
      };
    if (
      a.type === "inspectFeature" ||
      a.type === "cancelFeatureInspection" ||
      a.type === "approveFeature"
    )
      return this.batches.handle(a);
    if (a.type === "approveDependency") return this.batches.release(a);
    if (a.type === "featureMerges") return this.merges.handle(a);
    if (
      a.type === "integration" ||
      a.type === "stopIntegration" ||
      a.type === "featureReference" ||
      a.type === "features" ||
      a.type === "editFeature" ||
      a.type === "prepareStep" ||
      a.type === "prepareBranch"
    )
      return this.features.handle(a);
    if (a.type === "distribute") {
      const provider = this.agents.find(
        (p) =>
          p.info().id === a.owner.provider &&
          p.info().active === a.owner.account &&
          p.info().models.some((m) => m.id === a.owner.model),
      );
      if (!provider) throw Error("Reconnect the planning agent.");
      const distribution = await distribute(provider, a.owner, a.plan);
      return { tasks: this.list(), distribution };
    }
    if (a.type === "observeTargets" || a.type === "incomingTarget")
      return this.updates.handle(a);
    if (
      a.type === "compareTarget" ||
      a.type === "resolveTarget" ||
      a.type === "applyTarget" ||
      a.type === "retainReference"
    ) {
      const task = this.list().find((t) => t.id === a.id);
      if (!task || this.checking.has(a.id) || this.runs.has(a.id))
        throw Error("Wait for the current task operation.");
      this.checking.add(a.id);
      try {
        const result = await this.updates.handle(a);
        if (a.type === "applyTarget" || a.type === "retainReference")
          this.notify();
        if (a.type === "applyTarget" && task.plan.checks.length) {
          try {
            this.begin(task, true, {
              mode: "rerun",
              policy: options(task, {
                repairs: 0,
                setup:
                  task.recipe && task.combined?.updates?.at(-1)?.offline
                    ? "offline"
                    : undefined,
              }),
            });
          } catch (e) {
            task.error =
              "Update prepared. Rerun checks when ready. " + describe(e);
            this.persist(task);
          }
        }
        return result;
      } finally {
        this.checking.delete(a.id);
      }
    }
    if (a.type === "cancelResolution") {
      this.updates.cancel(a.stamp);
      this.groups.cancel(a.stamp);
      return { tasks: this.list() };
    }
    if (
      a.type === "previewGroup" ||
      a.type === "createGroup" ||
      a.type === "resolveGroup"
    ) {
      // Only combine Git trees within a repository. External prerequisite
      // revisions are tracked separately from the files being merged.
      if (a.feature) {
        const f = this.features.group(a.feature, a.picks);
        if (f.projects) {
          const first = this.list().find((t) => t.id === a.picks[0].id)!;
          if (
            a.type === "createGroup" &&
            first.root === f.root &&
            f.checks.some((c) => !a.checks.includes(c))
          )
            throw Error(
              "Include the starting repository’s required feature checks or edit the feature.",
            );
          for (const pick of a.picks) {
            const t = this.list().find((t) => t.id === pick.id)!;
            if (t.feature?.external?.length) await this.features.verify(t);
          }
        }
      } else
        for (const p of a.picks) {
          const t = this.list().find((x) => x.id === p.id);
          if (t?.feature) await this.features.verify(t);
        }
      return this.groups.handle(a);
    }
    if (a.type === "start" || a.type === "import" || a.type === "local") {
      return this.create(a, this.chosen);
    }
    if (a.type === "limit") this.queue.setLimit(a.limit);
    if (!("id" in a)) return { tasks: this.list(), limit: this.limit };
    const t = this.list().find((t) => t.id === a.id);
    if (!t) throw Error("This task is unavailable for the current account.");
    if (a.type === "recovery") {
      if (this.checking.has(t.id) || this.runs.has(t.id))
        throw Error("Wait for the current operation.");
      this.checking.add(t.id);
      try {
        if (t.feature) {
          await this.updates.verifyReferences(t);
          await this.features.verify(t);
        }
        const result = await recoverTask(t, a, {
          root: this.root,
          current: () => this.list().includes(t),
          agent: () => this.agent(t),
          refresh: async () => {
            await this.capture(t);
            this.persist(t);
          },
          save: (next) => {
            this.store.save(next);
            Object.assign(t, next);
            this.notify();
          },
          start: (instruction, prepare, policy) =>
            this.begin(t, true, { mode: "fix", instruction, prepare, policy }),
        });
        return { tasks: this.list(), ...result };
      } finally {
        this.checking.delete(t.id);
      }
    }
    if (a.type === "dependencies" || a.type === "cancelDependencies") {
      const active = () =>
        t.phase === "paused" && t.run?.id === a.run && this.list().includes(t);
      if (!active()) throw Error("The paused task changed.");
      if (a.type === "cancelDependencies") {
        if (a.approval) this.tools.dependencies?.discard(a.approval);
        else this.downloading.get(t.id)?.abort();
        return { tasks: this.list() };
      }
      if (this.checking.has(t.id) || this.runs.has(t.id))
        throw Error("Wait for the current operation.");
      const controller = new AbortController();
      this.downloading.set(t.id, controller);
      this.checking.add(t.id);
      try {
        const report = await taskDependencies(
          t,
          this.tools,
          controller.signal,
          active,
          a.approval,
        );
        if (!active()) throw Error("Task changed.");
        if (
          a.approval &&
          !report.downloads.length &&
          !report.failure &&
          !report.directories.some((d) => d.problem)
        ) {
          t.run!.cacheMiss = false;
          t.run!.reason =
            "Dependencies available locally. Resume to retry the paused step.";
          this.persist(t);
        }
        return { tasks: this.list(), dependencies: report };
      } finally {
        this.downloading.delete(t.id);
        this.checking.delete(t.id);
      }
    }
    if (
      a.type === "compareProject" ||
      a.type === "applyProject" ||
      a.type === "toggleRestore"
    ) {
      if (
        !this.projects ||
        this.checking.has(t.id) ||
        this.runs.has(t.id) ||
        t.version !== a.revision ||
        !["draft", "queued"].includes(t.phase)
      )
        throw Error("Review the latest plan.");
      if (t.phase === "queued" && a.type !== "compareProject")
        throw Error("Dequeue the plan first.");
      this.checking.add(t.id);
      try {
        const project = await this.projects.resolve(
          t,
          t.feature?.start ?? t.base.sha,
        );
        if (!project) throw Error("No saved settings for this checkout.");
        if (!this.list().includes(t) || t.version !== a.revision)
          throw Error("Review the latest plan.");
        if (a.type === "compareProject") return { tasks: this.list(), project };
        if (a.type === "toggleRestore") {
          const target = t.project?.targets.find((x) => x.dir === a.dir);
          const original = project.targets.find((x) => x.dir === a.dir);
          if (
            !target ||
            (!target.restore &&
              (!original?.restore ||
                project.version !== t.project?.version ||
                original.stamp !== target.stamp))
          )
            throw Error("Compare with project to update this setup.");
          target.restore = !target.restore;
        } else {
          if (a.expected !== JSON.stringify(project))
            throw Error("Compare with project again. Settings changed.");
          const old = new Set(projectChecks(t.project));
          t.plan = validate({
            ...t.plan,
            checks: mergeChecks(
              projectChecks(project),
              t.plan.checks.filter((c) => !old.has(c)),
            ),
          });
          t.project = project;
          t.recipe = undefined;
          t.setupIssue = undefined;
        }
        t.version++;
        t.updated = Date.now();
        this.persist(t);
        return { tasks: this.list() };
      } finally {
        this.checking.delete(t.id);
      }
    }
    if (a.type === "featureDiff") {
      if (!t.feature) throw Error("Open a feature task.");
      await verifyRepository({
        root: t.root,
        info: t,
        identity: t.checkoutIdentity!,
      });
      const tree = a.inherited ? t.feature.start : t.revision?.tree;
      if (!tree) throw Error("No changes yet.");
      const diff = await git(t.root, [
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        t.base.sha,
        tree,
        "--",
      ]);
      if (!this.list().includes(t)) throw Error("Account changed.");
      return { tasks: this.list(), diff };
    }
    if (
      (t.feature || t.combined) &&
      [
        "accept",
        "revise",
        "fix",
        "rerun",
        "resume",
        "prepareDelivery",
        "confirmDelivery",
        "discuss",
        "approve",
      ].includes(a.type)
    ) {
      await this.updates.verifyReferences(t);
      await this.features.verify(
        t,
        a.type === "prepareDelivery" || a.type === "confirmDelivery",
      );
    }
    if (a.type === "resolutionDraft") {
      if (
        !/^[a-f0-9]{64}$/.test(a.key) ||
        (a.value != null &&
          (typeof a.value !== "string" || a.value.length > 256000))
      )
        throw Error("Invalid conflict draft.");
      const key = JSON.stringify([t.provider, t.account, t.id, a.key]);
      return { tasks: [], draft: this.store.resolution?.(key, a.value) };
    }
    if (a.type === "reapproveMemory") {
      if (
        !t.memory ||
        !["paused", "review"].includes(t.phase) ||
        this.runs.has(t.id) ||
        this.checking.has(t.id) ||
        JSON.stringify(a.previous) !== JSON.stringify(t.memory)
      )
        throw Error("Review the current run first.");
      this.memories?.resolve(t, this.memories.task(t), a.memory);
      const next = { ...t, memory: a.memory, updated: Date.now() };
      this.store.save(next);
      Object.assign(t, next);
      this.notify();
      return { tasks: this.list() };
    }
    if (a.type === "queue") {
      this.queue.act(t, a);
      if (t.combined && a.operation === "remove") await this.refresh(t);
      return { tasks: this.list() };
    }
    if (
      t.phase === "queued" &&
      a.type !== "linkIssue" &&
      a.type !== "unlinkIssue"
    )
      throw Error("Dequeue this plan to change it.");
    if (
      t.combined &&
      [
        "accept",
        "revise",
        "fix",
        "rerun",
        "resume",
        "prepareDelivery",
        "confirmDelivery",
      ].includes(a.type)
    ) {
      if (this.checking.has(t.id) || this.runs.has(t.id))
        throw Error("Wait for the current operation.");
      this.checking.add(t.id);
      try {
        await this.checkInputs(t);
      } finally {
        this.checking.delete(t.id);
      }
    }
    if (t.combined && "version" in a)
      throw Error("Use the combined review to request changes.");
    if ("version" in a && this.checking.has(t.id))
      throw Error("Wait for the current operation.");
    if (t.fix && (a.type === "discuss" || a.type === "approve")) {
      if (
        !this.deliveries ||
        this.checking.has(t.id) ||
        this.runs.has(t.id) ||
        t.phase !== "draft"
      )
        throw Error("Wait for the current operation.");
      this.checking.add(t.id);
      try {
        await this.verifyFix(t);
        if (!this.list().includes(t)) throw Error("Account changed.");
      } finally {
        this.checking.delete(t.id);
      }
    }
    if (
      !t.fix &&
      t.sourceSession &&
      (a.type === "checkBase" || a.type === "discuss" || a.type === "approve")
    ) {
      await verifyRepository({
        root: t.root,
        info: t,
        identity: t.sourceSession.identity,
      });
      if (!t.version || a.type === "checkBase") {
        const tip = (
          await git(t.root, ["rev-parse", "--verify", "HEAD"])
        ).trim();
        if (a.type === "checkBase") return { tasks: this.list(), tip };
        if (
          (tip !== t.base.sha || t.sourceSession.edits) &&
          a.confirmedBase !== tip
        )
          throw Error(
            "Check the current commit and confirm the starting point again.",
          );
      }
      if (!this.list().includes(t)) throw Error("The task changed. Reopen it.");
    }
    if (
      a.type === "pause" ||
      a.type === "resume" ||
      a.type === "steer" ||
      a.type === "finish"
    ) {
      const r = t.run;
      if (
        !r ||
        r.id !== a.run ||
        this.checking.has(t.id) ||
        (!this.runs.has(t.id) && t.phase !== "paused") ||
        t.phase === "review"
      )
        throw Error("The run ended or changed.");
      if (a.type === "steer") {
        if (r.attempts[0]?.kind === "checks")
          throw Error("This run is checks only.");
        steer(r, a.instruction);
        t.events.push("Guidance queued for the next agent step.");
      } else if (a.type === "pause") {
        if (t.phase === "paused") throw Error("Already paused.");
        r.pause = true;
      } else {
        if (t.phase !== "paused" || this.runs.has(t.id))
          throw Error("Wait for the current step.");
        if (a.type === "finish") {
          this.checking.add(t.id);
          try {
            r.reason = "Stopped at a checkpoint.";
            recordReplies(t, undefined, r.reason);
            await this.capture(t);
            t.phase = "review";
          } finally {
            this.checking.delete(t.id);
          }
        } else {
          this.checking.add(t.id);
          try {
            await this.agent(t).verify?.(AbortSignal.timeout(20000));
          } finally {
            this.checking.delete(t.id);
          }
          if (a.download) throw Error("Review the dependency batch first.");
          if (stillAllowed && !stillAllowed())
            throw Error("Phone access or checkpoint changed.");
          if (stillAllowed) this.queue.ensureExclusive(t, true);
          this.begin(t, true, {
            mode: "resume",
            prepare(next) {
              next.run!.reason = undefined;
            },
          });
          return { tasks: this.list() };
        }
      }
      this.persist(t);
      return { tasks: this.list() };
    }
    if (a.type === "rerun" || a.type === "fix") {
      if (t.recovery?.proposal)
        throw Error("Review or decline the pending plan changes first.");
      verify(t, { tree: a.tree, serial: a.reviewSerial });
      if (
        this.checking.has(t.id) ||
        this.runs.has(t.id) ||
        (a.type === "rerun" && !t.plan.checks.length)
      )
        throw Error("No idle check suite available.");
      if (
        a.type === "fix" &&
        (!t.plan.files.length ||
          (!t.checks.some((c) => c.status === "failed") &&
            !canRetryImplementation(t) &&
            !a.instruction?.trim()) ||
          t.changed)
      )
        throw Error("Rerun checks on the current revision first.");
      if (
        a.instruction !== undefined &&
        (typeof a.instruction !== "string" || a.instruction.length > 4000)
      )
        throw Error("Shorten your guidance.");
      this.checking.add(t.id);
      try {
        if ((await snapshot(t)).tree !== a.tree) {
          await this.capture(t);
          this.persist(t);
          throw Error("Files changed. Inspect the updated revision.");
        }
        this.begin(t, true, {
          mode: a.type,
          instruction: a.instruction,
          prepare(next) {
            if (a.type === "fix") {
              archiveRound(next, []);
              delete next.review!.pending;
            } else {
              next.review!.accepted = undefined;
              next.review!.serial++;
            }
          },
        });
      } finally {
        this.checking.delete(t.id);
      }
      return { tasks: this.list() };
    }
    if (a.type === "followUpBase") {
      const repository = await this.choose(t.root);
      const sha = t.delivery?.lifecycle?.mergeSha;
      if (sha) {
        const refs = await git(repository.root, [
          "branch",
          "--format=%(refname:short)",
          "--contains",
          sha,
        ]).catch(() => "");
        repository.includesMerge = refs.split("\n");
      }
      return { tasks: this.list(), repository };
    }
    if (
      a.type === "trackCI" ||
      a.type === "trackPull" ||
      a.type === "openRelease" ||
      a.type === "prepareDelivery" ||
      a.type === "confirmDelivery" ||
      a.type === "openPull"
    ) {
      if (!this.deliveries) throw Error("Delivery is unavailable.");
      verify(t, a);
      if (this.checking.has(t.id) || this.runs.has(t.id))
        throw Error("Wait for the current task operation.");
      const d = t.delivery;
      const destination =
        a.type === "confirmDelivery" && d?.destination
          ? JSON.stringify([
              d.destination.host,
              d.destination.repositoryId,
              d.branch ?? t.branch,
            ])
          : undefined;
      if (destination && this.publishing.has(destination))
        throw Error(
          "Another task is updating this branch. Refresh the PR before continuing.",
        );
      if (destination) this.publishing.add(destination);
      this.checking.add(t.id);
      try {
        if (a.type === "prepareDelivery")
          await this.deliveries.reconcileFeature(t, () => this.persist(t));
        if (a.type === "prepareDelivery" || a.type === "confirmDelivery")
          await this.updates.preflight(t);
        const preview = await this.deliveries.act(
          t,
          a,
          () => this.persist(t),
          () => {
            this.begin(t, true, { prepare: (next) => archiveRound(next, []) });
          },
        );
        return { tasks: this.list(), preview };
      } finally {
        if (destination) this.publishing.delete(destination);
        this.checking.delete(t.id);
      }
    } else if (a.type === "previewReview") {
      verify(t, a);
      const reviewer = assigned(a.reviewer);
      this.agent(t, reviewer);
      return {
        tasks: this.list(),
        reviewPreview: reviewPreview(
          t,
          reviewer,
          this.memories?.resolve(t, this.memories.task(t), a.memory),
        ),
      };
    } else if ("serial" in a) {
      await this.reviewAction(t, a);
    } else if (a.type === "linkIssue" || a.type === "unlinkIssue") {
      if (!t.local) throw Error("Choose a local task.");
      const keep = () =>
        (t.links ?? []).filter(
          (l) => l.id !== a.issueId || !sameScope(l.scope, a.scope),
        );
      if (a.type === "linkIssue") {
        const { id, key, display, title } = await this.issue(a.scope, a.key);
        if (id !== a.issueId || !this.list().includes(t))
          throw Error("The issue or task changed. Refresh and try again.");
        t.links = [...keep(), { scope: a.scope, id, key, display, title }];
      } else t.links = keep();
      this.persist(t);
    } else if (a.type === "stop") {
      if (!a.operation || a.operation !== t.operation || !this.runs.has(t.id))
        throw Error("This operation already ended or changed.");
      this.runs.get(t.id)?.abort();
    } else if (a.type === "open") {
      if (!t.approved || !open) throw Error("No worktree yet.");
      const error = await open(t.folder);
      if (error) throw Error(error);
    } else if (a.type === "refresh") {
      if (t.phase !== "review" || this.runs.has(t.id))
        throw Error("Wait for the run to finish.");
      await this.refresh(t);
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
        const provider = this.agent(t);
        this.checking.add(t.id);
        try {
          await provider.verify?.(AbortSignal.timeout(20000));
          await verifyProject(t);
          if (t.checkoutIdentity && !t.fix && !t.sourceSession)
            await verifyRepository({
              root: t.root,
              identity: t.checkoutIdentity,
              info: t,
            });
          if (
            !this.list().includes(t) ||
            t.phase !== "draft" ||
            t.version !== a.version
          )
            throw Error("The task changed. Review the plan again.");
          this.memories?.resolve(t, this.memories.task(t), a.memory);
          await this.queue.approve(
            t,
            options(t, a.options),
            a.queueIfBusy ?? true,
            a.memory?.refs.length ? a.memory : undefined,
            a.schedule,
          );
        } finally {
          this.checking.delete(t.id);
        }
      } else if (a.type === "save" || a.type === "discuss") {
        if (a.executor) {
          if (
            !t.sourceSession ||
            t.version ||
            t.messages.length ||
            t.approved ||
            t.fix ||
            t.executor
          )
            throw Error("This task already has an implementing agent.");
          const choice = assigned(a.executor);
          this.agent(t, choice);
          if (
            a.type === "save" &&
            JSON.stringify(plan) === JSON.stringify(t.plan)
          )
            throw Error(
              "Save a plan or send planning guidance to assign an agent.",
            );
          if (a.type === "discuss" && !a.instruction?.trim())
            throw Error("Send planning guidance to assign an agent.");
          // Publish the assignment only after durable storage succeeds.
          const next = { ...t, executor: choice };
          this.store.save(next);
          t.executor = choice;
        }
        if (a.type === "discuss") this.agent(t);
        if (JSON.stringify(plan) !== JSON.stringify(t.plan)) {
          t.awaitingInput = false;
          t.plan = plan;
          t.version++;
          t.updated = Date.now();
          this.persist(t);
        }
        if (a.type === "discuss" && a.instruction?.trim())
          this.begin(t, false, {
            memory: a.memory,
            instruction: a.instruction.trim(),
          });
      }
    }
    return { tasks: this.list() };
  }
  // Stage review history, approvals and run state together. A failed save
  // must leave the previous task retryable and no live controller behind.
  private register(t: Task, prepare: (next: Task) => void) {
    const next = structuredClone(t);
    prepare(next);
    next.started = Date.now();
    next.operation = randomUUID();
    next.error = undefined;
    this.store.save(next);
    Object.assign(t, next);
    if (!this.tasks.includes(t)) this.tasks.unshift(t);
    const ctrl = new AbortController();
    this.runs.set(t.id, ctrl);
    this.notify();
    return ctrl;
  }
  private begin(
    t: Task,
    implement: boolean,
    {
      instruction,
      feedback,
      memory = implement && feedback === undefined ? t.memory : undefined,
      policy = { repairs: 0 },
      mode = "start",
      prepare,
    }: {
      instruction?: string;
      memory?: Selection;
      feedback?: string;
      policy?: RunOptions;
      mode?: "start" | "resume" | "fix" | "rerun";
      prepare?: (next: Task) => void;
    },
  ) {
    if (implement) this.queue.ensureExclusive(t);
    if (implement && this.queue.full)
      throw Error(
        "All coding slots are busy. Retry when a run finishes or pauses.",
      );
    const p = this.agent(t);
    const turn = this.memories?.turn(
      t,
      this.memories.task(t),
      memory,
      implement ? (feedback ?? "") : (instruction ?? ""),
      { kind: feedback ? "review" : "task", id: t.id },
    );
    const ctrl = this.register(t, (next) => {
      prepare?.(next);
      if (implement) {
        next.memory = memory?.refs.length ? memory : undefined;
        next.approved = next.version;
        if (mode !== "resume") {
          if (next.recovery) next.recovery.proposal = undefined;
          beginRun(next, policy, mode, instruction);
        }
        next.phase =
          next.run?.step === "setup"
            ? "preparing"
            : next.run?.step === "check"
              ? "testing"
              : "implementing";
      } else {
        next.phase = "planning";
        if (instruction)
          next.messages.push({ role: "user", text: instruction });
      }
      next.updated = Date.now();
    });
    void this.run(t, p, ctrl.signal, implement, turn);
  }
  private async run(
    t: Task,
    p: AgentProvider,
    signal: AbortSignal,
    implement: boolean,
    turn: Turn,
  ) {
    const log = (line: string) => {
      t.events.push(line);
      this.persist(t);
    };
    try {
      if (implement) {
        await executeRun(t, p, this.runner, this.tools, signal, {
          turn,
          save: () => this.persist(t),
          notify: this.notify,
          log,
        });
      } else {
        if (!t.version) {
          t.project ??= await this.projects?.resolve(
            t,
            t.feature?.start ?? t.base.sha,
          );
          if (t.project)
            t.plan.checks = mergeChecks(
              projectChecks(t.project),
              t.plan.checks,
            );
          try {
            t.recipe = t.project ? undefined : await this.tools.detect(t);
          } catch (e) {
            t.setupIssue = describe(e);
          }
        }
        await work(t, p, signal, log, false, undefined, turn);
        signal.throwIfAborted();
        t.version++;
      }
    } catch (e) {
      t.error = signal.aborted
        ? implement
          ? "Stopped. Partial work is preserved."
          : "Planning stopped."
        : describe(e);
    } finally {
      if (t.phase === "paused") {
        this.runs.delete(t.id);
        this.persist(t);
        this.queue.dispatch();
        return;
      }
      if (implement && t.run) {
        if (t.error) t.run.reason = t.error;
        if (t.run.reason) t.events.push(t.run.reason);
      }
      recordReplies(
        t,
        undefined,
        "This pass stopped before the agent replied. Check the changes and request another pass if needed.",
      );
      // A delayed progress event can read list() during the Git snapshot.
      // Expose review only when its revision and actions are both ready.
      if (implement) await this.capture(t);
      if (t.combined) await this.checkInputs(t).catch(() => {});
      this.runs.delete(t.id);
      t.phase = implement ? "review" : "draft";
      t.updated = Date.now();
      this.persist(t);
      if (implement) this.queue.dispatch();
    }
  }
}
