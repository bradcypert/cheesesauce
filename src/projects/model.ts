import type { Audience } from "../workspace/model";
import type { Scope } from "../issues/types";
import type { Branch, Repository } from "../tasks/types";

export const managers = [
  "npm",
  "pnpm",
  "uv",
  "pip",
  "go",
  "cargo",
  "manual",
] as const;
export type Manager = (typeof managers)[number];
export const names: Record<Manager, string> = {
  npm: "npm",
  pnpm: "pnpm",
  uv: "uv",
  pip: "pip",
  go: "Go modules",
  cargo: "Cargo",
  manual: "Manual checks",
};
export type Target = {
  dir: string;
  manager: Manager;
  enabled: boolean;
  restore: boolean;
  checks: string[];
};
export type Detection = {
  dir: string;
  manager: Manager;
  files: string[];
  checks: string[];
  problem?: string;
  stamp: string;
};
export type Link = Pick<Scope, "provider"> & {
  user: string;
  project: string;
  name: string;
};
export function matches(l: Link, s: Scope) {
  return (
    l.provider === s.provider &&
    l.user === s.user.id &&
    l.project === s.project.id
  );
}
export type Trial = {
  dir: string;
  sha: string;
  stamp: string;
  at: number;
  status: "passed" | "failed" | "cancelled";
  step: string;
  output: string;
  environment?: string;
  missing?: boolean;
};
export type Settings = {
  name: string;
  branch: string;
  targets: Target[];
  links: Link[];
};
export type Project = Settings & {
  id: string;
  version: number;
  root: string;
  identity: string;
  origin: string;
  remote?: string;
  inputs?: string;
  trials: Trial[];
  updated: number;
};
export type Snapshot = {
  id: string;
  version: number;
  name: string;
  origin: string;
  remote?: string;
  inputs?: string;
  targets: (Target & {
    stamp: string;
    runtime?: string;
    inputHash?: string;
    problem?: string;
  })[];
};
export type Preview = {
  repo: Repository;
  base: Branch;
  found: Detection[];
  inputs?: string;
  ticket: string;
  project?: Project;
};
export type Request =
  | { type: "list" }
  | {
      type: "inspect";
      id?: string;
      branch?: string;
      ticket?: string;
      reconnect?: boolean;
    }
  | { type: "inputs"; ticket: string; clear?: boolean }
  | { type: "save"; ticket: string; settings: Settings }
  | { type: "forget"; id: string; version: number }
  | {
      type: "trial";
      ticket: string;
      settings: Settings;
      dir: string;
      download?: boolean;
    }
  | {
      type: "dependencies";
      ticket: string;
      settings: Settings;
      approval?: string;
    }
  | { type: "cancel"; ticket: string; approval?: string }
  | { type: "use"; id: string; version: number };
export type Result = {
  sessionProjects?: Record<string, string>;
  projects: Project[];
  dependencies?: import("../dependencies/model").Readiness;
  preview?: Preview;
  repository?: Repository;
  trial?: Trial;
  saved?: string;
};
export type Bridge = (owner: Audience, r: Request) => Promise<Result>;
export const line = (dir: string, command: string) =>
  dir === "." ? command : 'cd "' + dir + '" && ' + command;
export function projectChecks(s?: Snapshot) {
  return s?.targets.flatMap((t) => t.checks.map((c) => line(t.dir, c))) ?? [];
}
export function targetFor(s: Snapshot | undefined, command: string) {
  if (!s) return;
  const exact = s.targets.find((t) =>
    t.checks.some((c) => line(t.dir, c) === command),
  );
  return (
    exact ??
    s.targets.find(
      (t) => t.dir !== "." && command.startsWith(line(t.dir, "")),
    ) ??
    s.targets.find((t) => t.dir === ".")
  );
}
export function defaults(found: Detection[]): Target[] {
  const seen = new Set<string>();
  const targets: Target[] = [];
  for (const d of found) {
    if (seen.has(d.dir)) continue;
    seen.add(d.dir);
    const conflict = found.filter((x) => x.dir === d.dir).length > 1;
    targets.push({
      dir: d.dir,
      manager: conflict ? "manual" : d.manager,
      enabled: !conflict,
      restore: !conflict && !d.problem && d.manager !== "manual",
      checks: conflict ? [] : d.checks,
    });
  }
  return targets.length
    ? targets
    : [
        {
          dir: ".",
          manager: "manual",
          enabled: true,
          restore: false,
          checks: [],
        },
      ];
}
export function trialKey(t: Target, d?: Detection, inputs?: string) {
  return JSON.stringify([
    t.dir,
    t.manager,
    t.checks,
    t.restore,
    d?.stamp,
    inputs,
  ]);
}
export function setupLabel(t: Target) {
  if (!t.restore) return "Checks only";
  return {
    npm: "npm ci · offline, scripts disabled",
    pnpm: "pnpm install · frozen, offline, scripts disabled",
    uv: "uv · locked wheels, offline",
    pip: "pip install · hashed wheels, offline",
    go: "Go modules · committed vendor or offline go mod vendor",
    cargo: "Cargo · frozen, vendored crates",
    manual: "Checks only",
  }[t.manager];
}
export function setupCommands(t: Target, windows: boolean) {
  if (!t.restore) return [];
  const python = windows ? "python" : "python3";
  return {
    manual: [],
    npm: [
      "npm ci --offline --ignore-scripts --no-audit --no-fund --no-update-notifier --cache .cache",
    ],
    pnpm: [
      "pnpm install --offline --frozen-lockfile --ignore-scripts --ignore-pnpmfile --store-dir .offline-store" +
        (windows ? " --node-linker=hoisted --package-import-method=copy" : ""),
    ],
    go: ["go list -mod=vendor -deps ./..."],
    cargo: ["cargo fetch --frozen"],
    pip: [
      python + " -I -m venv " + (windows ? "--without-pip " : "") + ".venv",
      (windows ? "python -I .cs-tools\\pip-runner.py" : "python -I -m pip") +
        " install --disable-pip-version-check --no-cache-dir --no-index --only-binary=:all: --require-hashes --find-links=wheels -r requirements.txt",
    ],
    uv: [
      "uv export --offline --frozen --no-emit-project --no-header --no-annotate -o .locked.txt",
      "uv venv --offline --no-python-downloads " +
        (windows ? "--python .cs-tools\\python.exe " : "") +
        ".venv",
      "uv pip install --offline --no-index --no-build --no-python-downloads --require-hashes --find-links=wheels -r .locked.txt" +
        (windows ? " --python .venv\\Scripts\\python.exe" : ""),
    ],
  }[t.manager];
}
export function mergeChecks(required: string[], extra: string[]) {
  const checks = [...new Set([...required, ...extra])];
  if (checks.length > 12)
    throw Error("More than 12 checks. Reduce the selection and try again.");
  return checks;
}
