import { checkText } from "../delivery/git";
import { createHash } from "node:crypto";
import { lstat, realpath, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { executeTarget, verifyProject } from "../projects/runner";
import { line } from "../projects/model";
import { validate } from "../tasks/agent";
import { redactDiagnostics } from "../tasks/run";
import { permitted, snapshot } from "../tasks/git";
import { verifyCombined } from "../combine/service";
import type { CheckRunner } from "../tasks/checks";
import type { Dependencies } from "../dependencies/service";
import type { Task } from "../tasks/types";
import type { Feature } from "./model";
import {
  candidates,
  integrationInputs,
  type Integration,
  type Receipt,
  type Stage,
} from "./repositories";

export function validateIntegration(
  plan: Integration,
  f: Feature,
  tasks: Task[],
): Integration {
  if (
    !Array.isArray(plan?.stages) ||
    plan.stages.length !== f.projects?.length ||
    typeof plan.expected !== "string" ||
    !plan.expected.trim() ||
    plan.expected.length > 1024
  )
    throw Error("Describe the expected outcome and include every repository.");
  const outputs = new Map<string, string>(),
    seen = new Set<string>(),
    used = new Set<string>();
  const rows = candidates(f, tasks);
  const stages = plan.stages.map((s): Stage => {
    const t = rows.find((r) => r.project.id === s.project)?.task;
    if (
      !t ||
      seen.has(s.project) ||
      !(s.dir === "." || t.project?.targets.some((x) => x.dir === s.dir))
    )
      throw Error("Choose one available directory per repository.");
    seen.add(s.project);
    const [command] = validate({
      body: "",
      checks: [s.command],
      files: [],
    }).checks;
    checkText(command);
    if (s.from !== undefined) {
      if (!outputs.has(s.from))
        throw Error("Select a fixture produced by an earlier stage.");
      used.add(s.from);
    }
    if (s.output !== undefined) {
      if (
        typeof s.output !== "string" ||
        !permitted(s.output) ||
        !/^\w[\w.-]{0,100}\.(?:json|txt|csv)$/i.test(s.output) ||
        (s.from &&
          outputs.get(s.from)?.toLowerCase() === s.output.toLowerCase())
      )
        throw Error(
          "Use a new JSON, TXT or CSV filename in the check directory.",
        );
      outputs.set(s.project, s.output);
    }
    return {
      project: s.project,
      dir: s.dir,
      command,
      output: s.output,
      from: s.from,
    };
  });
  if (
    !outputs.size ||
    used.size !== outputs.size ||
    stages.some((s) => !s.from && !s.output)
  )
    throw Error(
      "Connect the repositories using a generated fixture. Each output must have a recipient.",
    );
  return { expected: plan.expected.trim(), stages };
}

export async function verifyCandidates(
  f: Feature,
  list: () => Task[],
  inputs: string,
  plan: Integration,
) {
  if (!inputs || integrationInputs(f, list()) !== inputs)
    throw Error("Review the current candidates and pass their checks first.");
  for (const { project, task } of candidates(f, list())) {
    const t = task!;
    await verifyCombined(t, list);
    if ((await snapshot(t)).tree !== t.revision!.tree)
      throw Error(project.name + " changed on disk. Refresh the review.");
    const stage = plan.stages.find((s) => s.project === project.id)!;
    await verifyProject(
      {
        ...t,
        plan: {
          ...t.plan,
          checks: [...t.plan.checks, line(stage.dir, stage.command)],
        },
      },
      t.revision!.tree,
    );
  }
  if (integrationInputs(f, list()) !== inputs)
    throw Error("Candidates changed. Review again.");
}

export async function testTogether(
  f: Feature,
  list: () => Task[],
  raw: Integration,
  inputs: string,
  runner: CheckRunner,
  dependencies: Dependencies | undefined,
  signal: AbortSignal,
) {
  const plan = validateIntegration(raw, f, list());
  await verifyCandidates(f, list, inputs, plan);
  const rows = candidates(f, list());
  const revisions = rows.map(({ project, task }) => ({
    name: project.name,
    tree: task!.revision!.tree,
    branch: project.base.name,
    sha: project.base.sha,
  }));
  const receipt: Receipt = {
    at: Date.now(),
    inputs,
    plan,
    revisions,
    passed: false,
    output: "",
    files: [],
  };
  const log = (s: string) => {
    receipt.output = (receipt.output + s).slice(-32000);
  };
  function report() {
    receipt.output = redactDiagnostics(receipt.output);
    return receipt;
  }
  const fixtures = new Map<string, { name: string; data: Buffer }>();
  for (const stage of plan.stages) {
    if (integrationInputs(f, list()) !== inputs)
      throw Error("An input changed. Review the candidates before continuing.");
    const { project, task } = rows.find((r) => r.project.id === stage.project)!;
    const t = task!,
      selected = t.project?.targets.find((x) => x.dir === stage.dir);
    receipt.failed = project.id;
    log(
      "\n" +
        project.name +
        " · " +
        stage.dir +
        " · " +
        t.revision!.tree.slice(0, 10) +
        "\n",
    );
    try {
      signal.throwIfAborted();
      const result = await executeTarget(
        {
          root: t.root,
          tree: t.revision!.tree,
          temp: tmpdir(),
          runner,
          signal,
          dependencies,
          inputs: t.project?.inputs,
          async beforeCheck(folder) {
            if ((await realpath(folder)) !== folder)
              throw Error("The isolated check directory changed.");
            if (stage.from) {
              const { data, name } = fixtures.get(stage.from)!;
              await writeFile(path.join(folder, name), data, {
                flag: "wx",
                mode: 0o600,
              });
            }
            if (
              stage.output &&
              (await lstat(path.join(folder, stage.output)).then(
                () => true,
                (e) => {
                  if (e.code !== "ENOENT") throw e;
                  return false;
                },
              ))
            )
              throw Error(
                "Choose a new output filename. The file already exists.",
              );
          },
          async onPass(folder) {
            const name = stage.output;
            if (!name) return;
            const file = path.join(folder, name),
              info = await lstat(file).catch(() => {
                throw Error("The command did not produce " + name + ".");
              });
            if (
              !info.isFile() ||
              info.nlink !== 1 ||
              info.size > 256000 ||
              (await realpath(file)) !== file
            )
              throw Error("Use an ordinary text fixture under 256 KB.");
            const data = await readFile(file);
            if (
              data.length > 256000 ||
              data.includes(0) ||
              data.toString().includes("\uFFFD")
            )
              throw Error("Expected a UTF-8 fixture under 256 KB.");
            checkText(data.toString());
            fixtures.set(project.id, { name, data });
            receipt.files.push({
              project: project.id,
              name,
              hash: createHash("sha256").update(data).digest("hex"),
            });
          },
        },
        {
          ...(selected ?? {
            dir: ".",
            manager: "manual",
            enabled: true,
            restore: false,
          }),
          checks: [stage.command],
        },
        log,
        selected,
      );
      if (result.status !== "passed") return report();
    } catch (e) {
      log(
        signal.aborted
          ? "Stopped."
          : e instanceof Error
            ? e.message
            : "Shared check failed.",
      );
      return report();
    }
  }
  signal.throwIfAborted();
  await verifyCandidates(f, list, inputs, plan);
  receipt.passed = true;
  delete receipt.failed;
  return report();
}
