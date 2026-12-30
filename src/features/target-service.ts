import path from "node:path";
import { randomUUID } from "node:crypto";
import { digest, replayContribution, writeTree } from "../combine/merge";
import { suggest, verifyCombined } from "../combine/service";
import type { Resolution } from "../combine/types";
import { checkText, origin } from "../delivery/git";
import type { Deliveries } from "../delivery/service";
import { verifyRepository } from "../explore/repository";
import { mergeChecks, projectChecks } from "../projects/model";
import type { Projects } from "../projects/service";
import { validate } from "../tasks/agent";
import { archiveRound } from "../review/service";
import { describe } from "../session";
import { blob, copyTree, git, manifest, snapshot } from "../tasks/git";
import type { Task, Result } from "../tasks/types";
import type { AgentProvider } from "../provider";
import type { Toolchain } from "../tasks/toolchains";
import { combinedFor, progress, type Feature } from "./model";
import type { Features } from "./service";
import type { Comparison, Impact, UpdateAction } from "./updates";

const stale = "The target or review changed. Compare the latest update again.";
const diff = [
  "diff",
  "--no-ext-diff",
  "--no-textconv",
  "--no-color",
  "--no-renames",
];
const ids = (f: Feature): (string | undefined)[] =>
  f.projects?.map((p) => p.id) ?? [undefined];

function members(f: Feature, list: Task[], project?: string) {
  const i = f.projects?.findIndex((p) => p.id === project) ?? -1;
  const binding = f.bindings?.[i],
    p = f.projects?.[i];
  const task = combinedFor(f, list, project);
  return {
    root: binding?.root ?? f.root,
    identity: binding?.identity ?? f.source.identity,
    name: p?.name ?? path.basename(f.root),
    base: task?.base ?? p?.base ?? f.base,
    task,
    binding,
  };
}
export class TargetUpdates {
  private scans = new Map<string, Promise<Impact[]>>();
  private cache = new Map<string, { at: number; rows: Impact[] }>();
  private requests = new Map<string, AbortController>();
  constructor(
    private features: Features,
    private list: () => Task[],
    private deliveries: Deliveries | undefined,
    private projects: Projects | undefined,
    private tools: Toolchain,
    private agent: (t: Task) => AgentProvider,
    private persist: (t: Task) => void,
  ) {}
  cancel(stamp: string) {
    this.requests.get(stamp)?.abort();
  }
  close() {
    for (const c of this.requests.values()) c.abort();
    this.cache.clear();
  }
  // Observations use only committed objects and the last captured candidate.
  // Never refresh a working tree, run a setup command or call an agent here.
  private async observe(f: Feature, project?: string, comparing = false) {
    const list = this.list();
    const {
      root,
      identity,
      task: t,
      name,
      base,
      binding,
    } = members(f, list, project);
    const d = t?.delivery,
      published = d?.pushed;
    const row: Impact = {
      feature: f.id,
      project,
      name,
      base,
      task: t?.id,
      checked: Date.now(),
      checks: t?.plan.checks ?? [],
      references: [],
    };
    try {
      if (["HEAD", "Commit"].includes(base.name))
        throw Error("Choose a named target branch.");
      await verifyRepository({ root, identity, info: { base } });
      await git(root, ["check-ref-format", "refs/heads/" + base.name]);
      row.local =
        (
          await git(root, [
            "rev-parse",
            "--verify",
            "refs/heads/" + base.name + "^{commit}",
          ]).catch(() => "")
        ).trim() || undefined;
      const repository = await origin({ folder: root }).catch(() => undefined);
      if (
        (d?.destination || binding?.setup.remote || t?.repositoryName) &&
        (!repository ||
          repository.toLowerCase() !==
            (
              d?.destination?.repository ??
              binding?.setup.remote ??
              t?.repositoryName
            )?.toLowerCase())
      )
        throw Error(
          "The repository destination changed. Check the original connection.",
        );
      if (repository && this.deliveries) {
        const head = d?.commits.at(-1)?.sha ?? base.sha;
        const remote = await this.deliveries.observe(
          {
            repository,
            branch: d?.branch ?? t?.branch ?? "",
            base: base.name,
            start: base.sha,
            head,
            existingPull: d?.pull?.number,
            expected: published,
          },
          root,
        );
        row.remoteChecked = Date.now();
        row.remote = remote.baseHead;
        row.destination = remote.destination;
        row.published = remote.remoteHead;
        if (
          d?.destination &&
          digest(d.destination) !== digest(remote.destination)
        )
          throw Error(
            "The repository, account or visibility changed. Check the original connection.",
          );
        if (
          t &&
          ((remote.remoteHead !== published &&
            !(remote.remoteHead === head && d?.commits.length)) ||
            (d?.pull &&
              (!remote.existing || digest(remote.existing) !== digest(d.pull))))
        )
          throw Error(
            "The PR head or linked branch changed. Review the published commits before continuing.",
          );
        if (
          t &&
          remote.baseHead !== base.sha &&
          (remote.remoteHead !== published || !!remote.existing !== !!d?.pull)
        )
          throw Error(
            "Reconcile the previous publication before updating this branch.",
          );
      } else if (d?.destination)
        throw Error("Reconnect the publishing account to verify this branch.");
      row.target = row.remote ?? row.local;
      const target = row.target;
      if (!target)
        throw Error(
          "The local target branch was deleted or renamed. Restore the named branch.",
        );
      const candidate = t?.revision?.tree;
      if (target !== base.sha) {
        await git(root, [
          "merge-base",
          "--is-ancestor",
          base.sha,
          target,
        ]).catch(() => {
          throw Error(
            "Target history was rewritten or is incomplete. Inspect the branch before continuing.",
          );
        });
        const paths = async (to: string) =>
          (await git(root, [...diff, "--name-only", "-z", base.sha, to, "--"]))
            .split("\0")
            .filter(Boolean);
        row.incoming = await paths(target);
        if (!t) {
          const scope = progress(f, list)
            .filter((r) => r.s.project === project)
            .flatMap((r) => r.task?.plan.files ?? []);
          row.overlaps = row.incoming.filter((p) => scope.includes(p));
        }
        if (t && candidate) {
          const own = new Set(await paths(candidate));
          row.overlaps = row.incoming.filter((p) => own.has(p));
        }
        if (t && candidate && !comparing) {
          const result = await replayContribution(t, target, []);
          row.supplied = result.supplied;
          row.conflicts = result.files.length;
          if (!result.files.length && !result.output.length)
            row.problem =
              "All changes are already on the target. Verify the PR and merge status separately.";
        }
      }
      const sources = progress(f, list)
        .filter((r) => r.s.project === project)
        .map((r) => r.task?.id);
      for (const { task: consumer } of progress(f, list)) {
        if (!consumer) continue;
        for (const ref of consumer.feature?.references ?? []) {
          if (!sources.includes(ref.id)) continue;
          const incoming = row.incoming?.includes(ref.path);
          if (!incoming && !t?.combined?.updates?.length) continue;
          const tree = incoming ? target : candidate;
          if (!tree) continue;
          const oid = (await manifest({ root, base }, tree)).get(ref.path);
          const next = oid ? await blob({ root }, oid) : undefined;
          if (next === ref.text) continue;
          if (next !== undefined) checkText(next);
          const stamp = digest([consumer.id, ref, base.name, next]);
          row.references.push({
            task: consumer.id,
            title: consumer.issue.title,
            path: ref.path,
            previous: ref.text,
            next,
            stamp,
            retained: consumer.feature?.retained?.includes(stamp),
          });
        }
      }
    } catch (e) {
      row.problem = describe(e);
    }
    return row;
  }
  private async scan(f: Feature) {
    const rows: Impact[] = [];
    for (const project of ids(f)) {
      const t = combinedFor(f, this.list(), project);
      if (["merged", "closed"].includes(t?.delivery?.lifecycle?.stage ?? ""))
        continue;
      rows.push(await this.observe(f, project));
    }
    if (this.features.get(f.id) !== f) throw Error(stale);
    return rows;
  }
  async inspect(f: Feature, force = false) {
    if (f.mode !== "one") return [];
    const key = digest([
      f.provider,
      f.account,
      f.id,
      f.version,
      this.list()
        .filter((t) => t.feature?.id === f.id || t.combined?.feature === f.id)
        .map((t) => [
          t.id,
          t.base,
          t.revision?.tree,
          t.review?.serial,
          t.phase,
          t.delivery?.pushed,
          t.delivery?.pendingPush,
          t.delivery?.pull,
          t.delivery?.lifecycle?.stage,
          t.feature?.retained,
        ]),
    ]);
    const last = this.cache.get(key);
    if (!force && last && Date.now() - last.at < 30_000) return last.rows;
    const active = this.scans.get(key);
    if (active && !force) return active;
    const promise = this.scan(f);
    this.scans.set(key, promise);
    try {
      const rows = await promise;
      if (this.scans.get(key) === promise) {
        if (this.cache.size >= 64)
          this.cache.delete(this.cache.keys().next().value!);
        this.cache.set(key, { at: Date.now(), rows });
      }
      return rows;
    } finally {
      if (this.scans.get(key) === promise) this.scans.delete(key);
    }
  }
  async verifyReferences(t: Task) {
    if (!t.feature?.references?.length) return;
    const f = this.features.get(t.feature.id);
    for (const project of ids(f)) {
      const sources = progress(f, this.list()).filter(
        (r) => r.s.project === project,
      );
      if (
        !t.feature.references.some((ref) =>
          sources.some((r) => r.task?.id === ref.id),
        )
      )
        continue;
      const row = await this.observe(f, project, true);
      if (
        row.problem ||
        row.references.some((r) => r.task === t.id && !r.retained)
      )
        throw Error(
          "Review the changed prerequisite files in the feature before reusing this task. " +
            (row.problem ?? ""),
        );
    }
  }
  async preflight(t: Task) {
    if (!t.combined?.feature) return;
    const f = this.features.get(t.combined.feature);
    const rows = await this.inspect(f, true);
    if (!rows.some((row) => row.task === t.id))
      throw Error(
        "Review the current candidate from the feature before delivery.",
      );
    for (const row of rows) {
      if (
        row.problem ||
        row.target !== row.base.sha ||
        row.references.some((x) => !x.retained)
      )
        throw Error(
          row.name +
            " · " +
            (row.problem ??
              "The target branch moved or shared files changed.") +
            " Review update in the feature.",
        );
    }
  }
  private async compare(
    f: Feature,
    t: Task,
    resolutions: Resolution[],
    check?: string,
  ) {
    if (
      f.mode !== "one" ||
      !t.combined ||
      t.combined.feature !== f.id ||
      t.phase !== "review" ||
      !t.revision ||
      !t.review ||
      t.review.reviewing ||
      t.delivery?.pendingCommit ||
      t.delivery?.pendingPush ||
      t.delivery?.pendingDraft ||
      ["merged", "closed"].includes(t.delivery?.lifecycle?.stage ?? "")
    )
      throw Error("Finish the current review or publication first.");
    const project = f.projects ? t.project?.id : undefined;
    if (combinedFor(f, this.list(), project) !== t) throw Error(stale);
    if (!Array.isArray(resolutions) || resolutions.length > 60)
      throw Error("Review the resolutions again.");
    const impact = await this.observe(f, project, true);
    if (impact.problem) throw Error(impact.problem);
    const target = impact.target!;
    if (target === t.base.sha) throw Error(stale);
    const { files, output, supplied } = await replayContribution(
      t,
      target,
      resolutions,
    );
    impact.supplied = supplied;
    impact.conflicts = files.length;
    impact.checks = mergeChecks(
      t.root === f.root ? f.checks : [],
      t.plan.checks,
    );
    if (!files.length && !output.length)
      throw Error(
        "No contribution remains. Verify the PR and merge status separately.",
      );
    const changes = (from: string, to: string, paths: string[] = []) =>
      git(t.root, ["--literal-pathspecs", ...diff, from, to, "--", ...paths]);
    const incoming = await changes(t.base.sha, target);
    const unpublished = t.delivery?.pushed
      ? await changes(t.delivery.pushed, t.revision.tree)
      : undefined;
    const comparison: Comparison = {
      impact,
      incoming,
      unpublished,
      files,
      setup: [],
      stamp: "",
    };
    let projectSetup = t.project,
      recipe: Task["recipe"];
    if (!files.length) {
      const tree = await writeTree(
        { ...t, base: { ...t.base, sha: target } },
        output,
      );
      comparison.tree = tree;
      comparison.patch = await changes(target, tree);
      comparison.delta = await changes(t.revision.tree, tree, [
        ...new Set([...output.map((o) => o.path), ...(impact.overlaps ?? [])]),
      ]);
      if (t.project) {
        projectSetup = await this.projects?.resolve(t, tree);
        if (!projectSetup || projectSetup.id !== t.project.id)
          throw Error("Reconnect the saved project and review setup.");
        if (digest(projectSetup) !== digest(t.project))
          comparison.setup.push(
            "Project settings, tools or dependency inputs changed.",
          );
        for (const x of projectSetup.targets) {
          if (x.restore)
            comparison.setup.push(
              x.manager +
                " · " +
                x.dir +
                " · Restore offline" +
                (x.problem ? " · " + x.problem : ""),
            );
        }
        impact.checks = mergeChecks(projectChecks(projectSetup), impact.checks);
      } else if (t.installed || t.run?.options.setup) {
        recipe = await this.tools.detect({
          ...t,
          base: { ...t.base, sha: tree },
        });
        if (!recipe) throw Error("Review the updated npm dependency setup.");
        comparison.setup.push(recipe.command);
      }
    }
    if (check !== undefined) {
      checkText(check);
      impact.checks = mergeChecks(
        impact.checks,
        validate({ body: "", files: [], checks: [check] }).checks,
      );
    }
    comparison.stamp = digest([
      f.id,
      f.version,
      t.id,
      t.base,
      t.review.serial,
      t.revision.tree,
      t.combined,
      t.delivery,
      impact.local,
      impact.remote,
      impact.destination,
      impact.published,
      impact.checks,
      projectSetup,
      recipe,
      resolutions,
      comparison.tree,
    ]);
    return { comparison, output, projectSetup, recipe };
  }
  async handle(a: UpdateAction): Promise<Result> {
    const f = this.features.get(a.feature);
    if (a.type === "incomingTarget") {
      if (!ids(f).includes(a.project) || f.mode !== "one") throw Error(stale);
      const row = await this.observe(f, a.project);
      if (!row.target || row.target !== a.target || !row.incoming)
        throw Error(stale);
      const { root } = members(f, this.list(), a.project);
      const patch = await git(root, [...diff, row.base.sha, row.target, "--"]);
      if (this.features.get(f.id) !== f) throw Error(stale);
      return { tasks: [], diff: patch };
    }
    if (a.type === "observeTargets") {
      const impacts = await this.inspect(f, a.force);
      if (this.features.get(f.id) !== f) throw Error(stale);
      return { tasks: [], impacts };
    }
    const t = this.list().find((t) => t.id === a.id);
    if (!t) throw Error(stale);
    if (a.type === "retainReference") {
      const row = (await this.inspect(f, true))
        .flatMap((r) => r.references)
        .find((r) => r.task === t.id && r.stamp === a.stamp);
      if (
        !row ||
        t.feature?.id !== f.id ||
        !["draft", "review"].includes(t.phase)
      )
        throw Error("Dequeue or finish the task and review the current files.");
      const next = {
        ...t,
        feature: {
          ...t.feature,
          retained: [...new Set([...(t.feature.retained ?? []), row.stamp])],
        },
      };
      this.persist(next);
      Object.assign(t, next);
      return { tasks: this.list() };
    }
    if (a.type === "resolveTarget") {
      if (this.requests.has(a.stamp)) throw Error(stale);
      const controller = new AbortController();
      this.requests.set(a.stamp, controller);
      try {
        const { comparison } = await this.compare(f, t, a.resolutions, a.check);
        controller.signal.throwIfAborted();
        const file = comparison.files.find((x) => x.conflict?.key === a.key);
        if (
          !file?.conflict ||
          comparison.stamp !== a.stamp ||
          this.features.get(f.id) !== f
        )
          throw Error(stale);
        const suggestion = await suggest(
          this.agent(t),
          t,
          file.path,
          file.conflict,
          a.instruction,
          controller.signal,
        );
        if (this.features.get(f.id) !== f) throw Error(stale);
        return { tasks: this.list(), suggestion };
      } finally {
        this.requests.delete(a.stamp);
      }
    }
    const prepared = await this.compare(f, t, a.resolutions, a.check);
    const { comparison: c } = prepared;
    if (this.features.get(f.id) !== f) throw Error(stale);
    if (a.type === "compareTarget")
      return { tasks: this.list(), comparison: c };
    if (a.stamp !== c.stamp) throw Error(stale);
    if (a.type !== "applyTarget" || !c.tree || !c.patch || c.files.length)
      throw Error("Resolve the conflicts before updating.");
    if (!c.impact.checks.length)
      throw Error("Add a local check before approving this update.");
    await this.features.verify(t);
    await verifyCombined(t, this.list);
    if ((await snapshot(t)).tree !== t.revision!.tree)
      throw Error(
        "Files changed. Refresh the combined review before updating.",
      );
    // Retain the previous worktree. The new local branch starts at the published
    // tip for a merge, while the review patch is relative to the new target.
    const next = structuredClone(t);
    const workspace = randomUUID(),
      target = c.impact.target!;
    const d = next.delivery;
    (next.combined!.updates ??= []).push({
      workspace,
      offline: !!(t.installed || t.run?.options.setup),
      featureVersion: f.version,
      old: t.base,
      tree: t.revision!.tree,
      folder: t.folder,
      branch: t.branch,
      delivery: t.delivery,
      target,
      candidate: c.tree,
      resolutions: a.resolutions,
      at: Date.now(),
    });
    archiveRound(next, []);
    for (const round of next.review!.history) round.base ??= t.base.sha;
    delete next.review!.pending;
    next.base = { name: t.base.name, sha: target };
    next.restoredWorkspace = undefined;
    next.folder = path.join(path.dirname(t.folder), workspace);
    next.branch = "cheesesauce/" + workspace.slice(0, 12);
    if (d?.pushed) {
      const index = d.commits.findIndex((x) => x.sha === d.pushed);
      if (index < 0)
        throw Error("Verify the published branch history before proceeding.");
      d.commits = d.commits.slice(0, index + 1);
      d.branch ??= t.branch;
      d.mergeParent = target;
    } else next.delivery = undefined;
    next.project = prepared.projectSetup;
    next.recipe = prepared.recipe;
    next.installed = undefined;
    next.error = undefined;
    if (next.run) (next.pastRuns ??= []).push(next.run);
    next.run = undefined;
    next.plan = {
      ...next.plan,
      files: prepared.output.map((o) => o.path),
      checks: c.impact.checks,
    };
    next.checks = next.plan.checks.map((command) => ({
      command,
      status: "skipped",
      output: "",
    }));
    next.changed = true;
    next.combined!.original = c.tree;
    next.revision = await copyTree(next, c.tree, next.delivery?.pushed);
    next.revision.delta = c.delta;
    next.events.push(
      "Updated " +
        t.base.name +
        " from " +
        t.base.sha.slice(0, 10) +
        " to " +
        target.slice(0, 10) +
        ". Original worktree retained at " +
        t.folder,
    );
    next.updated = Date.now();
    await verifyCombined(t, this.list);
    if (
      (await snapshot(t)).tree !== t.revision!.tree ||
      (await this.compare(f, t, a.resolutions, a.check)).comparison.stamp !==
        a.stamp ||
      this.features.get(f.id) !== f
    )
      throw Error(stale);
    this.persist(next);
    Object.assign(t, next);

    this.cache.clear();
    return { id: t.id, tasks: this.list() };
  }
}
