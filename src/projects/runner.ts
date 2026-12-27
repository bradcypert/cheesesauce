import { Dependencies } from "../dependencies/service";
import { stageWindows } from "./windows";
import { originStamp, runtimeStamp } from "./runtime";
import { mkdir, mkdtemp, rm, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import type { CheckRunner } from "../tasks/checks";
import type { Task } from "../tasks/types";
import { NpmToolchain, CacheMiss, type Toolchain } from "../tasks/toolchains";
import { git, inspect } from "../tasks/git";
import { repositoryIdentity } from "../explore/repository";
import { scan, validDir } from "./discovery";
import {
  line,
  setupCommands,
  targetFor,
  type Target,
  type Trial,
  type Snapshot,
} from "./model";
import { stage, inputs } from "./stage";

export type Execution = {
  root: string;
  tree: string;
  temp: string;
  runner: CheckRunner;
  signal: AbortSignal;
  inputs?: string;
  dependencies?: Dependencies;
  beforeCheck?: (folder: string) => Promise<void>;
  onPass?: (folder: string) => Promise<void>;
};
const windows = process.platform === "win32";
export class SetupError extends Error {}
export class PinsChanged extends SetupError {}
export async function verifyProject(
  t: Task,
  tree = t.run?.tree ?? t.feature?.start ?? t.base.sha,
  staging?: Target,
) {
  const p = t.project;
  if (!p) return;
  if (
    (await originStamp(t.root)) !== p.origin ||
    (await repositoryIdentity(t.root)) !== t.checkoutIdentity ||
    (await inspect(t.root, false)).remote !== p.remote
  )
    throw Error("Checkout or remote changed. Review the project again.");
  const found = await scan(t.root, tree);
  for (const x of p.targets) {
    if (staging && staging !== x) continue;
    if (!x.restore || !t.plan.checks.some((c) => targetFor(p, c) === x))
      continue;
    const d = found.find((d) => d.dir === x.dir && d.manager === x.manager);
    if (x.problem || !d || d.problem || d.stamp !== x.stamp)
      throw new PinsChanged(
        x.problem ??
          d?.problem ??
          "Dependency metadata changed in " + x.dir + ". Review setup again.",
      );
    // A single check compares the bytes actually staged in executeTarget.
    if (staging) continue;
    if ((await runtimeStamp(x)) !== x.runtime)
      throw new SetupError(
        "The " +
          x.manager +
          " installation changed. Review project settings and replan.",
      );
    if ((await inputs(x, p.inputs)) !== x.inputHash)
      throw new SetupError(
        "Offline inputs changed. Review project settings and replan.",
      );
  }
}
export async function executeTarget(
  e: Execution,
  t: Target,
  log: (s: string) => void,
  expected?: Snapshot["targets"][number],
) {
  if (!validDir(t.dir) || !/^([a-f0-9]{40}|[a-f0-9]{64})$/.test(e.tree))
    throw new SetupError("Invalid project directory or revision.");
  const { root, signal, runner } = e;
  const tree = (
    await git(
      root,
      [
        "rev-parse",
        "--verify",
        e.tree + (t.dir === "." ? "^{tree}" : ":" + t.dir),
      ],
      {},
      signal,
    )
  ).trim();
  const work = await realpath(
    await mkdtemp(path.join(await realpath(e.temp), "project-")),
  );
  const folder = path.join(work, "source");
  try {
    await mkdir(folder);
    await stage(root, tree, folder, signal);

    async function run(cmd: string, check = false) {
      log("$ " + cmd + "\n");
      const result = await runner.run(
        folder,
        cmd,
        signal,
        log,
        undefined,
        t.restore ? t.manager : undefined,
      );
      signal.throwIfAborted();
      if (!check && result.status !== "passed")
        throw new SetupError(
          "Failed to restore " +
            t.manager +
            ". Check the locked dependencies and offline inputs.",
        );
      return result;
    }
    if (t.restore) {
      await stageWindows(folder, t.manager, signal);
      if (expected && (await runtimeStamp(t)) !== expected.runtime)
        throw new SetupError("Runtime changed. Review setup.");
      const digest = await inputs(t, e.inputs, folder, signal);
      if (expected && digest !== expected.inputHash)
        throw new SetupError("Offline inputs changed. Review setup.");
      if (t.manager === "npm") {
        try {
          const npm = new NpmToolchain(e.dependencies);
          const recipe = await npm.detect({ root, base: { sha: tree } });
          await npm.restore(
            { root, folder, run: { tree }, recipe },
            runner,
            signal,
            log,
          );
        } catch (e) {
          if (e instanceof CacheMiss) throw e;
          throw new SetupError(
            e instanceof Error ? e.message : "Check the locked npm packages.",
          );
        }
      } else {
        const tool = {
          pip: windows ? "python" : "python3",
          uv: "uv",
          go: "go",
          cargo: "cargo",
          pnpm: "pnpm",
          manual: "",
        }[t.manager];
        const probe = tool + (tool === "go" ? " version" : " --version");
        log("$ " + probe + "\n");
        if (
          (await runner.run(folder, probe, signal, log, undefined, t.manager))
            .status !== "passed"
        )
          throw new SetupError(
            "Missing tool · install " + tool + " on the desktop PATH.",
          );
        try {
          const vendor = await (e.dependencies ?? new Dependencies()).prepare(
            t,
            folder,
            signal,
          );
          if (vendor) await run("go mod vendor");
        } catch (err) {
          if (err instanceof CacheMiss || err instanceof SetupError) throw err;
          throw new SetupError(
            err instanceof Error ? err.message : "Check locked dependencies.",
          );
        }
        if (t.manager === "cargo") {
          await mkdir(path.join(folder, ".cargo"), { recursive: true });
          await writeFile(
            path.join(folder, ".cargo/config.toml"),
            '[source.crates-io]\nreplace-with = "offline"\n[source.offline]\ndirectory = "vendor"\n',
            { flag: "wx" },
          );
        }
        for (const cmd of setupCommands(t, windows)) await run(cmd);
      }
    }
    await e.beforeCheck?.(folder);
    let result: Awaited<ReturnType<CheckRunner["run"]>> = {
      status: "passed",
      code: 0,
    };
    for (const cmd of t.checks) {
      result = await run(cmd, true);
      if (result.status !== "passed") {
        log(
          "Check failed · " +
            cmd +
            " · exit " +
            (result.code ?? "unknown") +
            "\n",
        );
        break;
      }
    }
    if (result.status === "passed") await e.onPass?.(folder);
    return result;
  } finally {
    await rm(work, { recursive: true, force: true, maxRetries: 4 });
  }
}
export async function projectCheck(
  t: Task,
  runner: CheckRunner,
  tools: Toolchain,
  command: string,
  signal: AbortSignal,
  log: (s: string) => void,
) {
  if (!t.project) return runner.run(t.folder, command, signal, log);
  const selected = targetFor(t.project, command);
  const target: Target = selected ?? {
    dir: ".",
    manager: "manual",
    enabled: true,
    restore: false,
    checks: [],
  };
  const tree = t.run!.tree!;
  await verifyProject(t, tree, target);

  return executeTarget(
    {
      root: t.root,
      tree,
      runner,
      signal,
      dependencies: tools.dependencies,
      temp: tmpdir(),
      inputs: t.project?.inputs,
    },
    { ...target, checks: [command.slice(line(target.dir, "").length)] },
    log,
    selected,
  );
}
export async function tryTarget(
  e: Execution,
  t: Target,
  stamp: string,
): Promise<Trial> {
  let output = "";
  const log = (s: string) => {
    output = (output + s).slice(-32000);
  };
  let status: Trial["status"] = "failed",
    step = "Check failed",
    missing = false;
  try {
    await mkdir(e.temp, { recursive: true, mode: 0o700 });
    if (!t.restore && !t.checks.length)
      throw Error("Add a check or enable restore.");
    // A trial reproduces the independent check environments used by coding tasks.
    for (const checks of t.checks.length ? t.checks.map((c) => [c]) : [[]]) {
      const result = await executeTarget(e, { ...t, checks }, log);
      if (result.status !== "passed")
        return {
          dir: t.dir,
          sha: e.tree,
          stamp,
          status,
          step,
          at: Date.now(),
          output,
        };
    }
    step = "Verified";
    status = "passed";
  } catch (err) {
    if (e.signal.aborted) {
      status = "cancelled";
      step = "Cancelled";
    } else {
      missing = err instanceof CacheMiss;
      step = missing ? "Missing package" : "Needs setup";
      log("\n" + (err instanceof Error ? err.message : "Setup failed."));
    }
  }
  return {
    dir: t.dir,
    stamp,
    sha: e.tree,
    at: Date.now(),
    status,
    step,
    missing,
    output,
  };
}
