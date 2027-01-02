import { agentLabel, assigned } from "../tasks/types";
import { BatchPanel } from "./BatchPanel";
import { remaining } from "./approval";
import { dependencyApproval } from "../recovery/dependency";
import { PlanChanges } from "../recovery/view";
import { FeatureFinish } from "../art";
import { Button, Modal, Note, StepTrack } from "../design/Controls";
import { Screen } from "../workspace/Screen";
import { useMergeReports, type MergeProps } from "./merge-view";
import { mergeSummary, pendingStep } from "./merges";
import { TargetReview, useTargets } from "./update-view";
import { attention, type Impact } from "./updates";
import { Coordination, ReferencePicker } from "./coordination";
import {
  setupName,
  candidates,
  overview,
  requirements,
  type Reference,
} from "./repositories";
import { SharePanel, useSharing } from "./share-view";
import type { Summary } from "./share-model";
import type { Item } from "../workspace/model";
import { useState, useLayoutEffect, useEffect } from "react";
import {
  GitFork,
  ArrowRight,
  CircleCheck,
  CircleDashed,
  LockKeyhole,
  GitPullRequest,
  Layers,
  FlaskConical,
  Pencil,
} from "lucide-react";
import { message } from "../issues/components";
import type { Task, TaskBridge, Branch } from "../tasks/types";
import type { Owner } from "../explore/types";
import type { Memory } from "../workspace/memory";
import { Combine, Resolve } from "../combine/view";
import {
  input,
  type Selection,
  type Resolution,
  type Conflict,
} from "../combine/types";
import {
  progress,
  parents,
  taskFor,
  nextRow,
  combinedFor,
  type Feature,
  type Breakdown,
} from "./model";
import { taskStatus, matchesPull } from "../delivery/status";
import { Editor } from "./editor";
function fullyMerged(
  f: Feature,
  repositories: ReturnType<typeof candidates>,
  combined: Task | undefined,
  rows: ReturnType<typeof progress>,
) {
  if (f.projects)
    return repositories.length > 0 && repositories.every((r) => r.merged);
  if (f.mode === "one")
    return (
      !!combined &&
      matchesPull(combined) &&
      combined.delivery?.lifecycle?.stage === "merged"
    );
  return rows.length > 0 && rows.every((r) => r.merged);
}
export type Draft = {
  compatible?: string[];
  root?: string;
  id: string;
  owner: Owner;
  version: string;
  message: number;
  plan: Breakdown;
  base: Branch;
  name: string;
  revision?: number;
  idea?: boolean;
  key?: string;
};
export type Begin = (d: Draft) => void;
type Props = {
  idea: (id: string) => void;
  followUp: (draft: { title: string; body: string }) => void;
  tasks: Task[];
  act: TaskBridge["act"];
  book: Memory;
  open: (id: string) => void;
  capacity: boolean;
  homeVisible: boolean;
  activityOpen: boolean;
  acceptances: number;
  owner: Omit<Owner, "model">;
};
const repo = (f: Feature) =>
  f.projects?.map((p) => p.name).join(" + ") ?? f.root.split(/[\\/]/).at(-1)!;
function delivery(t: Task) {
  const d = t.delivery;
  return [
    d?.pull && "#" + d.pull.number,
    taskStatus(t),
    d?.ci && "CI " + d.ci.state,
    d?.ci?.unanswered ? d.ci.unanswered + " unanswered" : "",
    d?.lifecycle?.stage === "merged" && !d.lifecycle.release
      ? "Release unconfirmed"
      : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
function summary(f: Feature, tasks: Task[]) {
  const rows = progress(f, tasks),
    n = nextRow(rows),
    done = rows.filter((r) => r.ok).length;
  if (done !== rows.length) return n.s.title + " · " + n.status;
  if (f.projects) return overview(f, tasks);
  if (f.mode === "one") {
    const t = combinedFor(f, tasks);
    return t ? delivery(t) : "Ready to test together";
  }
  const merged = rows.filter((r) => r.merged).length;
  return (
    merged +
    " of " +
    rows.length +
    " merged" +
    (merged === rows.length
      ? ""
      : " · " +
        n.s.title +
        " · " +
        (n.branch ? delivery(n.branch) : "Waiting for merge"))
  );
}
export function useFeatures(props: Props) {
  const { book, owner, tasks } = props;
  const [records, set] = useState<Feature[]>([]),
    [view, show] = useState(""),
    [review, reviewOnOpen] = useState(false),
    [drafts, write] = useState<Draft[]>([]),
    [error, warn] = useState("");
  const draft = drafts.find((d) => view === "edit:" + d.id);
  const features = records.filter(
    (f) => f.account === owner.account && f.provider === owner.provider,
  );
  const targets = useTargets(features, tasks, props.homeVisible, view);
  const merges = useMergeReports(features, tasks, props.homeVisible, view);
  const refreshTargets = () => {
    targets.refresh();
    merges.refresh();
  };
  const [inspectTargets, inspect] = useState(false);
  const sharing = useSharing(features, props.homeVisible, view, tasks);
  const [planning, planBatch] = useState(false);
  function visit(id: string, review = false, targets = false, batch = false) {
    planBatch(batch);
    inspect(targets);
    reviewOnOpen(review);
    show(id);
    book.put("features:view", id);
  }
  function begin(d: Draft) {
    const next = [d, ...drafts.filter((other) => other.id !== d.id)];
    book.put(
      "features:drafts",
      next.map((x) => x.id),
    );
    book.put("features:draft:" + d.id, d);
    write(next);
    visit("edit:" + d.id);
  }
  function discard(id: string) {
    const next = drafts.filter((d) => d.id !== id);
    write(next);
    book.put(
      "features:drafts",
      next.map((x) => x.id),
    );
    book.removeItem("features:draft:" + id);
  }
  useLayoutEffect(() => {
    set([]);
    planBatch(false);
    show(book.get("features:view", ""));
    write(
      book
        .get<string[]>("features:drafts", [])
        .flatMap(
          (id) => book.get<Draft | null>("features:draft:" + id, null) ?? [],
        ),
    );
    warn("");
  }, [book]);
  // Acceptance can create a hold even when it doesn't create a new task.
  // Refresh after the desktop finishes advancing all affected batches.
  useEffect(() => {
    if (!owner.account) return;
    let live = true;
    void window.desktop.tasks
      .act({ type: "features" })
      .then((r) => {
        if (live && r.features) set(r.features);
      })
      .catch((e) => {
        if (live) warn(message(e));
      });
    return () => {
      live = false;
    };
  }, [view, book, props.activityOpen, props.acceptances]);
  const close = () => visit("");
  const feature = features.find((f) => f.id === view);
  const destination = (t: Task) => {
    const f = features.find(
      (f) =>
        f.id === (t.feature?.id ?? t.combined?.feature) ||
        (t.combined &&
          !t.combined.feature &&
          t.combined.sources.some((p) =>
            tasks.some(
              (source) => source.id === p.id && source.feature?.id === f.id,
            ),
          )),
    );
    if (
      f &&
      (t.feature?.start ||
        (t.combined && (!t.combined.feature || f.mode === "separate")) ||
        (t.feature && f.mode === "one"))
    )
      return () => visit(f.id);
  };
  const links = features.map((f) => (
    <button className="ft-link" key={f.id} onClick={() => visit(f.id)}>
      <GitFork />
      <span>
        <strong>{f.title}</strong>
        <small>
          {repo(f)} · {summary(f, tasks)}
        </small>
      </span>
      <ArrowRight />
    </button>
  ));
  const save = async (plan: Breakdown, batch = false) => {
    if (!draft) return;
    if (draft.revision) {
      const r = await props.act({
        type: "editFeature",
        feature: draft.id,
        version: draft.revision,
        plan,
      });
      set(r.features!);
    } else {
      await window.desktop.explore(draft.owner, {
        type: "saveFeature",
        message: draft.message,
        version: draft.version,
        id: draft.id,
        plan,
      });
      set((await props.act({ type: "features" })).features!);
    }
    discard(draft.id);
    visit(draft.id, false, false, batch);
  };

  function back(t: Task) {
    const f = features.find(
      (f) =>
        f.id === (t.feature?.id ?? t.combined?.feature) ||
        f.steps.some((s) => s.existing === t.id),
    );
    return (
      f && (
        <button onClick={() => visit(f.id)}>
          <GitFork />
          Feature
        </button>
      )
    );
  }
  const items: Item[] = features.map((f) => {
    const rows = progress(f, tasks),
      next = nextRow(rows);
    const tracker = sharing.state.get(f.id);
    const report = merges.reports.get(f.id);
    const merging = report && mergeSummary(report);
    const executing = pendingStep(report?.batch) && !report?.batch?.paused;
    const change = targets.state.get(f.id)?.find(attention);
    const deliveries = candidates(f, tasks);
    const target = f.projects
      ? deliveries.find((r) => !r.merged)?.task
      : f.mode === "one"
        ? combinedFor(f, tasks)
        : next.branch;
    const focus = rows.every((r) => r.ok) ? target : next.task;
    const done = fullyMerged(f, deliveries, target, rows);
    const running =
      focus &&
      ["planning", "preparing", "implementing", "testing"].includes(
        focus.phase,
      );
    const queued = focus?.phase === "queued" && !focus.queue?.hold;
    return {
      id: "feature:" + f.id,
      feature: f.id,
      title: f.title,
      project: repo(f),
      projectId: JSON.stringify(["local", f.account, f.root]),
      relatedProjects: f.bindings?.map((b) => ({
        id: JSON.stringify(["local", f.account, b.root]),
        name: b.setup.name,
      })),
      reason: change
        ? change.name +
          " · " +
          (change.problem
            ? "Check target"
            : change.target === change.base.sha
              ? "Reference changed"
              : "Target changed")
        : tracker?.attention
          ? tracker.offline
            ? "Feature · Tracker unavailable"
            : "Feature · Review tracker changes"
          : "Feature · " + (merging ?? summary(f, tasks)),
      action: change
        ? "Review update"
        : tracker?.attention
          ? "Review changes"
          : merging
            ? "View merges"
            : "Open feature",
      group:
        change || tracker?.attention
          ? "Needs you"
          : executing
            ? "Running"
            : merging
              ? "Needs you"
              : done
                ? "Recent"
                : running
                  ? "Running"
                  : queued
                    ? "Queued"
                    : "Needs you",
      priority: focus?.queue?.order ?? 2,
      icon: running ? "run" : "plan",
      updated: Math.max(
        f.updated,
        ...rows.map((r) => r.task?.updated ?? 0),
        target?.updated ?? 0,
        ...deliveries.map((r) => r.task?.updated ?? 0),
      ),
      started: running ? focus.started : undefined,
      keywords: ["feature", f.outcome, ...rows.map((r) => r.s.title)].join(" "),
    };
  });
  const grouped = new Set(
    tasks
      .filter((t) =>
        features.some(
          (f) =>
            f.id === (t.feature?.id ?? t.combined?.feature) ||
            f.steps.some((s) => s.existing === t.id),
        ),
      )
      .map((t) => t.id),
  );
  function home(list: Item[]) {
    return [
      ...items,
      ...list.filter(
        (i) => i.view?.kind !== "task" || !grouped.has(i.view.id!),
      ),
    ].sort((a, b) => b.updated - a.updated);
  }
  function openFeature(id: string) {
    const f = features.find((f) => f.id === id);
    // An explicit action from Home opens the next decision. Project resume
    // goes through visit directly to preserve the previously selected step.
    if (f) book.put("feature:step:" + id, nextRow(progress(f, tasks)).s.key);
    const changed = targets.state.get(id)?.some(attention);
    visit(id, !changed && sharing.state.get(id)?.attention, changed);
  }
  return {
    active: !!(feature || draft),
    current: feature?.id,
    resume: (id: string) => visit(id),
    records: features,
    list: () => visit("list"),
    refreshTargets,
    reviewTarget: (t: Task) =>
      t.combined?.feature
        ? () => visit(t.combined!.feature!, false, true)
        : undefined,
    begin,
    back,
    destination,
    home,
    items,
    openFeature,
    decisions: features.flatMap((f) =>
      !f.batch
        ? []
        : progress(f, tasks).flatMap(({ s, task, blocked }) => {
            const hold = f.batch!.holds.find((h) => h.key === s.key);
            if (task || blocked.length || !hold) return [];
            return [
              {
                id: f.id + "-" + s.key,
                title: s.title,
                feature: f.title,
                reason: hold.reason,
                open: () => {
                  book.put("feature:step:" + f.id, s.key);
                  visit(f.id);
                },
              },
            ];
          }),
    ),
    async fromBacklog(id: string, batch = false) {
      set((await props.act({ type: "features" })).features!);
      visit(id, false, false, batch);
    },
    modal: draft ? (
      <Editor
        draft={draft}
        tasks={tasks}
        save={save}
        update={begin}
        close={close}
      />
    ) : feature ? (
      <Workspace
        key={feature.id}
        planning={planning}
        planBatch={planBatch}
        reload={set}
        impacts={targets.state.get(feature.id) ?? []}
        refreshTargets={refreshTargets}
        report={merges.reports.get(feature.id)}
        setReport={(r) => merges.change(feature.id, r)}
        inspectTargets={inspectTargets}
        inspect={inspect}
        {...props}
        f={feature}
        close={close}
        review={review}
        tracker={sharing.state.get(feature.id)}
        update={(s) => sharing.change(feature.id, s)}
        hasDraft={drafts.some((d) => d.id === feature.id)}
        edit={(plan) =>
          begin(
            drafts.find((x) => x.id === feature.id) ?? {
              id: feature.id,
              revision: feature.version,
              idea: !!feature.source.idea,
              owner: { ...owner, model: feature.model },
              base: feature.base,
              root: feature.root,
              name: repo(feature),
              message: feature.source.message,
              version: "",
              plan: plan ?? {
                title: feature.title,
                outcome: feature.outcome,
                steps: feature.steps,
                checks: feature.checks,
                mode: feature.mode,
                projects: feature.projects,
              },
            },
          )
        }
      />
    ) : view === "list" ? (
      <Modal title="Features" close={close}>
        <div className="i-scroll i-pad ft-list">
          {error && <Note tone="danger">{error}</Note>}
          {drafts.map((d) => (
            <div key={d.id} className="i-line">
              <button className="ft-link" onClick={() => visit("edit:" + d.id)}>
                <Pencil />
                Resume draft · {d.plan.title}
              </button>
              <details>
                <summary>Discard</summary>
                <Button kind="danger" onClick={() => discard(d.id)}>
                  Discard draft
                </Button>
              </details>
            </div>
          ))}
          {links}
          <p>
            To plan a feature, open a repository conversation and choose{" "}
            <strong>Turn into work</strong>, then{" "}
            <strong>Plan a feature</strong>.
          </p>
        </div>
      </Modal>
    ) : null,
  };
}
function rowsReady(f: Feature, tasks: Task[]) {
  return progress(f, tasks).every((r) => r.ok);
}
function Workspace({
  planning,
  planBatch,
  idea,
  report,
  setReport,
  impacts,
  refreshTargets,
  inspectTargets,
  inspect,
  reload,
  followUp,
  f,
  tasks,
  act,
  open,
  close,
  edit,
  tracker,
  review,
  update,
  hasDraft,
  book,
  capacity,
}: Props & {
  impacts: Impact[];
  report?: MergeProps["report"];
  setReport: MergeProps["setReport"];
  refreshTargets: () => void;
  inspectTargets: boolean;
  inspect: (show: boolean) => void;
  planning: boolean;
  planBatch: (v: boolean) => void;
  reload: (features: Feature[]) => void;
  f: Feature;
  close: () => void;
  edit: (plan?: Breakdown) => void;
  tracker?: Summary;
  review: boolean;
  update: (s: Summary) => void;
  hasDraft: boolean;
}) {
  const [coord, coordinate] = useState(
      () => !!f.projects && rowsReady(f, tasks) && !review,
    ),
    [project, build] = useState(""),
    [refs, change] = useState<Reference[]>([]);
  const [sharing, share] = useState(false);
  useEffect(() => {
    if (review) share(true);
  }, [review]);
  const rows = progress(f, tasks),
    next = nextRow(rows),
    saved = "feature:step:" + f.id;
  const [key, pick] = useState(() => book.get(saved, next.s.key)),
    [error, warn] = useState(""),
    [busy, wait] = useState(false);
  const [group, combine] = useState<"inputs" | "full">(),
    [detail, show] = useState<{
      text: string;
      target?: string;
      title: string;
    }>();
  const [conflict, resolve] = useState<{
    c: Conflict;
    path: string;
    target: string;
    resolutions: Resolution[];
  }>();
  const row = rows.find((r) => r.s.key === key) ?? next,
    { s, task, blocked, ok, stale } = row;
  const approvedScope = f.batch?.scopes.find((scope) => scope.key === s.key);
  const reviewInputs =
    !task &&
    f.batch?.holds.some((h) => h.key === s.key && h.recheck === f.version);
  const ancestors = parents(f, s);
  const prereqs = ancestors
    .filter((p) => p.project === s.project)
    .map((p) => taskFor(f, p, tasks)!);
  const external = ancestors
    .filter((p) => p.project !== s.project)
    .map((p) => taskFor(f, p, tasks)!);
  const current = refs.filter((r) =>
    external.some((t) => t?.id === r.id && t.revision?.tree === r.tree),
  );
  const repositories = candidates(f, tasks);
  const count = rows.filter((r) => r.ok).length,
    combined = combinedFor(f, tasks);
  const all = count === rows.length;
  function select(key: string) {
    change([]);
    pick(key);
    warn("");
    book.put(saved, key);
  }
  function go(id: string) {
    close();
    open(id);
  }
  async function run(fn: () => Promise<void>) {
    wait(true);
    warn("");
    try {
      await fn();
    } catch (e) {
      warn(message(e));
    } finally {
      wait(false);
    }
  }
  const request = { feature: f.id, version: f.version, key: s.key };
  async function prepare(selection?: Selection) {
    const r = await act({
      type: "prepareStep",
      ...request,
      inputs: ancestors.map((p) => input(taskFor(f, p, tasks)!)),
      references: current,
      resolutions: selection?.resolutions ?? [],
    });
    go(r.id!);
  }
  async function branch(target?: string, resolutions: Resolution[] = []) {
    const r = await act({
      type: "prepareBranch",
      ...request,
      source: input(task!),
      target,
      resolutions,
    });
    if (r.id) return go(r.id);
    if (r.group) {
      const file = r.group.files[0];
      resolve({
        c: file.conflict!,
        path: file.path,
        target: r.tip!,
        resolutions,
      });
      return;
    }
    show({
      title: "Check merged prerequisites · " + r.tip!.slice(0, 9),
      text:
        r.diff ||
        "The target contains the accepted prerequisite code unchanged.",
      target: r.tip,
    });
  }
  const canBranch = parents(f, s).every(
    (p) => rows.find((r) => r.s === p)?.merged,
  );
  const deliveries = f.projects
    ? repositories.map((r) => r.task)
    : f.mode === "one"
      ? [combined]
      : rows.map((r) => r.branch);
  const pulls = deliveries.filter((t): t is Task => !!t?.delivery?.pull);
  async function refresh() {
    refreshTargets();
    const failures: string[] = [];
    for (const t of pulls) {
      try {
        await act({
          type: "trackPull",
          id: t.id,
          tree: t.revision!.tree,
          serial: t.review!.serial,
        });
      } catch (e) {
        failures.push(t.issue.title + " · " + message(e));
      }
    }
    if (failures.length) throw Error(failures.join(" · "));
  }
  const groups = f.projects
    ? f.projects.map((p) => ({
        label: p.name + " · " + p.base.name + " · " + p.base.sha.slice(0, 8),
        test: (r: typeof row) => r.s.project === p.id,
      }))
    : [
        {
          label: "Needs attention",
          test: (r: typeof row) =>
            !r.blocked.length &&
            !r.ok &&
            (r.stale ||
              (!r.task && f.batch?.holds.some((h) => h.key === r.s.key)) ||
              (!!r.task &&
                ["paused", "review", "draft"].includes(r.task.phase)) ||
              !!r.task?.queue?.hold),
        },
        {
          label: "Ready to plan",
          test: (r: typeof row) =>
            !r.task &&
            !r.blocked.length &&
            !f.batch?.holds.some((h) => h.key === r.s.key),
        },
        {
          label: "In progress",
          test: (r: typeof row) =>
            !!r.task &&
            !r.blocked.length &&
            !r.ok &&
            !r.stale &&
            !["paused", "review", "draft"].includes(r.task.phase) &&
            !r.task.queue?.hold,
        },
        { label: "Waiting", test: (r: typeof row) => !!r.blocked.length },
        { label: "Accepted", test: (r: typeof row) => r.ok },
      ];
  return (
    <Screen title="Feature workspace" close={busy ? undefined : close}>
      {planning && (
        <BatchPanel
          f={f}
          act={act}
          tasks={tasks}
          close={() => planBatch(false)}
          open={go}
          decision={(key) => {
            planBatch(false);
            select(key);
          }}
          complete={(updated) => {
            reload(updated);
            planBatch(false);
          }}
        />
      )}
      {sharing && (
        <SharePanel
          followUp={(draft) => {
            close();
            followUp(draft);
          }}
          f={f}
          tasks={tasks}
          update={update}
          hasDraft={hasDraft}
          adopt={edit}
          close={() => share(false)}
        />
      )}
      <div className="ft">
        <section className="ft-summary">
          <div className="i-line">
            <h2>{f.title}</h2>
            <div className="spacer" />
            {f.mode === "one" && (
              <Button
                disabled={!impacts.length}
                kind={impacts.some(attention) ? "primary" : "quiet"}
                onClick={() => inspect(true)}
              >
                {impacts.some(attention) ? "Review update" : "Targets"}
              </Button>
            )}
            <button className="ft-share" onClick={() => share(true)}>
              {tracker?.attention
                ? "Review changes"
                : f.source.backlog
                  ? "Issue coverage"
                  : tracker?.shared
                    ? "Shared plan"
                    : tracker
                      ? "Resume sharing"
                      : "Share plan"}
            </button>
            {f.source.idea && (
              <button onClick={() => idea(f.source.idea!)}>Source idea</button>
            )}
            <button onClick={() => edit()}>
              <Pencil />
              Edit feature
            </button>
          </div>
          <small>
            {f.projects
              ? f.projects.length + " repositories"
              : repo(f) +
                " · " +
                f.base.name +
                " · " +
                f.base.sha.slice(0, 9)}{" "}
            · {count} of {rows.length} accepted
          </small>
          <p>{f.outcome}</p>
          {remaining(f, tasks).length > 0 && (
            <div className="fb-start">
              <Button
                disabled={busy || hasDraft}
                onClick={() => planBatch(true)}
              >
                Plan remaining tasks
              </Button>
              <small>
                {hasDraft
                  ? "Finish your feature edits before planning."
                  : "Review the remaining work together or plan a task below."}
              </small>
            </div>
          )}
          {f.batch && (
            <small>
              {
                "Batch approved · Accept each prerequisite locally to unlock its dependents."
              }
            </small>
          )}
          {fullyMerged(f, repositories, combined, rows) && <FeatureFinish />}
          <StepTrack
            steps={rows.map((r) => ({
              key: r.s.key,
              title: r.s.title,
              status: r.status,
              done: r.ok,
            }))}
            selected={s.key}
            select={select}
          />
        </section>
        <div className="ft-split">
          <aside>
            {groups.map((g) => {
              const list = rows.filter(g.test);
              return (
                list.length > 0 && (
                  <div key={g.label}>
                    <strong>{g.label}</strong>
                    {list.map((r) => (
                      <button
                        key={r.s.key}
                        aria-pressed={r === row}
                        onClick={() => select(r.s.key)}
                      >
                        {r.ok ? (
                          <CircleCheck />
                        ) : r.blocked.length ? (
                          <LockKeyhole />
                        ) : (
                          <CircleDashed />
                        )}
                        <span>
                          {r.s.title}
                          <small>
                            {f.mode === "separate" && r.branch?.delivery?.pull
                              ? delivery(r.branch)
                              : r.status}
                          </small>
                        </span>
                      </button>
                    ))}
                  </div>
                )
              );
            })}
          </aside>
          <section key={s.key}>
            {s.project && (
              <small>
                {f.projects!.find((p) => p.id === s.project)!.name} ·{" "}
                {f
                  .bindings!.find((b) => b.setup.id === s.project)!
                  .setup.targets.map(setupName)
                  .join(", ") || "Manual setup"}
              </small>
            )}
            <h2>{s.title}</h2>
            <p>{s.goal}</p>
            <h3>Acceptance criteria</h3>
            <p>{s.criteria}</p>
            {s.needs.length > 0 && <h3>Builds on</h3>}
            {s.needs.map((n) => {
              const r = rows.find((r) => r.s.key === n.key)!;
              return (
                <button
                  key={n.key}
                  className="ft-edge"
                  onClick={() => select(n.key)}
                >
                  {r.ok ? <CircleCheck /> : <LockKeyhole />}
                  <span>
                    {r.s.project && r.s.project !== s.project
                      ? f.projects?.find((p) => p.id === r.s.project)?.name +
                        " · "
                      : ""}
                    {r.s.title}
                    <small>{n.reason}</small>
                  </span>
                </button>
              );
            })}
            {rows.some((r) => r.s.needs.some((n) => n.key === s.key)) && (
              <h3>Unlocks</h3>
            )}
            {rows
              .filter((r) => r.s.needs.some((n) => n.key === s.key))
              .map((r) => (
                <button key={r.s.key} onClick={() => select(r.s.key)}>
                  <GitFork />
                  {r.s.title}
                </button>
              ))}
            <p>{row.status}</p>
            {stale && (
              <p>
                Earlier work is preserved. Start a fresh plan with the current
                inputs once they’re accepted.
              </p>
            )}
            {external.length > 0 && !blocked.length && (!task || stale) && (
              <ReferencePicker
                key={s.key}
                f={f}
                tasks={external}
                act={act}
                step={s.key}
                refs={current}
                change={change}
              />
            )}
            {!task &&
              f.batch?.holds
                .filter((h) => h.key === s.key)
                .map((h) => (
                  <Note key={h.key}>
                    {h.reason}{" "}
                    {h.recheck === f.version && !blocked.length ? (
                      <details className="rc-dependency">
                        <summary>
                          {approvedScope?.reviewReferences
                            ? "Review inputs and references"
                            : "Review changed prerequisites"}
                        </summary>
                        {[...prereqs, ...external].map((p) => {
                          const before =
                            approvedScope?.prior?.find((x) => x.id === p.id)
                              ?.plan ??
                            f.batch!.scopes.find(
                              (x) => x.key === p.feature?.key,
                            )?.plan;
                          return (
                            <div key={p.id}>
                              <strong>
                                {p.issue.title} · {p.revision!.tree.slice(0, 9)}
                              </strong>
                              {before && (
                                <PlanChanges before={before} after={p.plan} />
                              )}
                            </div>
                          );
                        })}
                        <p>
                          Continue {s.title} with its approved scope and these
                          accepted revisions.
                        </p>
                        {f
                          .batch!.scopes.filter((x) => x.key === s.key)
                          .map((x) => (
                            <div key={x.key}>
                              <strong>
                                {agentLabel(x.executor ?? assigned(f))}
                              </strong>
                              <p>{x.plan.body}</p>
                              {x.plan.files.map((p) => (
                                <code key={p} className="t-path">
                                  {p}
                                </code>
                              ))}
                              {x.plan.checks.map((c) => (
                                <code className="t-path" key={c}>
                                  $ {c}
                                </code>
                              ))}
                            </div>
                          ))}
                        <Button
                          disabled={busy}
                          onClick={() =>
                            run(async () => {
                              const result = await act({
                                ...dependencyApproval(f, s, tasks),
                                references: current,
                              });
                              if (result.id) go(result.id);
                            })
                          }
                        >
                          {current.length
                            ? "Approve inputs, share files & queue task"
                            : "Approve inputs & queue task"}
                        </Button>
                      </details>
                    ) : (
                      "Prepare this task manually."
                    )}
                  </Note>
                ))}
            <div className="ft-actions">
              {task && (
                <Button
                  kind={stale ? "quiet" : "primary"}
                  onClick={() => go(task.id)}
                >
                  {stale
                    ? "Previous task"
                    : task.revision
                      ? "Open review"
                      : "Open task"}
                </Button>
              )}
              {(!task || stale) && !blocked.length && !reviewInputs && (
                <Button
                  disabled={busy}

                  onClick={() =>
                    prereqs.length > 1
                      ? combine("inputs")
                      : void run(() => prepare())
                  }
                >
                  {current.length
                    ? "Use selected files & plan"
                    : stale
                      ? "Rebuild task"
                      : prereqs.length > 1
                        ? "Compare inputs"
                        : "Plan task"}
                  <ArrowRight />
                </Button>
              )}
              {task?.feature?.start &&
                [true, false].map(
                  (inherited) =>
                    (inherited || task.revision) && (
                      <button
                        key={String(inherited)}
                        onClick={() =>
                          run(async () =>
                            show({
                              title: inherited
                                ? "Inherited code"
                                : "All changes since the base",
                              text: (
                                await act({
                                  type: "featureDiff",
                                  id: task.id,
                                  inherited,
                                })
                              ).diff!,
                            }),
                          )
                        }
                      >
                        {inherited ? "Inherited code" : "Cumulative diff"}
                      </button>
                    ),
                )}
            </div>
            {f.mode === "separate" && ok && (
              <>
                <h3>Delivery to {f.base.name}</h3>
                {row.branch ? (
                  <button onClick={() => go(row.branch!.id)}>
                    <GitPullRequest />
                    {delivery(row.branch)}
                  </button>
                ) : canBranch ? (
                  <button disabled={busy} onClick={() => run(() => branch())}>
                    Prepare separate branch
                  </button>
                ) : (
                  <p>
                    Waiting for prerequisite PRs to merge. Refresh their status
                    in each review.
                  </p>
                )}
              </>
            )}
          </section>
        </div>
        <footer>
          {error && (
            <Note tone="danger" clear={() => warn("")}>
              {error}
            </Note>
          )}
          {combined && (
            <small>
              {combined.changed
                ? "Checks outdated"
                : combined.checks.length
                  ? combined.checks.filter((c) => c.status === "passed")
                      .length +
                    " of " +
                    combined.checks.length +
                    " combined checks passed"
                  : "Combined changes not tested"}
              {combined.revision?.tree !== combined.combined!.original &&
              f.mode === "separate"
                ? " · Transfer combined edits to their source tasks before delivery"
                : ""}
            </small>
          )}
          <div className="i-line">
            <Layers />
            <span>
              <strong>
                {f.projects
                  ? "One draft PR per repository"
                  : f.mode === "one"
                    ? "One combined PR"
                    : "Separate task PRs"}
              </strong>
              <small>{summary(f, tasks)}</small>
            </span>
            <div className="spacer" />
            {pulls.length > 0 && (
              <button disabled={busy} onClick={() => run(refresh)}>
                Refresh PRs
              </button>
            )}
            {combined && (
              <button onClick={() => go(combined.id)}>Combined review</button>
            )}
            {f.projects && (
              <Button
                kind={all ? "primary" : "quiet"}
                onClick={() => coordinate(true)}
              >
                <FlaskConical />
                Integration & delivery
              </Button>
            )}
            {all && !f.projects ? (
              <Button onClick={() => combine("full")}>
                <FlaskConical />
                Test feature
              </Button>
            ) : (
              next !== row && (
                <button onClick={() => select(next.s.key)}>
                  Next decision
                  <ArrowRight />
                </button>
              )
            )}
          </div>
        </footer>
      </div>
      {conflict && task && (
        <Modal
          title={"Reconcile " + conflict.path}
          close={() => resolve(undefined)}
        >
          <div className="cg">
            <div className="cg-scroll cg-inspect">
              <Resolve
                manual
                key={conflict.c.key}
                conflict={conflict.c}
                selection={{ picks: [], resolutions: [] }}
                stamp={conflict.target}
                rows={[
                  {
                    ...task,
                    base: { name: f.base.name, sha: task.feature!.start! },
                    issue: {
                      ...task.issue,
                      title: f.base.name + " · " + conflict.target.slice(0, 9),
                    },
                  },
                  task,
                ]}
                act={act}
                busy={busy}
                approve={(r) => {
                  resolve(undefined);
                  void run(() =>
                    branch(conflict.target, [...conflict.resolutions, r]),
                  );
                }}
              />
            </div>
          </div>
        </Modal>
      )}
      {detail && (
        <Modal title={detail.title} close={() => show(undefined)}>
          <div className="i-scroll i-pad">
            <pre className="ft-diff">{detail.text}</pre>
            {detail.target && (
              <>
                <p>
                  Review differences from the accepted inputs. Copy only this
                  task’s contribution into a fresh worktree for testing and
                  review.
                </p>
                <button
                  disabled={busy}
                  onClick={() => {
                    show(undefined);
                    void run(() => branch(detail.target));
                  }}
                >
                  Prepare on this commit
                </button>
              </>
            )}
          </div>
        </Modal>
      )}
      {coord && (
        <Coordination
          report={report}
          setReport={setReport}
          outstanding={impacts.some(attention)}
          f={f}
          act={act}
          tasks={tasks}
          open={go}
          build={build}
          book={book}
          targets={
            impacts.length ? (
              <Button
                kind={impacts.some(attention) ? "primary" : "quiet"}
                onClick={() => inspect(true)}
              >
                {impacts.some(attention) ? "Review update" : "Targets"}
              </Button>
            ) : undefined
          }
          refresh={refresh}
          update={reload}
          close={() => coordinate(false)}
        />
      )}
      {inspectTargets && !!impacts.length && (
        <TargetReview
          f={f}
          rows={impacts}
          tasks={tasks}
          act={act}
          open={go}
          close={() => inspect(false)}
          refresh={refreshTargets}
        />
      )}
      {project && (
        <Combine
          fixed={rows
            .filter((r) => r.s.project === project)
            .map((r) => r.task!.id)}
          feature={{
            ...f,
            title:
              f.title + " · " + f.projects!.find((p) => p.id === project)!.name,
            checks: requirements(f, project),
          }}
          tasks={tasks}
          seed={undefined}
          act={act}
          close={() => build("")}
          open={go}
          capacity={capacity}
          book={book}
        />
      )}
      {group && (
        <Combine
          fixed={
            group === "inputs"
              ? prereqs.map((t) => t.id)
              : rows.map((r) => r.task!.id)
          }
          feature={group === "full" ? f : undefined}
          prepare={group === "inputs" ? prepare : undefined}
          tasks={tasks}
          seed={undefined}
          act={act}
          close={() => combine(undefined)}
          open={go}
          capacity={capacity}
          book={book}
        />
      )}
    </Screen>
  );
}
