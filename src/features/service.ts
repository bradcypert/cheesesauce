import { randomUUID } from "node:crypto";
import { preview, writeTree, replayContribution } from "../combine/merge";
import { verifySources } from "../combine/service";
import { input, type Picked } from "../combine/types";
import type { RepositoryContext } from "../explore/repository";
import { verifyRepository } from "../explore/repository";
import type { Owner, Request } from "../explore/types";
import { git, copyTree } from "../tasks/git";
import type { TaskStore } from "../tasks/service";
import type { Task, Result } from "../tasks/types";
import { emptyReview } from "../review/types";
import {
  combinedFor,
  progress,
  accepted,
  parents,
  spec,
  validateBreakdown,
  taskFor,
  type Feature,
  type FeatureAction,
  type Step,
} from "./model";

type Create = Extract<Request, { type: "saveFeature" }>;
type Prepare = Extract<
  FeatureAction,
  { type: "prepareStep" | "prepareBranch" }
>;
type Factory = (f: Feature, s: Step, id: string) => Promise<Task>;
const started = (t?: Task) =>
  !!(
    t?.delivery?.commits.length ||
    t?.delivery?.pendingCommit ||
    t?.delivery?.pull
  );
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
export class Features {
  private records: Feature[];
  private locked = new Set<string>();
  constructor(
    private store: TaskStore,
    private list: () => Task[],
    private active: (f: Feature) => boolean,
    private factory: Factory,
    private add: (t: Task) => void,
  ) {
    this.records = store.features?.() ?? [];
  }
  get busy() {
    return !!this.locked.size;
  }
  all() {
    return this.records.filter(this.active);
  }
  get(id: string) {
    const f = this.all().find((f) => f.id === id);
    if (!f) throw Error("Reopen the feature with its original account.");
    return f;
  }
  fromBacklog(
    owner: Owner,
    id: string,
    root: string,
    base: Feature["base"],
    identity: string,
    plan: import("./model").Breakdown,
    sharing: import("./share-model").RecordData,
  ) {
    if (this.records.some((f) => f.id === id))
      throw Error("This feature has already been saved.");
    return this.save(
      {
        ...validateBreakdown(plan),
        id,
        version: 1,
        updated: Date.now(),
        root,
        base,
        source: { backlog: true, identity, edits: 0, message: 0 },
        provider: owner.provider,
        account: owner.account,
        model: owner.model,
      },
      sharing,
    );
  }
  private save(f: Feature, sharing?: import("./share-model").RecordData) {
    if (!this.store.saveFeature || !this.active(f))
      throw Error("Feature storage is unavailable.");
    for (const s of f.steps)
      if (s.existing) {
        const t = this.list().find((x) => x.id === s.existing);
        if (
          !t ||
          s.needs.length ||
          t.feature ||
          t.fix ||
          t.combined ||
          t.root !== f.root ||
          t.base.sha !== f.base.sha ||
          t.base.name !== f.base.name ||
          t.provider !== f.provider ||
          t.account !== f.account ||
          t.checkoutIdentity !== f.source.identity
        )
          throw Error(
            "Link a standalone task from the same checkout, account and commit as a starting task.",
          );
      }
    this.store.saveFeature(f, sharing);
    this.records = [f, ...this.records.filter((x) => x.id !== f.id)];
    return f.id;
  }
  create(o: Owner, c: RepositoryContext, a: Create) {
    if (
      !o.session ||
      !Number.isSafeInteger(a.message) ||
      a.message < 0 ||
      !/^[a-f0-9-]{36}$/.test(a.id)
    )
      throw Error("Reopen the discussion.");
    const existing = this.records.find((f) => f.id === a.id);
    if (existing) {
      if (!this.active(existing) || existing.source.session !== o.session)
        throw Error("Generate a new feature.");
      return existing.id;
    }
    return this.save({
      ...validateBreakdown(a.plan),
      id: a.id,
      version: 1,
      updated: Date.now(),
      provider: o.provider,
      account: o.account,
      model: o.model,
      root: c.root,
      base: c.info.base,
      source: {
        session: o.session,
        message: a.message,
        edits: c.files.length,
        identity: c.identity,
      },
    });
  }
  private current(f: Feature, s: Step) {
    const row = progress(f, this.list()).find((r) => r.s === s)!;
    if (row.blocked.length)
      throw Error(row.status + ". Accept the prerequisites locally first.");
    return row;
  }
  group(id: string, picks: Picked[]) {
    const f = this.get(id);
    const rows = progress(f, this.list());
    if (
      rows.length !== picks.length ||
      rows.some(
        (r, i) =>
          !r.ok ||
          r.task!.id !== picks[i].id ||
          r.task!.revision!.tree !== picks[i].tree,
      )
    )
      throw Error(
        "Review and accept all current contributions before testing the feature.",
      );
    return f;
  }
  async verify(t: Task, delivery = false) {
    const m = t.feature,
      g = t.combined;
    if (
      g &&
      !g.feature &&
      delivery &&
      g.sources.some((p) => this.list().some((x) => x.id === p.id && x.feature))
    )
      throw Error(
        "This is a subset test. Use the feature workspace to deliver the full result or individual tasks.",
      );
    if (g?.feature) {
      const f = this.group(g.feature, g.sources);
      if (
        delivery &&
        (t.changed ||
          f.checks.some(
            (cmd) =>
              !t.checks.some((c) => c.command === cmd && c.status === "passed"),
          ) ||
          t.checks.some((c) => c.status !== "passed"))
      )
        throw Error(
          "Verify the current feature checks before publishing. Review the commands in Test feature.",
        );
      if (delivery && f.mode !== "one")
        throw Error("Use separate task PRs or change delivery in the feature.");
      if (
        delivery &&
        this.list().some(
          (other) =>
            other !== t && other.combined?.feature === f.id && started(other),
        )
      )
        throw Error("Delivery already started on another combined result.");
    }
    if (!m) return;
    const f = this.get(m.id),
      s = f.steps.find((x) => x.key === m.key);
    if (!s) throw Error("This task was removed from the feature.");
    const row = this.current(f, s);
    if (row.stale || (m.deliveryOf ? row.branch : row.task) !== t)
      throw Error(
        "Feature inputs changed. Compare and rebuild from the feature.",
      );
    if (delivery && (f.mode !== "separate" || m.start))
      throw Error("Open the feature to prepare the correct delivery branch.");
    if (delivery) {
      const group = combinedFor(f, this.list());
      if (group && group.revision?.tree !== group.combined?.original)
        throw Error(
          "There are edits only in the combined review. Apply them to the relevant task and test the feature again before separate delivery.",
        );
    }
    const picks = [...m.inputs, ...(m.deliveryOf ? [m.deliveryOf] : [])];
    const tasks = picks.map((p) => this.list().find((x) => x.id === p.id)!);
    if (tasks.length) await verifySources(tasks, picks);
    if (
      m.start &&
      (
        await git(t.root, ["rev-parse", "--verify", m.start + "^{tree}"])
      ).trim() !== m.start
    )
      throw Error("Restore the prerequisite tree.");
    if (
      this.get(f.id) !== f ||
      tasks.some((x, i) => !accepted(x) || x.revision!.tree !== picks[i].tree)
    )
      throw Error("The feature changed. Check the prerequisites.");
    if (
      delivery &&
      m.deliveryOf &&
      t.plan.checks.length &&
      (!t.checks.length ||
        t.changed ||
        t.checks.some((c) => c.status !== "passed"))
    )
      throw Error("Run the checks on this delivery branch before publishing.");
  }
  async handle(
    a: Exclude<FeatureAction, { type: "featureDiff" }>,
  ): Promise<Result> {
    const result = () => ({ tasks: this.list(), features: this.all() });
    if (a.type === "features") return result();
    const f = this.get(a.feature);
    if (f.version !== a.version || this.locked.has(f.id))
      throw Error("The feature changed or is busy. Reopen it.");
    if (a.type === "editFeature") {
      const plan = validateBreakdown(a.plan);
      if (
        this.list().some(
          (t) =>
            (t.feature?.id === f.id ||
              t.combined?.feature === f.id ||
              f.steps.some((s) => s.existing === t.id)) &&
            started(t),
        )
      )
        throw Error(
          "Delivery has started. Keep the original breakdown and branches.",
        );
      this.save({ ...f, ...plan, updated: Date.now(), version: f.version + 1 });
      return result();
    }
    this.locked.add(f.id);
    try {
      const s = f.steps.find((s) => s.key === a.key);
      if (!s) throw Error("Task unavailable.");
      await verifyRepository({
        root: f.root,
        identity: f.source.identity,
        info: f,
      });
      const row = this.current(f, s);
      const sources = parents(f, s).map((p) => taskFor(f, p, this.list())!);
      const picks = sources.map(input);
      if (sources.length) await verifySources(sources, picks);
      if (a.type === "prepareBranch")
        return await this.branch(f, s, a, sources, picks);
      if (row.task && !row.stale) return { ...result(), id: row.task.id };
      if (
        s.existing ||
        !same(picks, a.inputs) ||
        !Array.isArray(a.resolutions) ||
        a.resolutions.length > 660
      )
        throw Error("Review the current prerequisites.");
      let start: string | undefined;
      if (sources.length) {
        const merged = await preview(sources, {
          picks,
          resolutions: a.resolutions,
        });
        if (merged.files.some((file) => file.conflict))
          throw Error("Resolve the prerequisite conflicts first.");
        start = await writeTree(sources[0], merged.output);
      }
      const id = randomUUID();
      const t = await this.factory(f, s, id);
      if (start)
        await git(t.root, [
          "update-ref",
          "refs/cheesesauce/inputs/" + id,
          start,
          "",
        ]);
      this.current(f, s);
      if (this.get(f.id) !== f || !same(sources.map(input), picks))
        throw Error("A prerequisite changed during preparation.");
      t.feature = {
        id: f.id,
        key: s.key,
        spec: spec(s, f),
        inputs: picks,
        start,
        resolutions: a.resolutions,
        generation: (row.task?.feature?.generation ?? 0) + 1,
      };
      this.add(t);
      return { ...result(), id };
    } finally {
      this.locked.delete(f.id);
    }
  }
  private async branch(
    f: Feature,
    s: Step,
    a: Extract<Prepare, { type: "prepareBranch" }>,
    sources: Task[],
    inputs: Picked[],
  ): Promise<Result> {
    const rows = progress(f, this.list()),
      row = this.current(f, s),
      source = row.task;
    if (
      !source?.feature?.start ||
      !row.ok ||
      !same(input(source), a.source) ||
      f.mode !== "separate"
    )
      throw Error("Accept this contribution and select separate PRs first.");
    if (row.branch) return { tasks: this.list(), id: row.branch.id };
    await verifySources([source], [a.source]);
    const name = f.base.name;
    if (name === "HEAD" || name === "Commit")
      throw Error("Choose a named target branch.");
    const target = (
      await git(f.root, [
        "rev-parse",
        "--verify",
        "refs/heads/" + name + "^{commit}",
      ])
    ).trim();
    for (const p of sources) {
      const r = rows.find((r) => r.task === p)!;
      const sha = r.branch?.delivery?.lifecycle?.mergeSha;
      if (
        !r.merged ||
        !sha ||
        !/^[a-f0-9]{40,64}$/.test(sha) ||
        r.branch?.delivery?.destination?.base !== name
      )
        throw Error(
          "Refresh the merged PR for " +
            p.issue.title +
            " targeting " +
            name +
            ".",
        );
      await git(f.root, ["merge-base", "--is-ancestor", sha, target]).catch(
        () => {
          throw Error(
            "Update your local " + name + " to include " + p.issue.title + ".",
          );
        },
      );
    }
    const start = source.feature.start;
    const paths = (
      await git(f.root, ["diff", "--name-only", "-z", f.base.sha, start, "--"])
    )
      .split("\0")
      .filter(Boolean);
    const diff = await git(f.root, [
      "--literal-pathspecs",
      "diff",
      "--no-ext-diff",
      "--no-textconv",
      start,
      target,
      "--",
      ...paths,
    ]);
    if (!a.target) return { tasks: this.list(), tip: target, diff };
    if (a.target !== target)
      throw Error("Target moved. Review the latest changes.");
    const resolutions = a.resolutions ?? [];
    if (!Array.isArray(resolutions) || resolutions.length > 60)
      throw Error("Review the target again.");
    const contribution = await replayContribution(source, target, resolutions);
    if (contribution.files.length)
      return {
        tasks: this.list(),
        tip: target,
        group: {
          stamp: target,
          files: contribution.files,
          changes: contribution.output.length,
        },
      };
    if (!contribution.output.length)
      throw Error("There are no remaining changes to publish on this target.");
    const t = await this.factory(f, s, randomUUID());
    t.base = { name, sha: target };
    t.issue.title += " · Delivery";
    t.issue.version = target;
    const tree = await writeTree(t, contribution.output);
    t.feature = {
      id: f.id,
      key: s.key,
      generation: 1,
      spec: spec(s, f),
      inputs,
      deliveryOf: input(source),
      resolutions,
    };
    t.revision = await copyTree(t, tree);
    t.review = emptyReview();
    t.phase = "review";
    t.version = 1;
    t.approved = 1;
    t.project = source.project;
    t.plan = { ...source.plan, files: contribution.output.map((x) => x.path) };
    t.checks = t.plan.checks.map((command) => ({
      command,
      status: "skipped",
      output: "",
    }));
    this.current(f, s);
    if (
      this.get(f.id) !== f ||
      !accepted(source) ||
      !same(input(source), a.source) ||
      !same(sources.map(input), inputs)
    )
      throw Error("Review the updated inputs.");
    this.add(t);
    return { tasks: this.list(), id: t.id };
  }
}
