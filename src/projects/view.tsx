import { Button, Modal, Note } from "../design/Controls";
import { Screen } from "../workspace/Screen";
import { DependencyPanel } from "../dependencies/view";
import type {
  Plan,
  Task,
  TaskAction,
  Result as TaskResult,
} from "../tasks/types";
import {
  projectChecks,
  targetFor,
  line,
  mergeChecks,
  type Snapshot,
} from "./model";
import { createContext, useContext, useEffect, useState, useRef } from "react";
import {
  FolderGit2,
  Settings2,
  Plus,
  Play,
  CheckCircle2,
  RefreshCw,
  ArrowDown,
  ArrowUp,
  Link2,
} from "lucide-react";
import { message, ProjectPicker } from "../issues/components";
import type { Scope, TrackerInfo } from "../issues/types";
import type { Repository } from "../tasks/types";
import type { Audience } from "../workspace/model";
import {
  defaults,
  matches,
  names,
  setupLabel,
  setupCommands,
  trialKey,
  type Project,
  type Request,
  type Target,
  type Preview,
  type Trial,
  type Settings,
  type Manager,
} from "./model";

export const ProjectContext = createContext<Audience>({
  provider: "",
  account: "",
});
function stateFor(t: Target, v: Preview, trials: Trial[]) {
  const d = v.found.find((x) => x.dir === t.dir && x.manager === t.manager);
  const trial = trials.find((x) => x.dir === t.dir);
  if (
    trial &&
    (trial.stamp !== trialKey(t, d, v.inputs) || trial.sha !== v.base.sha)
  )
    return "Changed";
  if (trial) return trial.status === "passed" ? "Verified" : trial.step;
  if ((t.restore && (!d || d.problem)) || (!t.restore && !t.checks.length))
    return "Needs setup";
  return t.enabled ? "Ready to try" : "Detected";
}
function useProjects() {
  const o = useContext(ProjectContext);
  const [list, set] = useState<Project[]>([]),
    [error, warn] = useState("");
  useEffect(() => {
    let current = true;
    function refresh() {
      if (o.account)
        window.desktop.projects(o, { type: "list" }).then(
          (r) => {
            if (current) set(r.projects);
          },
          (e) => {
            if (current) warn(message(e));
          },
        );
    }
    refresh();
    window.addEventListener("projects-updated", refresh);
    return () => {
      current = false;
      window.removeEventListener("projects-updated", refresh);
    };
  }, [o]);
  return { o, list, error, warn };
}
export function ProjectsButton({ label }: { label?: string }) {
  const [open, show] = useState(false);
  return (
    <>
      <button
        aria-label={label ?? "Projects"}
        title="Manage projects"
        onClick={() => show(true)}
      >
        <Settings2 />
        {label}
      </button>
      {open && <Editor standalone close={() => show(false)} />}
    </>
  );
}
export const CurrentProject = createContext<Project | undefined>(undefined);
export function ProjectSelect({
  preferred: preferredId,
  preferCurrent,
  scope,
  use,
  choose,
  disabled,
  compact,
  selected,
}: {
  preferred?: string;
  preferCurrent?: boolean;
  scope?: Scope;
  use?: (repo: Repository, p: Project) => void;
  choose?: (p: Project) => void;
  disabled?: boolean;
  compact?: boolean;
  selected?: string;
}) {
  const { o, list, error, warn } = useProjects();
  const [open, show] = useState(false),
    [pending, wait] = useState(false);
  const tried = useRef(false);
  const current = useContext(CurrentProject);
  const linked = scope
    ? list.filter((p) => p.links.some((l) => matches(l, scope)))
    : [];
  async function pick(p: Project) {
    tried.current = true;
    warn("");
    if (choose) {
      choose(p);
      return;
    }
    wait(true);
    try {
      const r = await window.desktop.projects(o, {
        type: "use",
        id: p.id,
        version: p.version,
      });
      if (r.repository) use?.(r.repository, p);
    } catch (e) {
      warn(message(e));
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    const preferred =
      preferCurrent &&
      list.find(
        (p) =>
          p.id === (preferredId ?? current?.id) &&
          (!scope || linked.includes(p)),
      );
    const candidate =
      preferred || (linked.length === 1 ? linked[0] : undefined);
    if (!tried.current && candidate && !disabled && !selected && !open)
      void pick(candidate);
  }, [list]);
  const active = list.find((p) => p.root === selected);
  if (!o.account || (compact && !list.length)) return null;
  return (
    <div className="pj-picker">
      {!!list.length && (
        <select
          aria-label="Saved project"
          disabled={pending || disabled}
          value={active?.id ?? ""}
          onChange={(e) => {
            const p = list.find((p) => p.id === e.target.value);
            if (p) void pick(p);
          }}
        >
          <option value="" disabled>
            {linked.length > 1 ? "Choose a linked checkout" : "Saved projects"}
          </option>
          {[...linked, ...list.filter((p) => !linked.includes(p))].map((p) => (
            <option value={p.id} key={p.id}>
              {linked.includes(p) ? "★ " : ""}
              {p.name} · {p.branch}
              {list.some((q) => p !== q && p.name === q.name)
                ? " · " + p.root
                : ""}
            </option>
          ))}
        </select>
      )}
      {!compact && (
        <button disabled={pending || disabled} onClick={() => show(true)}>
          <Settings2 />
          {active ? "Project settings" : "Set up project"}
        </button>
      )}
      {active && !compact && (
        <small>
          {active.targets
            .filter((t) => t.enabled)
            .map(
              (t) =>
                t.dir +
                " · " +
                names[t.manager] +
                " · " +
                t.checks.length +
                " checks",
            )
            .join(" / ")}
        </small>
      )}
      {error && <Note tone="danger">{error}</Note>}
      {open && (
        <Editor
          initial={active ?? "new"}
          close={(p) => {
            show(false);
            if (p) void pick(p);
          }}
        />
      )}
    </div>
  );
}
function Editor({
  standalone,
  close,
  initial,
  override,
}: {
  standalone?: boolean;
  override?: { project: Snapshot; checks: string[] };
  close: (p?: Project) => void;
  initial?: Project | "new";
}) {
  const { o, list, error, warn } = useProjects();
  const [manual, write] = useState("");
  const [v, view] = useState<Preview>(),
    [s, edit] = useState<Settings>(),
    [dir, focus] = useState(""),
    [trials, report] = useState<Trial[]>([]),
    [busy, wait] = useState(""),
    [forget, remove] = useState(""),
    [providers, pick] = useState<TrackerInfo[]>();
  const t = s?.targets.find((x) => x.dir === dir);
  const choices = v?.found.filter((x) => x.dir === dir) ?? [],
    d = choices.find((x) => x.manager === t?.manager);
  const trial = trials.find((x) => x.dir === dir);
  const current =
    !!trial &&
    !!t &&
    trial.sha === v?.base.sha &&
    trial.stamp === trialKey(t, d, v?.inputs);
  function change(patch: Partial<Target>) {
    if (s)
      edit({
        ...s,
        targets: s.targets.map((x) => (x === t ? { ...x, ...patch } : x)),
      });
  }
  async function run(r: Request) {
    warn("");
    wait(r.type);
    try {
      const res = await window.desktop.projects(o, r);
      if (res.preview) {
        const a = res.preview,
          p = a.project;
        view(a);
        if (r.type === "inspect") {
          const suggested = defaults(a.found);
          const prior = r.ticket ? s : p;
          let targets = prior
            ? [
                ...prior.targets,
                ...suggested
                  .filter((x) => !prior.targets.some((y) => x.dir === y.dir))
                  .map((x) => ({ ...x, enabled: false })),
              ]
            : suggested;
          if (override && !r.ticket) {
            if (
              p?.version !== override.project.version ||
              p?.id !== override.project.id
            )
              throw Error("Settings changed. Compare with project first.");
            targets = targets.map((x) =>
              !x.enabled
                ? x
                : {
                    ...x,
                    checks: override.checks
                      .filter(
                        (c) => targetFor(override.project, c)?.dir === x.dir,
                      )
                      .map((c) => c.slice(line(x.dir, "").length)),
                  },
            );
          }
          edit({
            name: prior?.name ?? a.repo.root.split(/[\\/]/).pop()!,
            branch: a.base.name,
            targets,
            links: prior?.links ?? [],
          });
          focus(targets.some((x) => x.dir === dir) ? dir : targets[0].dir);
          if (!r.ticket) report(r.reconnect ? [] : (p?.trials ?? []));
        }
      }
      if (res.trial)
        report([res.trial, ...trials.filter((x) => x.dir !== dir)]);
      if (res.saved || r.type === "forget") {
        window.dispatchEvent(new Event("projects-updated"));
        if (res.saved) close(res.projects.find((p) => p.id === res.saved));
        else remove("");
      }
    } catch (e) {
      warn(message(e));
    } finally {
      wait("");
    }
  }
  useEffect(() => {
    if (initial)
      void run({
        type: "inspect",
        id: initial === "new" ? undefined : initial.id,
      });
  }, []);
  const updating = busy === "trial";
  const Surface = standalone ? Screen : Modal;
  return (
    <Surface
      title={v ? "Project settings" : "Projects"}
      close={busy ? undefined : () => close()}
    >
      <div className="pj">
        {v && s && t ? (
          <>
            <fieldset disabled={!!busy}>
              <div className="pj-head">
                <input
                  aria-label="Project name"
                  value={s.name}
                  onChange={(e) => edit({ ...s, name: e.target.value })}
                />
                <select
                  aria-label="Project base branch"
                  value={s.branch}
                  onChange={(e) =>
                    run({
                      type: "inspect",
                      ticket: v.ticket,
                      branch: e.target.value,
                    })
                  }
                >
                  {v.repo.branches.map((b) => (
                    <option key={b.name}>{b.name}</option>
                  ))}
                </select>
                <code>{v.base.sha.slice(0, 8)}</code>
                <button
                  onClick={() => run({ type: "inspect", ticket: v.ticket })}
                >
                  <RefreshCw />
                  Rescan
                </button>
              </div>
              <small>
                {v.repo.root} · {v.repo.remote ?? "Local checkout"}
              </small>
              <div className="pj-links">
                <button
                  onClick={async () => {
                    try {
                      pick(
                        (await window.desktop.issues("state", undefined))
                          .providers,
                      );
                    } catch (e) {
                      warn(message(e));
                    }
                  }}
                >
                  <Link2 />
                  Link tracker
                </button>
                {s.links.map((l, i) => (
                  <button
                    key={i}
                    title="Remove link"
                    onClick={() =>
                      edit({ ...s, links: s.links.filter((x) => x !== l) })
                    }
                  >
                    {l.provider} · {l.name} ×
                  </button>
                ))}
                <button
                  title={v.inputs}
                  onClick={() => run({ type: "inputs", ticket: v.ticket })}
                >
                  {v.inputs ? "Change offline inputs" : "Choose offline inputs"}
                </button>
                {v.inputs && (
                  <button
                    onClick={() =>
                      run({ type: "inputs", ticket: v.ticket, clear: true })
                    }
                  >
                    Clear
                  </button>
                )}
              </div>
              {v.inputs && <small>{v.inputs}</small>}
            </fieldset>
            {s.targets.some((x) => x.enabled && x.restore) && (
              <DependencyPanel
                key={JSON.stringify([v.ticket, s.targets, v.inputs])}
                disabled={!!busy}
                lock={(active) => {
                  wait(active ? "dependencies" : "");
                  warn("");
                }}
                request={(approval) =>
                  window.desktop.projects(o, {
                    type: "dependencies",
                    ticket: v.ticket,
                    settings: s,
                    approval,
                  })
                }
                cancel={(approval) =>
                  window.desktop.projects(o, {
                    type: "cancel",
                    ticket: v.ticket,
                    approval,
                  })
                }
              />
            )}
            <fieldset disabled={!!busy}>
              <div className="pj-grid">
                <div className="pj-dirs">
                  <h4>Directories</h4>
                  {s.targets.map((x) => (
                    <button
                      key={x.dir}
                      className={x === t ? "current" : ""}
                      onClick={() => focus(x.dir)}
                    >
                      <code>{x.dir === "." ? "Repository root" : x.dir}</code>
                      <small>
                        {names[x.manager]} ·{" "}
                        {x.enabled
                          ? x.checks.length +
                            (x.checks.length === 1 ? " check" : " checks")
                          : "Off"}
                      </small>
                      <small className="pj-status">
                        {stateFor(x, v, trials)}
                      </small>
                    </button>
                  ))}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const name = manual.trim() || ".";
                      if (!s.targets.some((x) => x.dir === name))
                        edit({
                          ...s,
                          targets: [
                            ...s.targets,
                            {
                              dir: name,
                              enabled: true,
                              checks: [],
                              restore: false,
                              manager: "manual",
                            },
                          ],
                        });
                      focus(name);
                      write("");
                    }}
                  >
                    <input
                      aria-label="Manual directory"
                      value={manual}
                      onChange={(e) => write(e.target.value)}
                      placeholder="Path or ."
                    />
                    <button>
                      <Plus />
                      Add directory
                    </button>
                  </form>
                </div>
                <div className="pj-details">
                  {s.targets.length > 1 && (
                    <button
                      className="pj-remove"
                      onClick={() => {
                        const rest = s.targets.filter((x) => x !== t);
                        edit({ ...s, targets: rest });
                        focus(rest[0].dir);
                      }}
                    >
                      Remove directory
                    </button>
                  )}
                  <label>
                    <input
                      type="checkbox"
                      checked={t.enabled}
                      onChange={() => change({ enabled: !t.enabled })}
                    />
                    Include {dir === "." ? "repository root" : dir}
                  </label>
                  <select
                    aria-label="Package manager"
                    value={t.manager}
                    onChange={(e) => {
                      const manager = e.target.value as Manager;
                      const x = choices.find((x) => x.manager === manager);
                      change({
                        manager,
                        restore: !!x && !x.problem,
                        checks: t.checks.length ? t.checks : (x?.checks ?? []),
                      });
                    }}
                  >
                    <option value="manual">Manual checks</option>
                    {choices.map((x) => (
                      <option key={x.manager} value={x.manager}>
                        {names[x.manager]}
                      </option>
                    ))}
                    {!d && t.manager !== "manual" && (
                      <option value={t.manager}>{t.manager} · missing</option>
                    )}
                  </select>
                  {choices.length > 0 && (
                    <small>Detected · {choices[0].files.join(", ")}</small>
                  )}
                  {d && d.checks.length > 0 && (
                    <details className="pj-evidence">
                      <summary>Suggested checks · {names[d.manager]}</summary>
                      <pre>{d.checks.join("\n")}</pre>
                    </details>
                  )}
                  {choices.length > 1 && !d && (
                    <Note>
                      Multiple managers detected. Choose one or keep manual
                      checks.
                    </Note>
                  )}
                  {d?.problem && <Note>{d.problem}</Note>}
                  {!d && t.manager !== "manual" && (
                    <Note>
                      Manager no longer detected. Choose another or switch to
                      manual checks.
                    </Note>
                  )}
                  {t.manager !== "manual" && (
                    <label>
                      <input
                        type="checkbox"
                        disabled={(!d || !!d.problem) && !t.restore}
                        checked={t.restore}
                        onChange={() => change({ restore: !t.restore })}
                      />
                      Restore dependencies
                    </label>
                  )}
                  {t.restore && (
                    <pre>
                      {setupCommands(
                        t,
                        navigator.platform.startsWith("Win"),
                      ).join("\n")}
                    </pre>
                  )}
                  {t.restore && (
                    <small>
                      {setupLabel(t)} ·{" "}
                      {
                        (
                          {
                            pnpm: "Public tarballs or pnpm/ in offline inputs",
                            pip: "Hashed PyPI wheels or local wheels/",
                            uv: "Locked PyPI wheels or local wheels/",
                            go: "Committed vendor/ or locked go.sum",
                            cargo:
                              "crates.io, vendor/ or cargo/ in offline inputs",
                            npm: "Verified npm cache",
                            manual: "",
                          } as const
                        )[t.manager]
                      }
                    </small>
                  )}
                  <div className="i-line">
                    <h4>Checks in order</h4>
                    <div className="spacer" />
                    {d &&
                      d.checks.join("\n") !== t.checks.join("\n") &&
                      !!d.checks.length && (
                        <button
                          title={d.checks.join("\n")}
                          onClick={() => change({ checks: d.checks })}
                        >
                          Use detected checks
                        </button>
                      )}
                  </div>
                  {t.checks.map((c, i) => (
                    <div className="pj-line" key={i}>
                      <input
                        aria-label={"Check " + (i + 1)}
                        value={c}
                        onChange={(e) =>
                          change({
                            checks: t.checks.map((x, j) =>
                              i === j ? e.target.value : x,
                            ),
                          })
                        }
                      />
                      {[-1, 1].map((delta) => (
                        <button
                          key={delta}
                          aria-label={delta < 0 ? "Move up" : "Move down"}
                          disabled={t.checks[i + delta] === undefined}
                          onClick={() => {
                            const checks = [...t.checks];
                            checks.splice(i, 1);
                            checks.splice(i + delta, 0, c);
                            change({ checks });
                          }}
                        >
                          {delta < 0 ? <ArrowUp /> : <ArrowDown />}
                        </button>
                      ))}
                      <button
                        aria-label="Remove check"
                        onClick={() =>
                          change({ checks: t.checks.filter((_, j) => i !== j) })
                        }
                      >
                        ×
                      </button>
                    </div>
                  ))}
                  <button onClick={() => change({ checks: [...t.checks, ""] })}>
                    <Plus />
                    Add check
                  </button>
                  <div className="pj-trial">
                    <strong>
                      {updating ? (
                        "Trying setup…"
                      ) : trial && !current ? (
                        "Previous trial · settings, environment or commit changed"
                      ) : trial?.status === "passed" ? (
                        <>
                          <CheckCircle2 /> Verified
                        </>
                      ) : trial ? (
                        trial.step
                      ) : (
                        stateFor(t, v, trials) + " · untested"
                      )}
                    </strong>
                    {trial && (
                      <small>
                        {trial.sha.slice(0, 8)} ·{" "}
                        {new Date(trial.at).toLocaleString()}
                      </small>
                    )}
                    {trial?.output && (
                      <details open={trial.status !== "passed"}>
                        <summary>Trial output</summary>
                        <pre>{trial.output}</pre>
                      </details>
                    )}
                  </div>
                </div>
              </div>
            </fieldset>
            {error && <Note tone="danger">{error}</Note>}
            <footer>
              <small>
                Trials run this directory in a disposable copy.
                <br />
                Saving never runs a command.
              </small>
              <div className="spacer" />
              {updating ? (
                <button
                  onClick={() =>
                    window.desktop.projects(o, {
                      type: "cancel",
                      ticket: v.ticket,
                    })
                  }
                >
                  Cancel trial
                </button>
              ) : (
                <button
                  disabled={
                    !!busy ||
                    !t.enabled ||
                    (!t.restore && !t.checks.some((c) => c.trim()))
                  }
                  onClick={() =>
                    run({ type: "trial", ticket: v.ticket, dir, settings: s })
                  }
                >
                  <Play />
                  Try setup
                </button>
              )}
              <Button
                disabled={!!busy}
                busy={busy === "save"}
                onClick={() =>
                  run({ type: "save", ticket: v.ticket, settings: s })
                }
              >
                {busy === "save" ? "Saving…" : "Save locally"}
              </Button>
            </footer>
          </>
        ) : (
          <>
            <h2>Saved checkouts</h2>
            <p>
              Reuse a branch, dependencies and checks across tasks. Settings
              stay on this desktop.
            </p>
            {list.map((p) => (
              <div className="pj-item" key={p.id}>
                <button
                  disabled={!!busy}
                  onClick={() => run({ type: "inspect", id: p.id })}
                >
                  <FolderGit2 />
                  <span>
                    {p.name} · {p.branch}
                    <small>{p.root}</small>
                  </span>
                </button>
                <button
                  disabled={!!busy}
                  onClick={() =>
                    run({ type: "inspect", id: p.id, reconnect: true })
                  }
                >
                  Reconnect
                </button>
                <Button
                  kind={forget === p.id ? "danger" : "quiet"}
                  disabled={!!busy}
                  onClick={() =>
                    forget === p.id
                      ? run({ type: "forget", id: p.id, version: p.version })
                      : remove(p.id)
                  }
                >
                  {forget === p.id ? "Confirm forget settings" : "Forget"}
                </Button>
              </div>
            ))}
            {error && <Note tone="danger">{error}</Note>}
            <Button busy={!!busy} onClick={() => run({ type: "inspect" })}>
              {!busy && <Plus />}Set up project
            </Button>
          </>
        )}
      </div>
      {providers && s && (
        <ProjectPicker
          providers={providers}
          configured={(x) => pick(x.providers)}
          close={() => pick(undefined)}
          connect={async (provider, project) => {
            const scope = await window.desktop.issues("destination", {
              provider,
              project,
            });
            if (!s.links.some((l) => matches(l, scope)))
              edit({
                ...s,
                links: [
                  ...s.links,
                  {
                    provider: scope.provider,
                    user: scope.user.id,
                    project: scope.project.id,
                    name: scope.project.name,
                  },
                ],
              });
            pick(undefined);
          }}
        />
      )}
    </Surface>
  );
}

export function ProjectSummary({
  project,
  checks,
}: {
  project: Snapshot;
  checks: string[];
}) {
  return (
    <div className="pj-summary">
      <strong>
        {project.name} · settings v{project.version}
      </strong>
      {project.inputs && <small>Offline inputs · {project.inputs}</small>}
      {checks
        .filter((c) => !targetFor(project, c))
        .map((c) => (
          <code key={c}>Additional · root · {c}</code>
        ))}
      {project.targets.map((t) => {
        const applied = checks.filter((c) => targetFor(project, c) === t);
        if (!applied.length) return null;
        return (
          <div key={t.dir}>
            <b>{t.dir}</b> · {setupLabel(t)}
            {t.problem && t.restore && <Note>{t.problem}</Note>}
            {setupCommands(t, navigator.platform.startsWith("Win")).map((c) => (
              <code key={c}>{c}</code>
            ))}
            {applied.map((c) => (
              <code key={c}>
                {t.checks.some((x) => line(t.dir, x) === c)
                  ? "Project"
                  : "Additional"}{" "}
                · {c}
              </code>
            ))}
          </div>
        );
      })}
    </div>
  );
}
export function PlanSettings({
  task: t,
  act,
  value,
  update,
  disabled,
  dirty,
}: {
  task: Task;
  act: (a: TaskAction) => Promise<TaskResult>;
  value: Plan;
  update: (p: Plan) => void;
  disabled: boolean;
  dirty: boolean;
}) {
  const { list, error, warn } = useProjects();
  const [next, compare] = useState<Snapshot>(),
    [editor, open] = useState(false),
    [busy, wait] = useState(false);
  const saved = list.find((p) => p.root === t.root);
  const project = t.project;
  if (!project && !saved) return null;
  const queued = t.phase === "queued";
  async function request(a: TaskAction) {
    wait(true);
    warn("");
    try {
      const result = await act(a);
      compare(result.project);
    } catch (e) {
      warn(message(e));
    } finally {
      wait(false);
    }
  }
  return (
    <details className="pj-plan">
      <summary>
        {project
          ? project.name + " · settings v" + project.version
          : "Saved project available"}
        {saved && saved.version !== project?.version
          ? " · Compare with project"
          : ""}
      </summary>
      {project && (
        <>
          <ProjectSummary project={project} checks={value.checks} />
          {project.targets.map((x) => {
            const included = x.checks.some((c) =>
              value.checks.includes(line(x.dir, c)),
            );
            return (
              <div key={x.dir} className="pj-links">
                <b>{x.dir}</b>
                {!!x.checks.length && (
                  <button
                    disabled={busy || disabled || queued}
                    onClick={() => {
                      const set = x.checks.map((c) => line(x.dir, c));
                      try {
                        update({
                          ...value,
                          checks: included
                            ? value.checks.filter((c) => !set.includes(c))
                            : mergeChecks(value.checks, set),
                        });
                      } catch (e) {
                        warn(message(e));
                      }
                    }}
                  >
                    {included ? "Remove checks" : "Include checks"}
                  </button>
                )}
                {(x.restore ||
                  saved?.targets.some((y) => y.dir === x.dir && y.restore)) && (
                  <button
                    disabled={busy || disabled || queued || dirty}
                    onClick={() =>
                      request({
                        type: "toggleRestore",
                        revision: t.version,
                        id: t.id,
                        dir: x.dir,
                      })
                    }
                  >
                    {x.restore
                      ? "Skip setup for this task"
                      : "Restore dependencies"}
                  </button>
                )}
              </div>
            );
          })}
        </>
      )}
      {saved && (
        <>
          <button
            disabled={busy || disabled}
            onClick={() =>
              request({ type: "compareProject", revision: t.version, id: t.id })
            }
          >
            Compare with project
          </button>
          {project &&
            saved.version === project.version &&
            saved.id === project.id && (
              <button
                disabled={busy || disabled || queued}
                onClick={() => open(true)}
              >
                Save checks as defaults…
              </button>
            )}
        </>
      )}
      {next && (
        <div>
          <ProjectSummary project={next} checks={projectChecks(next)} />
          <p>
            Replace project checks and keep additional commands. Review the
            updated plan before approval.
          </p>
          <button
            disabled={disabled || busy || queued || dirty}
            onClick={() =>
              request({
                type: "applyProject",
                revision: t.version,
                id: t.id,
                expected: JSON.stringify(next),
              })
            }
          >
            {queued
              ? "Dequeue to apply"
              : dirty
                ? "Save plan first"
                : "Apply to this plan"}
          </button>
        </div>
      )}
      {editor && saved && project && (
        <Editor
          initial={saved}
          override={{ project, checks: value.checks }}
          close={() => open(false)}
        />
      )}
      {error && <Note tone="danger">{error}</Note>}
    </details>
  );
}
