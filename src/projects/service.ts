import { Dependencies } from "../dependencies/service";
import { inputs } from "./stage";
import { originStamp, runtimeStamp } from "./runtime";
import { randomUUID } from "node:crypto";
import { realpath } from "node:fs/promises";
import type { Audience } from "../workspace/model";
import { git, inspect } from "../tasks/git";
import { repositoryIdentity } from "../explore/repository";
import type { Task, Repository } from "../tasks/types";
import type { CheckRunner } from "../tasks/checks";
import { scan, settings, resolveProject } from "./discovery";
import {
  trialKey,
  type Request,
  type Result,
  type Preview,
  type Trial,
  type Project,
} from "./model";
import { tryTarget } from "./runner";

export type ProjectStore = {
  list: (o: Audience) => Project[];
  write: (o: Audience, projects: Project[]) => void;
};
type Session = {
  owner: string;
  origin: string;
  preview: Preview;
  identity: string;
  trials: Trial[];
};
const key = (owner: Audience) =>
  JSON.stringify([owner.provider, owner.account]);
const stale =
  "Project changed. Reopen project settings and review the checkout.";
export class Projects {
  private previews = new Map<string, Session>();
  private running = new Map<string, AbortController>();
  get busy() {
    return !!this.running.size;
  }
  constructor(
    private store: ProjectStore,
    private active: (o: Audience) => boolean,
    private runner: CheckRunner,
    private temp: string,
    private dependencies = new Dependencies(),
  ) {}
  private all(o: Audience) {
    if (!o.account || !this.active(o))
      throw Error("Reconnect the original agent account.");
    return this.store.list(o);
  }
  private get(o: Audience, id: string, version?: number) {
    const p = this.all(o).find((x) => x.id === id);
    if (!p || (version !== undefined && version !== p.version))
      throw Error(stale);
    return p;
  }
  // Planning only needs the selected names. Never open the working directories here.
  names(o: Audience, ids: string[]) {
    if (
      !Array.isArray(ids) ||
      ids.length > 12 ||
      new Set(ids).size !== ids.length
    )
      throw Error("Choose up to 12 distinct projects.");
    const saved = this.all(o);
    return ids.map((id) => {
      const p = saved.find((p) => p.id === id);
      if (!p)
        throw Error(
          "A selected project is no longer available. Review your selection.",
        );
      return { id: p.id, name: p.name };
    });
  }
  async checkout(o: Audience, id: string, version?: number) {
    const p = this.get(o, id, version);
    const repo = await inspect(p.root);
    if (
      (await originStamp(repo.root)) !== p.origin ||
      repo.root !== p.root ||
      (await repositoryIdentity(repo.root)) !== p.identity ||
      repo.remote !== p.remote
    )
      throw Error("Checkout or origin changed. Reconnect it in Projects.");
    const base = repo.branches.find((b) => b.name === p.branch);
    if (!base)
      throw Error(
        "Default branch is missing. Choose a new branch in Projects.",
      );
    this.get(o, id, p.version);
    return {
      ...repo,
      branches: [base, ...repo.branches.filter((b) => b !== base)],
    };
  }
  async resolve(
    t: Pick<
      Task,
      "root" | "account" | "provider" | "checkoutIdentity" | "base"
    >,
    tree = t.base.sha,
  ) {
    const p = this.all(t).find((x) => x.root === t.root);
    if (!p) return;
    if (
      (await originStamp(t.root)) !== p.origin ||
      p.identity !== t.checkoutIdentity ||
      (await repositoryIdentity(t.root)) !== p.identity ||
      (await inspect(t.root, false)).remote !== p.remote
    )
      throw Error("Saved checkout changed. Review project settings.");
    const config = await resolveProject(p, tree);
    this.get(t, p.id, p.version);
    return config;
  }
  async handle(
    o: Audience,
    r: Request,
    pick: (inputs: boolean) => Promise<string | undefined>,
    select?: (repo: Repository) => void,
  ): Promise<Result> {
    const response = (extra: Partial<Result> = {}): Result => ({
      projects: this.all(o),
      ...extra,
    });
    const list = this.all(o);
    if (r.type === "list") return response();
    if (r.type === "use") {
      const repository = await this.checkout(o, r.id, r.version);
      select?.(repository);
      return response({ repository });
    }
    if (r.type === "forget") {
      this.get(o, r.id, r.version);
      this.store.write(
        o,
        list.filter((p) => p.id !== r.id),
      );
      return response();
    }
    const prev = r.ticket ? this.previews.get(r.ticket) : undefined;
    if (r.ticket && (!prev || prev.owner !== key(o))) throw Error(stale);
    if (r.type === "cancel") {
      if (r.approval) this.dependencies.discard(r.approval);
      else this.running.get(r.ticket)?.abort();
      return response();
    }
    if (r.type === "inspect") {
      let p = r.id ? this.get(o, r.id) : prev?.preview.project;
      const folder = r.reconnect
        ? await pick(false)
        : (prev?.preview.repo.root ?? p?.root ?? (await pick(false)));
      if (!folder) return response();
      const repo = await inspect(folder, false),
        identity = await repositoryIdentity(repo.root),
        origin = await originStamp(repo.root);
      p ??= list.find((x) => x.root === repo.root);
      if (
        p &&
        !r.reconnect &&
        !prev &&
        (origin !== p.origin ||
          p.root !== repo.root ||
          p.identity !== identity ||
          p.remote !== repo.remote)
      )
        throw Error(
          "Checkout changed. Use Reconnect to review the replacement.",
        );
      if (
        prev &&
        !r.reconnect &&
        (prev.origin !== origin ||
          prev.identity !== identity ||
          prev.preview.repo.remote !== repo.remote)
      )
        throw Error(stale);
      const base =
        repo.branches.find((b) => b.name === (r.branch ?? p?.branch)) ??
        repo.branches[0];
      const found = await scan(repo.root, base.sha),
        ticket = randomUUID();
      const preview: Preview = {
        ticket,
        repo,
        project: p,
        base,
        found,
        inputs: prev ? prev.preview.inputs : p?.inputs,
      };
      if (this.previews.size >= 32)
        this.previews.delete(this.previews.keys().next().value!);
      const trials = prev?.trials ?? (r.reconnect ? [] : (p?.trials ?? []));
      if (p && !r.reconnect && !prev) {
        const checked = await resolveProject(p, base.sha);
        preview.project = {
          ...p,
          trials: trials.map((q) => {
            const x = checked.targets.find((x) => x.dir === q.dir);
            return x &&
              q.environment !== JSON.stringify([x.runtime, x.inputHash])
              ? { ...q, stamp: "expired" }
              : q;
          }),
        };
      }
      this.previews.set(ticket, {
        preview,
        origin,
        identity,
        owner: key(o),
        trials: prev?.trials ?? (r.reconnect ? [] : (p?.trials ?? [])),
      });
      return response({ preview });
    }
    if (!prev) throw Error(stale);
    const { preview: v, identity } = prev;
    if (this.running.has(v.ticket))
      throw Error("Wait for the current setup trial.");
    if (r.type === "inputs") {
      const selected = r.clear ? undefined : await pick(true);
      if (r.clear || selected)
        v.inputs = selected ? await realpath(selected) : undefined;
      return response({ preview: v });
    }
    const s = settings(r.settings, v.found);
    for (const t of s.targets)
      if (t.enabled && t.manager === "manual" && t.dir !== ".") {
        const type = await git(v.repo.root, [
          "cat-file",
          "-t",
          v.base.sha + ":" + t.dir,
        ]).catch(() => "");
        if (type.trim() !== "tree")
          throw Error("Choose a committed directory. Could not find " + t.dir);
      }
    const repo = await inspect(v.repo.root, false);
    if (
      (await originStamp(repo.root)) !== prev.origin ||
      repo.root !== v.repo.root ||
      repo.remote !== v.repo.remote ||
      s.branch !== v.base.name ||
      !repo.branches.some((b) => b.name === s.branch && b.sha === v.base.sha) ||
      (await repositoryIdentity(repo.root)) !== identity
    )
      throw Error(stale);
    if (this.running.has(v.ticket))
      throw Error("Wait for the current setup trial.");
    if (v.project) this.get(o, v.project.id, v.project.version);
    if (r.type === "dependencies") {
      const controller = new AbortController();
      this.running.set(v.ticket, controller);
      try {
        const report = await this.dependencies.handle(
          {
            scope: JSON.stringify([
              key(o),
              v.ticket,
              identity,
              prev.origin,
              v.project?.version,
            ]),
            root: repo.root,
            tree: v.base.sha,
            targets: s.targets,
            inputs: v.inputs,
            active: () =>
              this.active(o) &&
              this.previews.get(v.ticket) === prev &&
              (!v.project ||
                this.all(o).some(
                  (p) =>
                    p.id === v.project!.id && p.version === v.project!.version,
                )),
          },
          controller.signal,
          r.approval,
        );
        return response({ dependencies: report });
      } finally {
        this.running.delete(v.ticket);
      }
    }
    if (r.type === "trial") {
      const t = s.targets.find((x) => x.dir === r.dir);
      if (!t || !t.enabled) throw Error("Select a directory to try.");
      const d = v.found.find((x) => x.dir === t.dir && x.manager === t.manager);
      const stamp = trialKey(t, d, v.inputs);
      if (r.download)
        throw Error(
          "Review missing npm packages in the dependency report first.",
        );
      const ctrl = new AbortController();
      if (this.running.has(v.ticket)) throw Error("Trial already running.");
      this.running.set(v.ticket, ctrl);
      try {
        const environment = JSON.stringify([
          await runtimeStamp(t),
          await inputs(t, v.inputs, undefined, ctrl.signal),
        ]);
        const trial = await tryTarget(
          {
            root: repo.root,
            tree: v.base.sha,
            temp: this.temp,
            runner: this.runner,
            signal: ctrl.signal,
            inputs: v.inputs,
            dependencies: this.dependencies,
          },
          t,
          stamp,
        );
        trial.environment = environment;
        prev.trials = [
          trial,
          ...prev.trials.filter((x) => x.dir !== trial.dir),
        ];
        return response({ trial });
      } finally {
        this.running.delete(v.ticket);
      }
    }
    if (r.type !== "save") throw Error("Unknown project action.");
    const current = this.all(o);
    if (current.some((p) => p.root === repo.root && p.id !== v.project?.id))
      throw Error("That checkout already has settings. Open it in Projects.");
    const project: Project = {
      ...s,
      id: v.project?.id ?? randomUUID(),
      version: (v.project?.version ?? 0) + 1,
      root: repo.root,
      origin: prev.origin,
      remote: repo.remote,
      identity,
      inputs: v.inputs,
      updated: Date.now(),
      trials: prev.trials.map((x) => ({ ...x, output: "" })),
    };
    this.store.write(o, [
      project,
      ...current.filter((x) => x.id !== project.id),
    ]);
    this.previews.delete(v.ticket);
    return response({ saved: project.id });
  }
}
