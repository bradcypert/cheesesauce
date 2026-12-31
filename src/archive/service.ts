import { randomUUID } from "node:crypto";
import path from "node:path";
import { git } from "../tasks/git";
import type { Result, Task } from "../tasks/types";
import type { Audience } from "../workspace/model";
import { matchesPull } from "../delivery/status";
import { combinedFor, progress, type Feature } from "../features/model";
import {
  archiveBlock,
  type ArchiveAction,
  type Folder,
  type Outcome,
  type Release,
} from "./model";
import {
  absent,
  fingerprint,
  inspectFolder,
  managed,
  registered,
  registrations,
  repository,
} from "./files";

type Scan = { row: Folder; stamp: string; tree?: string };
const owns = (o: Audience, t: Audience) =>
  t.account === o.account && t.provider === o.provider;
const merged = (t?: Task) =>
  !!t && matchesPull(t) && t.delivery?.lifecycle?.stage === "merged";
export class TaskArchive {
  private preview?: { token: string; owner: Audience; scans: Scan[] };
  private sequence = 0;
  private locks = new Set<string>();
  constructor(
    private root: string,
    private all: () => Task[],
    private visible: () => Task[],
    private plans: () => Feature[],
    private projectRoots: () => string[],
    private active: (id: string) => boolean,
    private save: (task: Task) => void,
    private notify: () => void,
  ) {}
  get busy() {
    return this.locks.size > 0;
  }
  locked(id: string) {
    return this.locks.has(id);
  }
  reset() {
    this.sequence++;
    this.preview = undefined;
  }
  private current(id: string) {
    const t = this.visible().find((t) => t.id === id);
    if (!t) throw Error("Reconnect the original account.");
    return t;
  }
  private write(t: Task, fields: Partial<Task>) {
    if (this.current(t.id) !== t) throw Error("The task changed.");
    const next = { ...t, ...fields };
    this.save(next);
    Object.assign(t, next);
    this.notify();
  }
  private async lock<T>(id: string, fn: (t: Task) => Promise<T>) {
    if (this.locked(id) || this.active(id))
      throw Error("Wait for the current operation.");
    this.locks.add(id);
    try {
      return await fn(this.current(id));
    } finally {
      this.locks.delete(id);
    }
  }
  private protection(t: Task, row?: Folder) {
    const reason = archiveBlock(t);
    if (reason) return reason;
    if (this.active(t.id)) return "Another operation is using this task.";
    if (
      this.projectRoots().some(
        (root) => root === t.folder || root.startsWith(t.folder + path.sep),
      )
    )
      return "In use as a saved project checkout.";
    const others = this.all().filter((x) => x !== t);
    if (
      others.some(
        (x) =>
          x.folder === t.folder ||
          x.alternatives?.some((a) => a.folder === t.folder) ||
          x.root === t.folder ||
          x.root.startsWith(t.folder + path.sep) ||
          x.combined?.updates?.some((u) => u.folder === t.folder),
      )
    )
      return "Another record references this folder.";
    const dependent = others.find(
      (x) =>
        !x.archived &&
        !merged(x) &&
        (x.combined?.sources.some((s) => s.id === t.id) ||
          x.feature?.inputs.some((s) => s.id === t.id) ||
          x.feature?.deliveryOf?.id === t.id),
    );
    if (dependent) {
      if (row && owns(t, dependent)) row.dependent = dependent.id;
      return "Needed by another task or combined review.";
    }
    const plans = this.plans().filter(
      (f) =>
        f.id === t.feature?.id ||
        f.id === t.combined?.feature ||
        f.steps.some((s) => s.existing === t.id),
    );
    if ((t.feature || t.combined?.feature) && !plans.length)
      return "Feature status unavailable.";
    for (const f of plans) {
      const tasks = this.all().filter((x) => owns(f, x));
      const done =
        f.mode === "one"
          ? f.steps.every((s) => merged(combinedFor(f, tasks, s.project)))
          : progress(f, tasks).every((r) => r.merged);
      if (!done) return "Needed by an active feature.";
    }
  }
  private async scan(
    t: Task,
    prior?: Pick<
      import("../features/updates").UpdateRecord,
      "folder" | "branch" | "tree" | "workspace" | "at"
    > & { attempt?: boolean },
  ): Promise<Scan> {
    const row: Folder = {
      id: t.id,
      key: prior ? t.id + "/" + prior.workspace : t.id,
      used: prior?.at ?? t.updated,
      path: prior?.folder ?? t.folder,
      branch: prior?.branch ?? t.branch,
      tree: prior?.tree ?? t.revision?.tree,
      previous: !!prior,
      attempt: prior?.attempt,
    };
    const before = fingerprint(t);
    const workspace =
      t.restoredWorkspace ?? t.combined?.updates?.at(-1)?.workspace ?? t.id;
    let files;
    if (!prior && t.release) {
      row.released = true;
      row.bytes = t.release.state === "released" ? 0 : undefined;
      row.head = t.release.head;
      row.blocked =
        t.release.state === "released"
          ? "Worktree released. Branch and history retained."
          : "Interrupted operation. Reconcile from saved history.";
    } else {
      row.blocked = prior
        ? prior.attempt
          ? "Saved attempt. Switch from Task recovery to inspect it."
          : "Earlier feature revision. Retained for comparison."
        : path.basename(t.folder) !== workspace
          ? "Unrecognized task folder."
          : this.protection(t, row);
      if (
        t.delivery?.pull &&
        !["merged", "closed"].includes(t.delivery.lifecycle?.stage ?? "")
      )
        row.keep = "Keep the worktree for the open or unverified PR.";
      if (!t.revision) row.keep = "No saved revision to verify.";
      try {
        files = await inspectFolder(this.root, t, row);
      } catch {
        row.keep = row.open
          ? "Could not verify every file. Keep the folder."
          : "Missing, locked or unrecognized worktree. Check the original repository.";
      }
      if (!row.blocked && !row.keep)
        row.suggested =
          !!t.archived ||
          merged(t) ||
          (!t.revision?.patch &&
            !t.changed &&
            !t.error &&
            t.checks.every((c) => c.status === "passed"));
    }
    if (before !== fingerprint(t)) row.blocked = "Task changed. Scan again.";
    return { row, tree: files?.tree, stamp: fingerprint([before, row, files]) };
  }
  private async apply(scan: Scan, release: boolean) {
    return this.lock(scan.row.id, async (t) => {
      const current = await this.scan(t);
      const { row, tree } = current;
      if (row.blocked || current.stamp !== scan.stamp || this.protection(t))
        throw Error(
          row.blocked ?? row.keep ?? "Task or folder changed. Scan again.",
        );
      const archived = t.archived ?? Date.now();
      if (!release) {
        if (t.archived) throw Error("Already archived.");
        this.write(t, { archived });
        return "Archived · Files kept";
      }
      if (row.keep || !tree || !row.head)
        throw Error(row.keep ?? "Unable to verify this folder.");
      const journal: Release = {
        state: "removing",
        head: row.head,
        tree,
        at: Date.now(),
      };
      this.write(t, { archived, release: journal });
      try {
        await git(t.root, ["worktree", "remove", "--", t.folder]);
      } catch {
        await this.reconcile(t);
        if (!t.release)
          throw Error("Git declined removal. Archived with files kept.");
        if (t.release.state !== "released")
          throw Error("Removal interrupted. Inspect saved history.");
      }
      if (t.release?.state !== "released")
        this.write(t, { release: { ...journal, state: "released" } });
      return "Archived · Worktree released";
    });
  }
  private async finishRestore(t: Task, r: Release) {
    const target = r.target!;
    const { head } = await registered(
      this.root,
      t,
      target.folder,
      target.branch,
    );
    if (
      head !== r.head ||
      (await git(target.folder, ["rev-parse", "HEAD^{tree}"])).trim() !==
        r.tree ||
      (await git(target.folder, [
        "status",
        "--porcelain",
        "--untracked-files=all",
        "--ignored",
      ]))
    )
      throw Error(
        "Restored files differ. Inspect the worktree before resuming.",
      );
    const delivery =
      t.delivery?.destination && t.delivery.pushed
        ? { ...t.delivery, branch: t.delivery.branch ?? t.branch }
        : t.delivery;
    this.write(t, {
      ...target,
      restoredWorkspace: path.basename(target.folder),
      requiresChecks: t.plan.checks.length > 0,
      delivery,
      release: undefined,
      archived: undefined,
      changed: true,
      installed: undefined,
      review: t.review && {
        ...t.review,
        accepted: undefined,
        serial: t.review.serial + 1,
      },
    });
  }
  private async reconcile(t: Task) {
    const r = t.release;
    if (!r || r.state === "released") return;
    const target = r.target ?? t;
    await managed(this.root, target.folder, target.branch);
    await repository(t);
    if (await absent(target.folder)) {
      const rows = await registrations(t);
      if (
        rows.some((row) => row.includes("branch refs/heads/" + target.branch))
      )
        throw Error(
          "Check the interrupted worktree registration before restoring.",
        );
      this.write(t, {
        release: { ...r, target: undefined, state: "released" },
      });
    } else if (r.state === "removing") {
      await registered(this.root, t, t.folder, t.branch);
      this.write(t, { release: undefined });
    } else await this.finishRestore(t, r);
  }
  async recover() {
    for (const t of this.visible())
      if (t.release && t.release.state !== "released")
        await this.lock(t.id, (x) => this.reconcile(x)).catch(() => {
          /* Keep the journal until the original checkout is available. */
        });
  }
  private async restore(t: Task, separate = false) {
    await this.reconcile(t);
    if (!t.archived) return;
    const r = t.release;
    if (!r) {
      await registered(this.root, t, t.folder, t.branch);
      this.write(t, { archived: undefined });
      return;
    }
    await repository(t);
    await managed(this.root, t.folder, t.branch);
    if (
      (
        await git(t.root, ["rev-parse", "--verify", r.head + "^{tree}"])
      ).trim() !== r.tree
    )
      throw Error("The recorded commit is unavailable.");
    const branchHead = (
      await git(t.root, [
        "rev-parse",
        "--verify",
        "refs/heads/" + t.branch,
      ]).catch(() => "")
    ).trim();
    const rows = await registrations(t);
    const conflict =
      branchHead !== r.head ||
      !(await absent(t.folder)) ||
      rows.some((row) => row.includes("branch refs/heads/" + t.branch));
    if (conflict && !separate)
      return (
        "The original branch moved, is missing or in use, or the folder is occupied. Restore at " +
        r.head.slice(0, 12) +
        " in a new folder on a separate local branch?"
      );
    const id = randomUUID();
    const target = separate
      ? {
          folder: path.join(this.root, id),
          branch: "cheesesauce/" + id.slice(0, 12),
        }
      : { folder: t.folder, branch: t.branch };
    const journal: Release = { ...r, state: "restoring", target };
    this.write(t, { release: journal });
    await git(t.root, [
      "worktree",
      "add",
      ...(separate ? ["-b", target.branch] : []),
      "--",
      target.folder,
      separate ? r.head : target.branch,
    ]);
    await this.finishRestore(t, journal);
  }
  async handle(
    a: ArchiveAction,
    open?: (path: string) => Promise<string>,
  ): Promise<Result> {
    const result = () => ({ tasks: this.visible() });
    if (a.type === "storage") {
      this.reset();
      const sequence = this.sequence;
      const scans: Scan[] = [];
      for (const t of this.visible().filter(
        (t) =>
          owns(a.owner, t) &&
          (!a.ids || a.ids.includes(t.id)) &&
          (t.phase !== "draft" || !!t.revision),
      )) {
        scans.push(await this.scan(t));
        for (const prior of t.combined?.updates ?? [])
          scans.push(await this.scan(t, prior));
        for (const alt of t.alternatives ?? []) {
          if (alt.revision)
            scans.push(
              await this.scan(t, {
                attempt: true,
                folder: alt.folder,
                branch: alt.branch,
                tree: alt.revision.tree,
                at: alt.revision.captured,
                workspace: path.basename(alt.folder),
              }),
            );
        }
        this.current(t.id);
        if (this.sequence !== sequence)
          throw Error("This scan was superseded.");
      }
      const token = randomUUID();
      this.preview = { token, owner: a.owner, scans };
      return {
        ...result(),
        inventory: { token, folders: scans.map((s) => s.row) },
      };
    }
    if (a.type === "cleanup") {
      const p = this.preview;
      this.reset();
      if (
        !p ||
        a.token !== p.token ||
        !owns(a.owner, p.owner) ||
        !Array.isArray(a.items) ||
        !a.items.length ||
        new Set(a.items.map((i) => i.key)).size !== a.items.length
      )
        throw Error("Preview this selection again.");
      const items = a.items.map(({ key, release }) => {
        const scan = p.scans.find((s) => s.row.key === key);
        if (
          !scan ||
          scan.row.blocked ||
          typeof release !== "boolean" ||
          (release && scan.row.keep)
        )
          throw Error("Invalid cleanup selection.");
        return { scan, release };
      });
      const outcomes: Outcome[] = [];
      for (const { scan, release } of items) {
        const key = scan.row.key;
        try {
          const message = await this.apply(scan, release);
          outcomes.push({ key, message, done: true });
        } catch (e) {
          outcomes.push({
            key,
            done: false,
            message:
              e instanceof Error ? e.message : "Unable to verify this folder.",
          });
        }
      }
      return { ...result(), outcomes };
    }
    return this.lock(a.id, async (t) => {
      if (a.type === "showFolder") {
        const prior = t.combined?.updates?.find(
          (u) => t.id + "/" + u.workspace === a.key,
        );
        const attempt = t.alternatives?.find(
          (alt) => t.id + "/" + path.basename(alt.folder) === a.key,
        );
        const target = prior ?? attempt ?? t;
        if (!open || (!prior && !attempt && (t.release || a.key !== t.id)))
          throw Error("Folder unavailable.");
        await registered(this.root, t, target.folder, target.branch);
        this.current(t.id);
        if (await open(target.folder))
          throw Error("Could not open this folder.");
      } else if (a.type === "archiveTask") {
        const reason = this.protection(t);
        if (reason || t.archived || t.updated !== a.updated)
          throw Error(reason ?? "The task changed. Reopen the review.");
        this.write(t, { archived: Date.now() });
      } else if (a.type === "restoreTask") {
        if (!t.archived || t.archived !== a.at)
          throw Error("Reopen the archived task.");
        const restoreConflict = await this.restore(t, a.separate);
        return { ...result(), restoreConflict };
      } else throw Error("Unknown archive action.");
      return result();
    });
  }
}
