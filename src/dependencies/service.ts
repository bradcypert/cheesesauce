import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { git } from "../tasks/git";

import { stage, inputs } from "../projects/stage";
import { runtimeInfo } from "../projects/runtime";
import { validDir } from "../projects/discovery";
import type { Target } from "../projects/model";
import type { Readiness, DirectoryReport, Download } from "./model";
import { inventory, sources, type Artifact, artifactKey } from "./packages";
import { CacheMiss, VerifiedStore } from "./store";
import { install } from "./archives";

type Context = {
  // Includes the active owner and either the project session or task/run id.
  scope: string;
  root: string;
  tree: string;
  inputs?: string;
  targets: Target[];
  changed?: string[];
  active: () => boolean;
};
const digest = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const stale = "Dependencies changed. Review downloads again.";
export class Dependencies {
  progress?: (approval: string, count: number) => void;

  private previews = new Map<
    string,
    { scope: string; stamp: string; keys: Set<string> }
  >();
  discard(approval: string) {
    this.previews.delete(approval);
  }
  constructor(readonly store = new VerifiedStore()) {}
  private async inspect(c: Context, signal: AbortSignal) {
    if (!c.active() || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(c.tree))
      throw Error(stale);
    const files = new Map<string, { item: Artifact; view: Download }>();
    const report: Readiness = { tree: c.tree, directories: [], downloads: [] };
    const identities: unknown[] = [];
    for (const t of c.targets) {
      if (!t.enabled) continue;
      if (!validDir(t.dir)) throw Error(stale);
      signal.throwIfAborted();
      const row: DirectoryReport = {
        dir: t.dir,
        manager: t.manager,
        source: sources[t.manager],
        local: 0,
        changed: c.changed?.includes(t.dir),
      };
      report.directories.push(row);
      if (!t.restore) {
        row.note = "Checks only · restore disabled";
        continue;
      }
      const dir = await mkdtemp(path.join(tmpdir(), "cs-readiness-"));
      try {
        const runtime = await runtimeInfo(t);
        if (runtime.missing.length)
          throw Error(
            "Install " + runtime.missing.join(", ") + " on the desktop PATH.",
          );
        const tree = (
          await git(
            c.root,
            [
              "rev-parse",
              "--verify",
              c.tree + (t.dir === "." ? "^{tree}" : ":" + t.dir),
            ],
            {},
            signal,
          )
        ).trim();
        await stage(c.root, tree, dir, signal, (file) => {
          if (t.manager === "go")
            return ["go.sum", "go.mod", "vendor/modules.txt"].includes(file);
          if (file === sources[t.manager]) return true;
          if (t.manager === "cargo")
            return /^vendor\/[^/]+\/\.cargo-checksum\.json$/.test(file);
          return (
            (t.manager === "pip" || t.manager === "uv") &&
            /^wheels\/[\w.+-]+\.whl$/.test(file)
          );
        });
        const local = await inputs(t, c.inputs, dir, signal);
        identities.push([t.dir, tree, runtime, local]);
        const { items, note } = await inventory(t.manager, dir);
        row.note = note;
        for (const item of items) {
          signal.throwIfAborted();
          const key = artifactKey(item);
          const prior = files.get(key);
          if (prior) {
            if (!prior.view.dirs.includes(t.dir)) prior.view.dirs.push(t.dir);
            continue;
          }
          let invalid = false;
          try {
            if (await this.store.read(item, signal)) {
              row.local++;
              continue;
            }
          } catch (e) {
            if (!(e instanceof CacheMiss)) throw e;
            invalid = true;
          }
          const lookup = item.kind === "wheel" && !item.filename;
          const view = {
            name: item.name,
            version: item.version,
            kind: item.kind,
            dirs: [t.dir],
            hosts: lookup
              ? ["pypi.org", "files.pythonhosted.org"]
              : [new URL(item.url).hostname],
            lookup,
            size: item.size,
            invalid,
          };
          files.set(key, { item, view });
          if (files.size > 3000)
            throw Error("Select fewer directories. Limit of 3,000 downloads.");
        }
      } catch (e) {
        signal.throwIfAborted();
        if (files.size > 3000) throw e;
        row.problem =
          e instanceof Error ? e.message : "Cannot inspect the pinned inputs.";
        // Never include part of an unsupported directory in the batch.
        for (const [key, { view }] of files) {
          view.dirs = view.dirs.filter((x) => x !== t.dir);
          if (!view.dirs.length) files.delete(key);
        }
      } finally {
        await rm(dir, { recursive: true, force: true, maxRetries: 3 });
      }
    }
    if (!c.active()) throw Error(stale);
    signal.throwIfAborted();
    // A uv lock may already identify a wheel that also satisfies a pip pin.
    // Prefer the exact file and avoid a redundant PyPI metadata request.
    const wheels = new Map<string, Download>();
    for (const { item, view } of files.values())
      if (item.kind === "wheel" && item.filename)
        wheels.set(
          JSON.stringify([item.name, item.version, item.hashes[0]]),
          view,
        );
    for (const [key, { item, view }] of files) {
      if (!view.lookup) continue;
      const direct = item.hashes
        .map((h) => wheels.get(JSON.stringify([item.name, item.version, h])))
        .find(Boolean);
      if (!direct) continue;
      direct.dirs = [...new Set([...direct.dirs, ...view.dirs])];
      direct.invalid ||= view.invalid;
      files.delete(key);
    }
    report.downloads = [...files.values()].map((x) => x.view);
    const stamp = digest([
      c.scope,
      c.root,
      c.tree,
      c.inputs,
      c.targets,
      c.changed,
      identities,
      report.directories.map((d) => [d.dir, d.problem]),
    ]);
    return { report, files, stamp };
  }
  async handle(
    c: Context,
    signal: AbortSignal,
    approval?: string,
  ): Promise<Readiness> {
    const prior = approval ? this.previews.get(approval) : undefined;
    if (approval !== undefined) {
      if (!prior) throw Error(stale);
      this.previews.delete(approval);
    }
    let batch = await this.inspect(c, signal);
    if (prior) {
      if (
        prior.stamp !== batch.stamp ||
        [...batch.files.keys()].some((k) => !prior.keys.has(k))
      )
        throw Error(stale);
      let size = 0,
        completed = 0,
        failure: string | undefined;
      const pending = batch.files.values();
      const worker = async () => {
        for (;;) {
          if (failure || signal.aborted) return;
          const next = pending.next();
          if (next.done) return;
          const { item } = next.value;
          try {
            if (!c.active()) throw Error(stale);
            const received = await this.store.obtain(item, signal);
            size += received;
            this.progress?.(approval!, ++completed);
            if (size > 1024 ** 3)
              throw Error("Batch exceeds 1 GB. Select fewer directories.");
          } catch (e) {
            failure ??=
              item.name +
              " " +
              item.version +
              " · " +
              (e instanceof Error ? e.message : "Download failed.");
          }
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(4, batch.files.size) }, worker),
      );
      signal.throwIfAborted();
      batch = await this.inspect(c, signal);
      batch.report.failure = failure;
    }
    for (const [token, entry] of this.previews)
      if (entry.scope === c.scope) this.discard(token);
    if (
      batch.files.size ||
      (c.changed?.length && !batch.report.directories.some((d) => d.problem))
    ) {
      if (this.previews.size >= 64)
        this.previews.delete(this.previews.keys().next().value!);
      batch.report.approval = randomUUID();
      this.previews.set(batch.report.approval, {
        scope: c.scope,
        stamp: batch.stamp,
        keys: new Set(batch.files.keys()),
      });
    }
    return batch.report;
  }
  async prepare(t: Target, folder: string, signal: AbortSignal) {
    const { items } = await inventory(t.manager, folder);
    let bytes = 0;
    for (const item of items) {
      signal.throwIfAborted();
      const value = await this.store.read(item, signal);
      if (!value)
        throw new CacheMiss(
          "Missing " +
            item.name +
            " " +
            item.version +
            " in " +
            t.dir +
            ". Review dependencies.",
        );
      if ((bytes += value.data.length) > 1024 ** 3)
        throw Error("Setup exceeds 1 GB.");
      await install(folder, t.manager, item, value, signal);
    }
    return items.some((x) => x.kind === "module");
  }
}
