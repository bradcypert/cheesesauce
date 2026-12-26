import { runtimeStamp } from "./runtime";
import { lockedPackages } from "../tasks/toolchains";
import { inputs } from "./stage";
import path from "node:path";
import { git, blob, permitted } from "../tasks/git";
import {
  managers,
  type Detection,
  type Manager,
  type Settings,
  type Target,
  type Project,
  type Snapshot,
} from "./model";
import { validate } from "../tasks/agent";
import { createHash } from "node:crypto";
const files = [
  "package.json",
  "package-lock.json",
  "npm-shrinkwrap.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "pyproject.toml",
  "uv.lock",
  "requirements.txt",
  "go.mod",
  "go.sum",
  "Cargo.toml",
  "Cargo.lock",
  "vendor/modules.txt",
];
export function validDir(dir: string) {
  return (
    dir === "." ||
    (permitted(dir) && !/[%!$\x60^&()]/.test(dir) && !dir.startsWith("-"))
  );
}
export async function scan(root: string, tree: string) {
  const entries = (await git(root, ["ls-tree", "-rz", tree])).split("\0");
  const folders = new Map<string, Map<string, string>>();
  for (const row of entries) {
    const match = /^100(?:644|755) blob ([a-f0-9]+)\t(.+)$/.exec(row);
    if (!match) continue;
    const [, oid, file] = match;
    const name =
      file.endsWith("/vendor/modules.txt") || file === "vendor/modules.txt"
        ? "vendor/modules.txt"
        : path.posix.basename(file);
    if (
      !files.includes(name) ||
      !permitted(file) ||
      /(^|\/)(vendor|target|\.venv|dist|build)\//.test(
        file.slice(0, -name.length),
      )
    )
      continue;
    const dir = file.slice(0, -name.length).replace(/\/$/, "") || ".";
    if (!validDir(dir)) continue;
    const m = folders.get(dir) ?? new Map<string, string>();
    m.set(name, oid);
    folders.set(dir, m);
    if (folders.size > 64)
      throw Error(
        "More than 64 package directories. Choose a smaller repository.",
      );
  }
  const found: Detection[] = [];
  for (const [dir, m] of folders) {
    const stamp = createHash("sha256")
      .update(JSON.stringify([...m]))
      .digest("hex");
    const add = (manager: Manager, checks: string[], problem?: string) =>
      found.push({
        dir,
        manager,
        files: [...m.keys()],
        stamp,
        checks,
        problem,
      });
    if (m.has("package.json")) {
      let pkg: {
          scripts?: Record<string, unknown>;
          packageManager?: string;
          workspaces?: unknown;
        } = {},
        error = "";
      try {
        pkg = JSON.parse(await blob({ root }, m.get("package.json")!));
        if (!pkg || typeof pkg !== "object") throw Error();
      } catch {
        pkg = {};
        error = "Cannot read package.json.";
      }
      const declared =
        typeof pkg.packageManager === "string"
          ? pkg.packageManager.split("@")[0]
          : "";
      for (const tool of ["npm", "pnpm"] as const) {
        const locked = m.has(
          tool === "npm" ? "package-lock.json" : "pnpm-lock.yaml",
        );
        if (
          !locked &&
          (m.has("package-lock.json") ||
            m.has("pnpm-lock.yaml") ||
            tool !== (declared === "pnpm" ? "pnpm" : "npm"))
        )
          continue;
        let issue = error;
        if (locked && tool === "npm" && !issue) {
          const lock = m.get("package-lock.json")!;
          try {
            if (
              Number(await git(root, ["cat-file", "-s", lock])) >
              4 * 1024 ** 2
            )
              throw Error();
            lockedPackages(await git(root, ["cat-file", "blob", lock]));
          } catch {
            issue =
              "Check package-lock.json. Use lockfile v2 or v3 and public npm packages pinned with SHA-512.";
          }
        }
        const checks = ["lint", "typecheck", "check", "test"]
          .filter((s) => typeof pkg.scripts?.[s] === "string")
          .map((s) => tool + (s === "test" ? " test" : " run " + s));
        add(
          tool,
          checks,
          issue ||
            (!locked
              ? "A committed lockfile is required."
              : declared && declared !== tool
                ? "The declared manager differs from the lockfile."
                : pkg.workspaces ||
                    m.has("pnpm-workspace.yaml") ||
                    m.has("npm-shrinkwrap.json")
                  ? "Use manual checks for linked workspaces or shrinkwrap."
                  : undefined),
        );
      }
    }
    if (
      m.has("uv.lock") ||
      (m.has("pyproject.toml") && !m.has("requirements.txt"))
    ) {
      const py = await blob({ root }, m.get("pyproject.toml") ?? "").catch(
        () => "",
      );
      add(
        "uv",
        [
          /\bpytest\b/.test(py)
            ? "python -m pytest"
            : "python -m unittest discover",
        ],
        !m.has("uv.lock") || !py
          ? "Both pyproject.toml and uv.lock are required."
          : undefined,
      );
    }
    if (m.has("requirements.txt")) {
      const req = await blob({ root }, m.get("requirements.txt")!).catch(
        () => "",
      );
      add(
        "pip",
        [
          /\bpytest\b/.test(req)
            ? "python -m pytest"
            : "python -m unittest discover",
        ],
        validRequirements(req)
          ? undefined
          : "Pin each requirement with == and a SHA-256 hash.",
      );
    }
    if (m.has("go.mod")) add("go", ["go test ./..."]);
    if (m.has("Cargo.toml"))
      add(
        "cargo",
        ["cargo test --frozen"],
        m.has("Cargo.lock")
          ? undefined
          : "Commit Cargo.lock to enable frozen restore.",
      );
  }
  return found;
}
export function validRequirements(req: string) {
  const rows = req
    .replace(/\\\r?\n/g, " ")
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter((x) => x && !x.startsWith("#"));
  return (
    !!rows.length &&
    rows.every((x) =>
      /^[\w.-]+==[\w.+!-]+(?:\s+--hash=sha256:[a-fA-F0-9]{64})+$/.test(x),
    )
  );
}
export function settings(s: Settings, found: Detection[]) {
  if (
    !s.name.trim() ||
    s.name.length > 100 ||
    !s.targets.length ||
    s.targets.length > 64 ||
    s.links.length > 30
  )
    throw Error("Check the name, directories and tracker links.");
  const dirs = new Set<string>();
  let total = 0;
  const targets = s.targets.map(
    ({ dir, manager, enabled, restore, checks }: Target) => {
      if (
        !validDir(dir) ||
        dirs.has(dir) ||
        !managers.includes(manager) ||
        typeof enabled !== "boolean" ||
        typeof restore !== "boolean"
      )
        throw Error(
          "Choose distinct project directories and a supported manager.",
        );
      dirs.add(dir);
      const d = found.find((x) => x.dir === dir && x.manager === manager);
      if (enabled && manager !== "manual" && !d)
        throw Error("Rescan " + dir + " and review the manager.");
      if (enabled && restore && (!d || d.problem))
        throw Error(d?.problem ?? "Select a supported dependency manager.");
      const clean = validate({
        body: "",
        files: [],
        checks: checks.filter((c) => c.trim()),
      }).checks;
      if (enabled) total += clean.length;
      return { dir, manager, enabled, restore, checks: clean };
    },
  );
  if (total > 12) throw Error("Select at most 12 project checks.");
  const links = s.links.map(({ provider, user, project, name }) => {
    if (
      ![provider, user, project, name].every(
        (x) => typeof x === "string" && x.length && x.length <= 256,
      )
    )
      throw Error("Choose a tracker account and project.");
    return { provider, user, project, name };
  });
  return { name: s.name.trim(), branch: s.branch, targets, links };
}
export async function resolveProject(
  p: Project,
  tree: string,
): Promise<Snapshot> {
  const found = await scan(p.root, tree);
  const fingerprints = new Map<string, Promise<string>>();
  const targets = await Promise.all(
    p.targets
      .filter((t) => t.enabled)
      .map(async (t) => {
        const d = found.find((d) => d.dir === t.dir && d.manager === t.manager);
        let inputHash: string | undefined;
        try {
          const group = t.manager === "pip" ? "uv" : t.manager;
          if (t.restore && !fingerprints.has(group))
            fingerprints.set(group, inputs(t, p.inputs));
          inputHash = t.restore ? await fingerprints.get(group) : "";
        } catch {
          return {
            ...t,
            stamp: "",
            problem: "Check the offline package directory.",
          };
        }
        return {
          ...t,
          runtime: await runtimeStamp(t),
          inputHash,
          stamp: d?.stamp ?? "",
          problem: t.restore
            ? !d
              ? "Dependency files missing in " + t.dir
              : d.problem
            : undefined,
        };
      }),
  );
  return {
    id: p.id,
    version: p.version,
    name: p.name,
    origin: p.origin,
    remote: p.remote,
    inputs: p.inputs,
    targets,
  };
}
