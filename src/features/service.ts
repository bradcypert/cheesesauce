import { checkText } from "../delivery/git";
import { testTogether, verifyCandidates } from "./integration";
import {
  verified,
  requirements,
  type Reference,
  type Binding,
} from "./repositories";
import type { Projects } from "../projects/service";
import type { CheckRunner } from "../tasks/checks";
import type { Dependencies } from "../dependencies/service";
import { blob, manifest } from "../tasks/git";
import { repositoryIdentity } from "../explore/repository";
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
  private checks = new Map<string, AbortController>();
  private records: Feature[];
  private locked = new Set<string>();
  constructor(
    private store: TaskStore,
    private list: () => Task[],
    private active: (f: Feature) => boolean,
    private factory: Factory,
    private add: (t: Task) => void,
    private projects?: Projects,
    private runner?: CheckRunner,
    private dependencies?: Dependencies,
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
  recordMerge(id: string, merge: import("./merges").MergeBatch) {
    const f = this.get(id);
    if (!this.store.saveFeature) throw Error("Feature storage is unavailable.");
    this.store.saveFeature({ ...f, merge });
    // Recording progress does not change the plan or invalidate a running check.
    f.merge = merge;
  }
  private async bind(f: Feature): Promise<Feature> {
    if (!f.projects) return { ...f, bindings: undefined };
    const projects = this.projects;
    if (!projects) throw Error("Connect saved projects first.");
    const bindings: Binding[] = [];
    for (const project of f.projects) {
      const repo = await projects.checkout(f, project.id, project.version);
      const base = project.base;
      if (
        !repo.branches.some((b) => same(b, base)) ||
        bindings.some(
          (b) =>
            b.root === repo.root ||
            (repo.remote &&
              b.setup.remote?.toLowerCase() === repo.remote.toLowerCase()),
        )
      )
        throw Error(
          "Choose distinct repositories and refresh the selected branches.",
        );
      const identity = await repositoryIdentity(repo.root);
      const setup = await projects.resolve({
        ...f,
        root: repo.root,
        checkoutIdentity: identity,
        base,
      });
      if (
        !setup ||
        setup.id !== project.id ||
        setup.version !== project.version ||
        setup.name !== project.name
      )
        throw Error("Review the current saved project and setup.");
      bindings.push({ root: repo.root, identity, setup });
    }
    if (
      !bindings.some(
        (b, i) =>
          b.root === f.root &&
          b.identity === f.source.identity &&
          same(f.projects![i].base, f.base),
      )
    )
      throw Error("Include the original saved checkout and starting branch.");
    return { ...f, bindings };
  }
  async fromIdea(
    i: import("../ideas/model").Idea,
    root: string,
    base: Feature["base"],
    identity: string,
    plan: import("./model").Breakdown,
    project: import("../projects/model").Snapshot,
    scopes?: import("./approval").Scope[],
    verify?: () => void,
  ) {
    if (this.records.some((f) => f.id === i.id))
      throw Error("This idea already has a feature.");
    const record: Feature = {
      ...validateBreakdown(plan, true),
      id: i.id,
      root,
      base,
      version: 1,
      updated: Date.now(),
      provider: i.provider,
      account: i.account,
      model: i.model,
      source: { idea: i.id, message: 0, edits: 0, identity },
      batch: scopes
        ? { version: 1, ideaVersion: i.version, project, scopes, holds: [] }
        : undefined,
    };
    if (record.projects) {
      const bound = await this.bind(record);
      verify?.();
      if (this.records.some((f) => f.id === i.id))
        throw Error("This idea already has a feature.");
      return this.save(bound);
    }
    return this.save(record);
  }
  async batchRepositories(f: Feature) {
    if (!this.projects)
      throw Error("Save the feature checkout in Projects first.");
    if (f.projects) {
      const current = await this.bind(f);
      if (!same(current.bindings, f.bindings))
        throw Error("Repository settings changed. Reopen the feature.");
      return current.bindings!.map((b, i) => ({
        ...b,
        base: f.projects![i].base,
      }));
    }
    const setup = await this.projects.resolve({
      ...f,
      checkoutIdentity: f.source.identity,
    });
    if (!setup)
      throw Error(
        "Save this checkout in Projects first. Your feature is saved.",
      );
    const repo = await this.projects.checkout(f, setup.id, setup.version);
    if (repo.root !== f.root || !repo.branches.some((b) => same(b, f.base)))
      throw Error(
        "The feature branch moved. Review its starting commit before batch approval.",
      );
    return [{ root: f.root, identity: f.source.identity, setup, base: f.base }];
  }
  async verifyBatchInputs(f: Feature, steps: Step[]) {
    const required = new Set(
      steps.flatMap((s) => parents(f, s).map((p) => p.key)),
    );
    const acceptedInputs = progress(f, this.list()).flatMap((row) =>
      required.has(row.s.key) && row.ok ? [row.task!] : [],
    );
    await verifyInputs(acceptedInputs, acceptedInputs.map(input));
  }
  installBatch(f: Feature, batch: NonNullable<Feature["batch"]>) {
    if (this.get(f.id) !== f || this.locked.has(f.id))
      throw Error("The feature changed or is busy. Review the current batch.");
    this.save({ ...f, batch, updated: Date.now() });
  }
  holdStep(f: Feature, key: string, reason: string, recheck?: number) {
    if (!f.batch || this.get(f.id) !== f || !this.store.saveFeature) return;
    const batch = {
      ...f.batch,
      holds: [...f.batch.holds, { key, reason, recheck }],
    };
    this.store.saveFeature({ ...f, batch });
    f.batch = batch;
  }
  async fromBacklog(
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
    const feature = await this.bind({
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
    });
    if (this.records.some((f) => f.id === id))
      throw Error("This feature has already been saved.");
    return this.save(feature, sharing);
  }
  private save(f: Feature, sharing?: import("./share-model").RecordData) {
    if (!this.store.saveFeature || !this.active(f))
      throw Error("Feature storage is unavailable.");
    for (const s of f.steps)
      if (s.existing) {
        const t = this.list().find((x) => x.id === s.existing);
        if (
          !t ||
          t.archived ||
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
  async create(o: Owner, c: RepositoryContext, a: Create) {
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
    const feature = await this.bind({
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
    if (this.records.some((f) => f.id === feature.id))
      throw Error("This feature has already been saved.");
    return this.save(feature);
  }
  private current(f: Feature, s: Step) {
    const row = progress(f, this.list()).find((r) => r.s === s)!;
    if (row.blocked.length)
      throw Error(row.status + ". Accept the prerequisites locally first.");
    return row;
  }
  group(id: string, picks: Picked[]) {
    const f = this.get(id);
    const all = progress(f, this.list());
    if (!Array.isArray(picks) || !picks.length)
      throw Error("Choose repository contributions.");
    const project = all.find((r) => r.task?.id === picks[0]?.id)?.s.project;
    const rows = all.filter((r) => r.s.project === project);
    if (f.projects && !project)
      throw Error("Select current contributions from one repository.");
    if (
      !rows.length ||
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
      if (f.projects) {
        if (this.checks.has(f.id)) throw Error("Wait for the shared check.");
        const project = f.bindings!.find((b) => b.root === t.root)?.setup.id;
        if (!project || combinedFor(f, this.list(), project) !== t)
          throw Error("Open the current candidate from the feature.");
        if (delivery) {
          if (!verified(f, this.list()))
            throw Error(
              "Pass the shared integration check on these revisions before publishing.",
            );
          const result = f.history![0];
          await verifyCandidates(f, this.list, result.inputs, result.plan);
          if (this.get(f.id) !== f || this.checks.has(f.id))
            throw Error("Review the latest integration check.");
        }
      }
      if (
        delivery &&
        (t.changed ||
          (f.projects ? requirements(f, t.project!.id) : f.checks).some(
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
            other !== t &&
            other.root === t.root &&
            other.combined?.feature === f.id &&
            started(other),
        )
      )
        throw Error("Delivery already started on another combined result.");
    }
    if (!m) return;
    const f = this.get(m.id),
      s = f.steps.find((x) => x.key === m.key);
    if (!s) throw Error("This task was removed from the feature.");
    if (
      t.queue &&
      m.batch &&
      (!f.batch ||
        f.batch.holds.some(
          (h) =>
            h.key === m.key &&
            !(m.inputApproval && m.inputApproval === h.recheck),
        ))
    )
      throw Error("The approved feature plan changed.");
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
    await verifyInputs(tasks, picks);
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
    a: Exclude<FeatureAction, { type: "featureDiff" | "distribute" }>,
    stage?: (t: Task) => void,
  ): Promise<Result> {
    const result = () => ({ tasks: this.list(), features: this.all() });
    if (a.type === "features") return result();
    const f = this.get(a.feature);
    if (a.type === "stopIntegration") {
      this.checks.get(f.id)?.abort();
      return result();
    }
    if (f.version !== a.version || this.locked.has(f.id))
      throw Error("The feature changed or is busy. Reopen it.");
    if (a.type === "editFeature") {
      const plan = validateBreakdown(a.plan, !!f.source.idea);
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
      const next = await this.bind({
        ...f,
        ...plan,
        updated: Date.now(),
        version: f.version + 1,
      });
      if (
        this.get(f.id) !== f ||
        this.locked.has(f.id) ||
        this.list().some((t) => t.combined?.feature === f.id && started(t))
      )
        throw Error("The feature changed. Reopen it.");
      if (f.batch) {
        const holds = f.batch.holds.map((h) => ({ ...h }));
        for (const step of next.steps) {
          if (!f.batch.scopes.some((scope) => scope.key === step.key)) continue;
          const changed = [...parents(next, step), step].some((s) => {
            const previous = f.steps.find((x) => x.key === s.key);
            return !previous || spec(previous, f) !== spec(s, next);
          });
          const hold = holds.find((h) => h.key === step.key);
          if (changed) {
            const invalid = {
              key: step.key,
              reason: "The approved scope or a prerequisite changed.",
              recheck: undefined,
            };
            if (hold) Object.assign(hold, invalid);
            else holds.push(invalid);
          } else if (
            hold?.recheck === f.version &&
            !taskFor(f, step, this.list())
          )
            hold.recheck = next.version;
        }
        next.batch = { ...f.batch, holds };
      }
      this.save(next);
      return result();
    }
    this.locked.add(f.id);
    try {
      if (a.type === "integration") {
        if (!this.runner || !f.projects)
          throw Error("Open a multi-repository feature.");
        const controller = new AbortController();
        this.checks.set(f.id, controller);
        try {
          const receipt = await testTogether(
            f,
            this.list,
            a.plan,
            a.inputs,
            this.runner,
            this.dependencies,
            controller.signal,
          );
          if (this.get(f.id) !== f) throw Error("Feature changed.");
          this.save({
            ...f,
            history: [receipt, ...(f.history ?? [])].slice(0, 10),
            version: f.version + 1,
            updated: Date.now(),
          });
          return result();
        } finally {
          this.checks.delete(f.id);
        }
      }
      const s = f.steps.find((s) => s.key === a.key);
      if (!s) throw Error("Task unavailable.");
      const binding = f.bindings?.find((b) => b.setup.id === s.project);
      const project = f.projects?.find((p) => p.id === s.project);
      const scope =
        binding && project
          ? {
              ...f,
              root: binding.root,
              base: project.base,
              source: { ...f.source, identity: binding.identity },
            }
          : f;
      await verifyRepository({
        root: scope.root,
        identity: scope.source.identity,
        info: scope,
      });
      const row = this.current(f, s);
      const sources = parents(f, s).map((p) => taskFor(f, p, this.list())!);
      const picks = sources.map(input);
      await verifyInputs(sources, picks);
      const local = sources.filter((t) => t.root === scope.root);
      const external = sources.filter((t) => t.root !== scope.root);
      async function reference(p: Picked, path: string): Promise<Reference> {
        const t = external.find(
          (x) => x.id === p.id && x.revision?.tree === p.tree,
        );
        if (!t || typeof path !== "string")
          throw Error("Select a current external prerequisite.");
        const oid = (await manifest(t, p.tree)).get(path);
        if (!oid)
          throw Error("Choose an ordinary tracked file on this revision.");
        const text = await blob(t, oid);
        checkText(text);
        if (text.length > 32000)
          throw Error("Choose a smaller reference file.");
        return { ...input(t), path, text };
      }
      if (a.type === "featureReference") {
        const ref = await reference(a.input, a.path);
        if (this.get(f.id) !== f || !same(sources.map(input), picks))
          throw Error("Reopen the feature.");
        return { ...result(), reference: ref };
      }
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
      const refs = a.references ?? [];
      if (!Array.isArray(refs) || refs.length > 8)
        throw Error("Select up to eight reference files.");
      const references = await Promise.all(
        refs.map((r) => reference(r, r.path)),
      );
      if (
        !same(references, refs) ||
        references.reduce((n, r) => n + r.text.length, 0) > 64000
      )
        throw Error("Review the reference files again or select less text.");
      if (local.length) {
        const merged = await preview(local, {
          picks: local.map(input),
          resolutions: a.resolutions,
        });
        if (merged.files.some((file) => file.conflict))
          throw Error("Resolve the prerequisite conflicts first.");
        start = await writeTree(local[0], merged.output);
      }
      const id = randomUUID();
      const t = await this.factory(scope, s, id);
      if (t.account !== f.account || t.provider !== f.provider)
        throw Error("Reopen this feature with its original account.");
      if (binding) t.project = structuredClone(binding.setup);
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
        ...(binding
          ? {
              project: s.project,
              external: external.map((t) => t.id),
              references,
            }
          : {}),
        start,
        resolutions: a.resolutions,
        generation: (row.task?.feature?.generation ?? 0) + 1,
      };
      stage?.(t);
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

async function verifyInputs(tasks: Task[], picks: Picked[]) {
  for (const root of new Set(tasks.map((t) => t.root))) {
    const group = tasks.filter((t) => t.root === root);
    await verifySources(
      group,
      group.map((t) => picks[tasks.indexOf(t)]),
    );
  }
}
