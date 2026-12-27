import type { Task } from "../tasks/types";
import { snapshot } from "../tasks/git";
import type { Toolchain } from "../tasks/toolchains";
import { scan } from "../projects/discovery";
import { targetFor, type Target } from "../projects/model";
import { verifyProject } from "../projects/runner";

// Only the paused task's pinned tree can supply package names and destinations.
// A revised lockfile may change dependency pins, never the commands or toolchain.
export async function taskDependencies(
  t: Task,
  tools: Toolchain,
  signal: AbortSignal,
  active: () => boolean,
  approval?: string,
) {
  const r = t.run!;
  const tree = r.tree;
  if (
    !tree ||
    !tools.dependencies ||
    !(
      (r.step === "check" && t.project) ||
      (r.step === "setup" && t.recipe && r.options.setup === "offline")
    )
  )
    throw Error("No restore to review.");
  const unchanged = async () => {
    if (!active() || (await snapshot(t)).tree !== tree)
      throw Error("Worktree changed. Review this task again.");
    signal.throwIfAborted();
  };
  await unchanged();
  let targets: Target[];
  const project = structuredClone(t.project);
  const changed: string[] = [];
  if (project) {
    const found = await scan(t.root, tree);
    targets = project.targets.filter(
      (x) =>
        x.restore && t.plan.checks.some((c) => targetFor(project, c) === x),
    );
    for (const x of project.targets) {
      if (!targets.includes(x)) continue;
      const current = found.find(
        (d) => d.dir === x.dir && d.manager === x.manager,
      );
      if (!current || current.problem || x.problem)
        throw Error(
          current?.problem ??
            x.problem ??
            "Review the manager in project settings.",
        );
      if (x.stamp !== current.stamp) {
        changed.push(x.dir);
        x.stamp = current.stamp;
      }
    }
    await verifyProject({ ...t, project }, tree);
  } else {
    const recipe = await tools.detect({
      ...t,
      base: { ...t.base, sha: tree },
      feature: undefined,
    });
    if (
      !recipe ||
      recipe.lock !== t.recipe?.lock ||
      recipe.manifest !== t.recipe.manifest
    )
      throw Error("Review the npm recipe again.");
    targets = [
      { dir: ".", manager: "npm", restore: true, enabled: true, checks: [] },
    ];
  }
  const report = await tools.dependencies.handle(
    {
      scope: JSON.stringify([
        t.provider,
        t.account,
        t.id,
        r.id,
        r.step,
        t.project?.id,
        t.project?.version,
        t.version,
        t.plan.checks,
      ]),
      root: t.root,
      tree,
      inputs: project?.inputs,
      targets,
      changed,
      active,
    },
    signal,
    approval,
  );
  if (
    approval &&
    changed.length &&
    !report.failure &&
    !report.downloads.length &&
    !report.directories.some((d) => d.problem)
  ) {
    await unchanged();
    await verifyProject({ ...t, project }, tree);
    if (!active()) throw Error("Task changed.");
    t.project = project;
    for (const c of t.checks) {
      if (changed.includes(targetFor(project, c.command)?.dir ?? "")) {
        c.status = "skipped";
        c.output = "";
        delete c.code;
      }
    }
    for (const d of report.directories) d.changed = false;
    delete report.approval;
  }
  return report;
}
