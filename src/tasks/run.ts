import { MemoryChanged } from "../memory/service";
import {
  projectCheck,
  verifyProject,
  SetupError,
  PinsChanged,
} from "../projects/runner";
import { randomUUID } from "node:crypto";
import type { AgentProvider } from "../provider";
import { describe } from "../session";
import { SteeringChanged, work } from "./agent";
import { copyTree, compareTrees, createWorkspace, git, snapshot } from "./git";
import type { CheckRunner } from "./checks";
import { CacheMiss, type Toolchain } from "./toolchains";
import type { Attempt, Check, Run, RunOptions, Task } from "./types";

export function options(
  t: Task,
  value: RunOptions = { repairs: 0 },
): RunOptions {
  if (
    !value ||
    ![0, 1, 2].includes(value.repairs) ||
    (value.repairs && !t.plan.checks.length) ||
    (value.setup !== undefined && (!t.recipe || value.setup !== "offline"))
  )
    throw Error("Review the setup and repair limits.");
  if (
    value.setup &&
    t.plan.files.some((p) =>
      /^(?:package(?:-lock)?\.json|npm-shrinkwrap\.json|\.npmrc)$/i.test(p),
    )
  )
    throw Error(
      "This plan edits dependency metadata. Run without automatic setup.",
    );
  return { repairs: value.repairs, setup: value.setup };
}
function checks(t: Task): Check[] {
  return t.plan.checks.map((command) => ({
    command,
    status: "skipped",
    output: "",
  }));
}
export function beginRun(
  t: Task,
  policy: RunOptions,
  mode: "start" | "fix" | "rerun",
  instruction?: string,
) {
  if (t.run) (t.pastRuns ??= []).push(t.run);
  const run: Run = (t.run = {
    id: randomUUID(),
    started: Date.now(),
    options: policy,
    remaining: policy.repairs,
    step: policy.setup ? "setup" : mode === "rerun" ? "check" : "edit",
    tree: t.revision?.tree,
    guidance: instruction ? [instruction] : [],
    used: 0,
    attempts: [],
    priorChecks: mode === "fix" ? t.checks : undefined,
  });
  t.checks = checks(t);
  if (mode === "rerun")
    run.attempts.push({
      kind: "checks",
      tree: run.tree!,
      delta: "",
      checks: t.checks,
      guidance: [],
      started: Date.now(),
    });
}
export function redactDiagnostics(text: string) {
  return text
    .replace(/\x1b\[[0-9;]*m/g, "")
    .replace(
      /-----BEGIN [^\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^\n]*PRIVATE KEY-----|$)/gi,
      "[redacted]",
    )
    .replace(
      /\b(?:gh[pousr]_|github_pat_|sk-|lin_api_)[\w-]{12,}|(?:bearer\s+|(?:authorization|api[_-]?key|password|token|secret)\s*["']?\s*[:=]\s*)[^\r\n]+|https?:\/\/[^/\s]+@/gi,
      "[redacted]",
    );
}
function failures(items: Check[]) {
  return items
    .filter((c) => c.status === "failed")
    .map((c) => ({
      command: c.command,
      code: c.code,
      output: redactDiagnostics(c.output).slice(-3000),
    }));
}
export function steer(run: Run, instruction?: string) {
  if (
    !instruction?.trim() ||
    instruction.length > 4000 ||
    run.guidance.length >= 10
  )
    throw Error("Use up to ten instructions of 4,000 characters per run.");
  run.guidance.push(instruction.trim());
}
type Hooks = {
  turn?: import("../memory/service").Turn;
  save: () => void;
  notify: () => void;
  log: (s: string) => void;
};
export async function executeRun(
  t: Task,
  p: AgentProvider,
  runner: CheckRunner,
  tools: Toolchain,
  signal: AbortSignal,
  { save, notify, log, turn }: Hooks,
) {
  const r = t.run!;
  function pause(reason: string) {
    r.pause = false;
    r.reason = reason;
    t.phase = "paused";
    log(reason);
  }
  async function verifyTree() {
    signal.throwIfAborted();
    if ((await snapshot(t)).tree !== r.tree)
      throw Error(
        "The worktree changed while the agent was working. Review the current files before continuing.",
      );
    signal.throwIfAborted();
  }
  if (!r.tree) {
    log("Creating " + t.branch + " at " + t.base.sha.slice(0, 10));
    if (t.feature?.start) {
      await copyTree(t, t.feature.start);
      r.tree = t.feature.start;
    } else {
      await createWorkspace(t);
      r.tree = (
        await git(t.folder, ["rev-parse", t.base.sha + "^{tree}"])
      ).trim();
    }
  }
  await verifyTree();
  log("Verifying test isolation");
  try {
    await verifyProject(t);
    const probe = await runner.run(t.folder, "", signal, () => {});
    if (probe.status !== "passed")
      throw Error("Sandbox isolation unavailable. No edits applied.");
    if (t.installed) await tools.verify(t, runner, signal);
  } catch (e) {
    signal.throwIfAborted();
    return pause(describe(e));
  }
  for (;;) {
    signal.throwIfAborted();
    if (r.pause)
      return pause(
        "Paused before " +
          {
            setup: "dependency setup",
            edit: "implementation",
            check: "the next check",
            repair: "the next repair",
          }[r.step] +
          ".",
      );
    await verifyTree();
    if (r.pause) continue;
    if (r.step === "setup") {
      t.phase = "preparing";
      log("Restoring locked npm dependencies");
      const append = (s: string) => {
        r.setupOutput = ((r.setupOutput ?? "") + s).slice(-16000);
        notify();
      };
      r.cacheMiss = false;
      try {
        await tools.restore(t, runner, signal, append);
      } catch (e) {
        signal.throwIfAborted();
        r.options.setup = "offline";
        r.cacheMiss = e instanceof CacheMiss;
        return pause("Setup blocked. " + describe(e));
      }
      r.ready = true;
      r.step = r.attempts[0]?.kind === "checks" ? "check" : "edit";
      log("Dependencies ready");
      continue;
    }
    if (r.step === "edit" || r.step === "repair") {
      const repair = r.step === "repair",
        revision = !!t.review?.pending;
      const prior = repair ? t.checks : r.priorChecks;
      const guidance = [...r.guidance];
      t.phase = "implementing";
      const started = Date.now();
      log(
        repair
          ? "Repairing failed checks · " + r.remaining + " remaining"
          : revision
            ? "Addressing selected feedback"
            : "Implementing the approved plan",
      );
      try {
        await work(
          t,
          p,
          signal,
          log,
          true,
          {
            tree: r.tree!,
            guidance,
            autoRepair: repair,
            failures: prior ? failures(prior) : undefined,
          },
          turn,
        );
      } catch (e) {
        if (e instanceof MemoryChanged) return pause(e.message);
        if (e instanceof SteeringChanged) {
          log("Discarded the pending edit to use your new guidance.");
          continue;
        }
        throw e;
      }
      if (repair) r.remaining--;
      r.used = guidance.length;
      const next = await snapshot(t);
      // Private per-worktree refs keep uncommitted checkpoints reachable
      // through Git housekeeping. They disappear with the managed worktree.
      if (
        !t.routine &&
        !t.combined &&
        !t.fix &&
        !t.feature?.deliveryOf &&
        next.patch
      )
        await git(t.folder, [
          "update-ref",
          "refs/worktree/cheesesauce/checkpoints/" + next.tree,
          next.tree,
        ]);
      if (repair && next.tree === r.tree) {
        r.reason = "Repair made no changes.";
        return;
      }
      const delta = await compareTrees(t, r.tree!, next.tree);
      r.tree = next.tree;
      t.revision = next;
      t.changed = false;
      const order =
        prior?.filter((c) => c.status === "failed").map((c) => c.command) ?? [];
      t.checks = checks(t).sort(
        (a, b) =>
          Number(order.includes(b.command)) - Number(order.includes(a.command)),
      );
      const attempt: Attempt = {
        kind:
          repair || r.priorChecks
            ? "repair"
            : revision
              ? "revision"
              : "implementation",
        started,
        tree: next.tree,
        delta:
          delta.length <= 500000
            ? delta
            : "Large change. See the cumulative diff.",
        checks: t.checks,
        guidance,
        summary: t.summary,
      };
      r.attempts.push(attempt);
      r.step = "check";
      save();
      continue;
    }
    t.phase = "testing";
    const current = r.attempts.at(-1)!;
    // SQLite JSON round trips do not preserve object references.
    current.checks = t.checks;
    const check = t.checks.find((c) => c.status === "skipped");
    if (check) {
      check.status = "running";
      log("$ " + check.command);
      try {
        r.cacheMiss = false;
        const result = await projectCheck(
          t,
          runner,
          tools,
          check.command,
          signal,
          (chunk) => {
            check.output = (check.output + chunk).slice(-64000);
            notify();
          },
        );
        if (result.status !== "passed" && result.status !== "failed")
          throw Error("Check did not complete.");
        Object.assign(check, result);
      } catch (e) {
        if (
          t.project &&
          !signal.aborted &&
          (e instanceof CacheMiss || e instanceof SetupError)
        ) {
          check.status = "skipped";
          r.cacheMiss = e instanceof CacheMiss || e instanceof PinsChanged;
          return pause("Setup blocked. " + describe(e));
        }
        check.status = signal.aborted ? "cancelled" : "failed";
        check.output += "\n" + describe(e);
        throw e;
      }
      await verifyTree();
      // A failed check is current evidence too, once its tree has been verified.
      t.changed = false;
      save();
      if (t.checks.some((c) => c.status === "skipped")) continue;
    }
    if (
      t.requiresChecks &&
      t.checks.length &&
      t.checks.every((c) => c.status === "passed" || c.status === "failed")
    )
      t.requiresChecks = undefined;
    const failed = failures(t.checks);
    if (!failed.length) {
      r.reason = t.checks.length
        ? "All approved checks passed."
        : "Implementation complete. No checks configured.";
      t.changed = false;
      return;
    }
    if (
      failed.some(
        (f) => f.code === undefined || [-1, 126, 127, 9009].includes(f.code),
      )
    ) {
      r.reason =
        "Check could not run normally. Inspect the toolchain before retrying.";
      return;
    }
    const fingerprint = JSON.stringify(failed);
    if (r.failure === fingerprint && r.guidance.length === r.used) {
      r.reason = "The same failure repeated. Review before another attempt.";
      return;
    }
    r.failure = fingerprint;
    if (!r.remaining) {
      r.reason = "Check failed. No automatic repairs remaining.";
      return;
    }
    r.step = "repair";
    log("Check failed. Preparing a scoped repair.");
  }
}
