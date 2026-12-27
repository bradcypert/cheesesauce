import { assigned, agentLabel } from "../tasks/types";
import { ProjectSummary } from "../projects/view";
import { useState, useEffect, useRef, useLayoutEffect, useMemo } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Files,
  GitBranch,
  GitMerge,
  LoaderCircle,
  Sparkles,
  Terminal,
} from "lucide-react";
import { Modal, Note, message } from "../issues/components";
import type { Memory } from "../workspace/memory";
import type { Task, TaskBridge } from "../tasks/types";
import {
  input,
  unavailable,
  type Conflict,
  type Preview,
  type Resolution,
  type Selection,
  type Suggestion,
} from "./types";

const title = (t: Task) => t.fix?.title ?? t.issue.title;
const round = (t: Task) => (t.review?.history.length ?? 0) + 1;
const name = (t: Task) => title(t) + " · R" + round(t);
const body = (s: string | null) =>
  s === null ? "File deleted" : s || "Empty file";
type Act = TaskBridge["act"];

// Keep the entire file scrollable, but open both panes at the first difference.
function FileSide({
  text,
  other,
}: {
  text: string | null;
  other: string | null;
}) {
  const code = useRef<HTMLPreElement>(null);
  const parts = useMemo(() => {
    const lines = body(text).split("\n"),
      peer = body(other).split("\n");
    let start = 0,
      end = 0;
    const n = Math.min(lines.length, peer.length);
    while (start < n && lines[start] === peer[start]) start++;
    while (end < n - start && lines.at(-end - 1) === peer.at(-end - 1)) end++;
    return {
      before: lines.slice(0, start).join("\n"),
      focus: lines.slice(start, lines.length - end).join("\n"),
      after: lines.slice(lines.length - end).join("\n"),
    };
  }, [text, other]);
  useLayoutEffect(() => {
    const el = code.current;
    if (el) el.scrollTop = (el.querySelector("mark")?.offsetTop ?? 0) - 48;
  }, [parts]);
  return (
    <pre ref={code}>
      {parts.before && parts.before + "\n"}
      <mark>{parts.focus}</mark>
      {parts.after && "\n" + parts.after}
    </pre>
  );
}

export function Resolve({
  target,
  manual = false,
  conflict: c,
  selection,
  stamp,
  rows,
  approve,
  busy,
  act,
}: {
  target?: string;
  manual?: boolean;
  conflict: Conflict;
  selection: Selection;
  stamp: string;
  rows: Task[];
  approve: (r: Resolution) => void;
  busy: boolean;
  act: Act;
}) {
  const [value, edit] = useState<string | null | undefined>();
  const [error, warn] = useState(""),
    [instruction, guide] = useState(""),
    [asking, ask] = useState(false),
    [suggestion, suggest] = useState<Suggestion>();
  const pending = useRef(false);
  const [earlier, showEarlier] = useState<string | null>();
  function cancel() {
    if (pending.current) {
      pending.current = false;
      void window.desktop.tasks
        .act({ type: "cancelResolution", stamp })
        .catch(() => {});
    }
  }
  const draft = {
    type: "resolutionDraft" as const,
    id: rows[0].id,
    key: c.key,
  };
  useEffect(() => {
    let live = true;
    if (target && c.draftIndex) {
      void window.desktop.tasks
        .act({ ...draft, key: c.draftIndex })
        .then(async (result) => {
          const key = result.draft;
          if (!live || !key || key === c.key || !/^[a-f0-9]{64}$/.test(key))
            return;
          const previous = await window.desktop.tasks.act({ ...draft, key });
          if (live) showEarlier(previous.draft);
        })
        .catch(() => {});
    }
    window.desktop.tasks
      .act(draft)
      .then((r) => {
        if (!live) return;
        if (r.error) warn(r.error);
        edit(r.draft === undefined ? (c.preferred?.[0] ?? c.left) : r.draft);
      })
      .catch((e) => {
        if (live) {
          warn(message(e));
          edit(c.left);
        }
      });
    return () => {
      live = false;
      cancel();
    };
  }, [c.key]);
  function change(next: string | null) {
    edit(next);
    if (target && c.draftIndex)
      void window.desktop.tasks
        .act({ ...draft, key: c.draftIndex, value: c.key })
        .catch((e) => warn(message(e)));
    void window.desktop.tasks
      .act({ ...draft, value: next })
      .then((r) => {
        if (r.error) warn(r.error);
      })
      .catch((e) => warn(message(e)));
  }
  async function request() {
    pending.current = true;
    ask(true);
    warn("");
    suggest(undefined);
    try {
      const r = await act(
        target
          ? {
              type: "resolveTarget",
              feature: target,
              id: rows[0].id,
              resolutions: selection.resolutions,
              stamp,
              key: c.key,
              instruction,
            }
          : {
              type: "resolveGroup",
              ...selection,
              key: c.key,
              stamp,
              instruction,
            },
      );
      if (pending.current) suggest(r.suggestion);
    } catch (e) {
      if (pending.current) warn(message(e));
    } finally {
      pending.current = false;
      ask(false);
    }
  }
  const sides = [
    {
      label: target
        ? "Incoming target"
        : c.prior.map((i) => title(rows[i])).join(" + "),
      text: c.left,
      which: target ? "target" : "current",
    },
    {
      label: target ? "My reviewed changes" : title(rows[c.incoming]),
      text: c.right,
      which: target ? "reviewed" : "incoming",
    },
  ];
  return (
    <>
      <details className="cg-base">
        <summary>Shared base · {rows[0].base.sha.slice(0, 9)}</summary>
        <pre>{c.base === null ? "File did not exist" : body(c.base)}</pre>
      </details>
      <div className="cg-sides">
        {sides.map((s, i) => (
          <article key={s.which}>
            <strong>{s.label}</strong>
            <FileSide text={s.text} other={sides[1 - i].text} />
            <button
              disabled={busy || value === undefined}
              onClick={() => change(c.preferred?.[i] ?? s.text)}
            >
              Use {s.which} {c.preferred ? "edits" : "file"}
            </button>
          </article>
        ))}
      </div>
      {c.preferred && (
        <small>
          Both choices preserve clean edits from the other side. The draft
          starts with the left side for conflicts.
        </small>
      )}
      {!manual && (
        <div className="cg-assist">
          <div className="i-line">
            <input
              aria-label="Resolution guidance"
              placeholder="What should the resolution preserve?"
              maxLength={4000}
              value={instruction}
              onChange={(e) => guide(e.target.value)}
            />
            {asking ? (
              <button onClick={cancel}>
                <LoaderCircle className="spin" />
                Stop suggestion
              </button>
            ) : (
              <button disabled={busy} onClick={request}>
                <Sparkles />
                Ask agent
              </button>
            )}
          </div>
          <small>
            Sends this path, the base, both file versions and your guidance to{" "}
            {agentLabel(assigned(rows[0]))}. Your draft stays local.
          </small>
          {suggestion && (
            <article>
              <strong>Proposed resolution</strong>
              <p>{suggestion.explanation}</p>
              <pre>{body(suggestion.result)}</pre>
              <div className="i-line">
                <button
                  disabled={busy || value === undefined}
                  onClick={() => {
                    change(suggestion.result);
                    suggest(undefined);
                  }}
                >
                  Use suggestion
                </button>
                <button onClick={() => suggest(undefined)}>Dismiss</button>
              </div>
            </article>
          )}
        </div>
      )}
      {error && <Note clear={() => warn("")}>{error}</Note>}
      {earlier !== undefined && (
        <details className="cg-base">
          <summary>Earlier draft · Target changed</summary>
          <pre>{body(earlier)}</pre>
          <button
            disabled={busy || value === undefined}
            onClick={() => change(earlier)}
          >
            Copy into current draft
          </button>
        </details>
      )}
      <div className="cg-resolution">
        <strong>Resolution</strong>
        <small>{error ? "Check draft before closing" : "Local draft"}</small>
      </div>
      {value === null ? (
        <p>Delete this file</p>
      ) : (
        <textarea
          aria-label="Resolution"
          spellCheck={false}
          disabled={busy || value === undefined}
          value={value ?? ""}
          onChange={(e) => change(e.target.value)}
        />
      )}
      <button
        className="cg-approve"
        disabled={busy || value === undefined}
        onClick={() => approve({ key: c.key, result: value! })}
      >
        <Check />
        Approve resolution
      </button>
    </>
  );
}

type Props = {
  feature?: import("../features/model").Feature;
  fixed?: string[];
  prepare?: (selection: Selection) => Promise<void>;
  tasks: Task[];
  seed: Task | undefined;
  act: Act;
  close: () => void;
  open: (id: string) => void;
  book: Memory;
  capacity: boolean;
};
export function Combine({
  feature,
  fixed,
  prepare,
  tasks,
  seed,
  act,
  close,
  open,
  book,
  capacity,
}: Props) {
  const [projectSource, selectSetup] = useState("");
  const [ids, choose] = useState<string[]>(
    () =>
      fixed ??
      seed?.combined?.sources.map((s) => s.id) ??
      (seed ? [seed.id] : book.get("combine:selection", [])),
  );
  const [selection, set] = useState<Selection>({ picks: [], resolutions: [] }),
    [preview, show] = useState<Preview>(),
    [file, select] = useState("");
  const [error, warn] = useState(""),
    [busy, wait] = useState(false),
    [testing, test] = useState(false);
  const [label, rename] = useState(""),
    [checks, commands] = useState(""),
    [offline, setup] = useState(false);
  const rows = ids
    .map((id) => tasks.find((t) => t.id === id))
    .filter((t): t is Task => !!t);
  const first = rows[0],
    candidates = fixed ? rows : tasks.filter((t) => !t.combined && t.revision);
  const eligible =
    rows.length >= (feature?.projects ? 1 : 2) &&
    rows.length === ids.length &&
    rows.every((t) => !unavailable(t, first));
  const mixed = rows.some(
    (t) => JSON.stringify(t.project) !== JSON.stringify(first.project),
  );
  const conflicts = preview?.files.filter((f) => f.conflict) ?? [];
  const noChanges = preview && !preview.changes && !conflicts.length;
  const current =
    preview?.files.find((f) => f.path === file) ?? preview?.files[0];
  const outdated =
    !!preview &&
    (!eligible ||
      rows.some((t, i) => t.revision!.tree !== selection.picks[i]?.tree));
  const suggested = [
    ...new Set([
      ...(feature?.checks ?? []),
      ...rows.flatMap((t) => t.plan.checks),
    ]),
  ];
  const suite = checks
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  function toggle(id: string) {
    const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
    choose(next);
    book.put("combine:selection", next);
    warn("");
  }
  async function inspect(resolutions: Resolution[] = []) {
    wait(true);
    warn("");
    try {
      const request = {
        feature: feature?.id,
        projectSource: mixed ? projectSource : undefined,
        picks: rows.map(input),
        resolutions,
      };
      const next = (await act({ type: "previewGroup", ...request })).group!;
      show(next);
      set(request);
      select(next.files.find((f) => f.conflict)?.path ?? next.files[0]?.path);
      if (!fixed) book.put("combine:selection", ids);
      if (!preview) {
        rename(
          (
            feature?.title ??
            (seed?.combined ? title(seed) : rows.map(title).join(" + "))
          ).slice(0, 256),
        );
        commands((seed?.combined ? seed.plan.checks : suggested).join("\n"));
        setup(false);
      }
    } catch (e) {
      warn(message(e));
    } finally {
      wait(false);
    }
  }
  async function create() {
    wait(true);
    warn("");
    try {
      const { id } = await act({
        type: "createGroup",
        ...selection,
        stamp: preview!.stamp,
        title: label,
        checks: suite,
        offline: offline && !!suite.length,
      });
      if (!fixed) book.removeItem("combine:selection");
      close();
      open(id!);
    } catch (e) {
      warn(message(e));
    } finally {
      wait(false);
    }
  }
  function back() {
    warn("");
    if (testing) test(false);
    else show(undefined);
  }
  return (
    <Modal
      title={
        prepare
          ? "Review prerequisites"
          : feature
            ? "Test feature"
            : "Test together"
      }
      close={busy ? undefined : close}
    >
      <div className="cg">
        <div className="cg-progress">
          {[
            fixed ? "Contributions" : "Select tasks",
            "Compare changes",
            prepare ? "Open planner" : "Run checks",
          ].map((s, i) => (
            <span
              key={s}
              className={i === (testing ? 2 : preview ? 1 : 0) ? "active" : ""}
            >
              {i + 1}  {s}
            </span>
          ))}
        </div>
        {!preview ? (
          <div className="cg-scroll cg-pick">
            <h2>
              {feature?.title ??
                (prepare
                  ? "Review the inherited code"
                  : "Which changes belong together?")}
            </h2>
            <p>
              {fixed
                ? "Each contribution is included once."
                : "Choose revisions from one checkout and base commit."}{" "}
              The original tasks stay separate.
            </p>
            {mixed && (
              <label>
                These tasks use different project settings. Choose the setup to
                review.
                <select
                  aria-label="Combined project settings"
                  value={projectSource}
                  onChange={(e) => selectSetup(e.target.value)}
                >
                  <option value="">Choose a task</option>
                  {rows.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.issue.title} ·{" "}
                      {t.project
                        ? t.project.name + " v" + t.project.version
                        : "No project"}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {seed?.combined && (
              <p>
                Rebuilding from current revisions creates a separate result. The
                previous review stays available.
              </p>
            )}
            {rows.length !== ids.length && (
              <button onClick={() => choose(rows.map((t) => t.id))}>
                Remove unavailable inputs
              </button>
            )}
            {!candidates.length && (
              <p>
                Finish two tasks or import local changes to start comparing.
              </p>
            )}
            {candidates.map((t) => {
              const checked = ids.includes(t.id),
                reason = unavailable(t, first),
                prior = seed?.combined?.sources.find((s) => s.id === t.id);
              const passed = t.checks.filter(
                (c) => c.status === "passed",
              ).length;
              return (
                <label
                  className={"cg-choice" + (checked ? " picked" : "")}
                  key={t.id}
                >
                  <input
                    type="checkbox"
                    aria-label={title(t)}
                    disabled={
                      !!fixed ||
                      busy ||
                      (!checked && (!!reason || ids.length >= 12))
                    }
                    checked={checked}
                    onChange={() => toggle(t.id)}
                  />
                  <span>
                    <strong>{name(t)}</strong>
                    <small>
                      {t.scope.project.name} · {t.base.name} ·{" "}
                      {t.base.sha.slice(0, 9)} · {t.revision?.stats.trim()}
                    </small>
                    {prior && prior.tree !== t.revision?.tree && (
                      <em>
                        Updated since R{prior.round} · {prior.tree.slice(0, 8)}{" "}
                        → {t.revision?.tree.slice(0, 8)}
                      </em>
                    )}
                  </span>
                  <small>
                    {reason ||
                      (t.changed
                        ? "Checks outdated"
                        : t.checks.length
                          ? passed + "/" + t.checks.length + " passed"
                          : "Not tested")}
                  </small>
                </label>
              );
            })}
          </div>
        ) : (
          <div className="cg-split">
            <div className="cg-scroll cg-list">
              <h3>
                <GitBranch />
                {first?.base.name} · {first?.base.sha.slice(0, 9)}
              </h3>
              {rows.map((t, i) => (
                <div key={t.id} className="cg-source">
                  <b>{i + 1}</b>
                  {name(t)}
                </div>
              ))}
              <h3>
                <Files />
                {preview.files.length} files ·{" "}
                {conflicts.length
                  ? conflicts.length + " unresolved"
                  : "No conflicts"}
              </h3>
              {preview.files.map((f) => (
                <button
                  key={f.path}
                  disabled={busy}
                  className={f.path === file && !testing ? "chosen" : ""}
                  onClick={() => {
                    select(f.path);
                    test(false);
                  }}
                >
                  <span>
                    {f.path}
                    <small
                      className={
                        f.conflict
                          ? "cg-alert"
                          : f.kind === "Resolved"
                            ? "cg-ok"
                            : ""
                      }
                    >
                      {f.kind} · {f.contributors.map((i) => i + 1).join(" + ")}
                    </small>
                  </span>
                  <ChevronRight />
                </button>
              ))}
            </div>
            <div
              className="cg-scroll cg-inspect"
              key={testing ? "suite" : file}
            >
              {outdated ? (
                <Note>
                  A selected task changed. Go back and compare the current
                  revisions.
                </Note>
              ) : testing ? (
                <>
                  <h2>Verify the combined changes</h2>
                  <p>
                    Run approved commands in a new isolated worktree. Individual
                    results don’t verify this combination.
                  </p>
                  <label>
                    Combined task title
                    <input
                      value={label}
                      maxLength={256}
                      onChange={(e) => rename(e.target.value)}
                    />
                  </label>
                  {suggested.length > 0 && (
                    <details open>
                      <summary>Checks from selected tasks</summary>
                      {suggested.map((cmd) => (
                        <div className="cg-cmd" key={cmd}>
                          <code>{cmd}</code>
                          <small>
                            {rows
                              .filter((t) => t.plan.checks.includes(cmd))
                              .map(title)
                              .join(", ")}
                          </small>
                        </div>
                      ))}
                    </details>
                  )}
                  <label>
                    Commands to run
                    <textarea
                      aria-label="Combined checks"
                      spellCheck={false}
                      value={checks}
                      placeholder="One command per line, up to 12"
                      onChange={(e) => commands(e.target.value)}
                    />
                  </label>
                  {preview.project && (
                    <ProjectSummary project={preview.project} checks={suite} />
                  )}
                  {preview.recipe && !!suite.length && (
                    <label className="cg-cache">
                      <input
                        type="checkbox"
                        checked={offline}
                        onChange={(e) => setup(e.target.checked)}
                      />
                      Restore locked dependencies offline ·{" "}
                      {preview.recipe.command}
                    </label>
                  )}
                  {preview.setupIssue && <small>{preview.setupIssue}</small>}
                  <p>
                    {!suite.length
                      ? "No commands selected. The review will be marked Not tested."
                      : capacity
                        ? "Checks use one coding slot and stop for review."
                        : "Checks will wait for a coding slot."}{" "}
                    No commit or push.
                  </p>
                </>
              ) : (
                current && (
                  <>
                    <div className="cg-filename">
                      <h2>{current.path}</h2>
                      <span className={current.conflict ? "cg-alert" : "cg-ok"}>
                        {current.kind}
                      </span>
                    </div>
                    {current.conflict ? (
                      <Resolve
                        key={current.conflict.key}
                        conflict={current.conflict}
                        selection={selection}
                        stamp={preview.stamp}
                        rows={rows}
                        busy={busy}
                        act={act}
                        approve={(r) => inspect([...selection.resolutions, r])}
                      />
                    ) : (
                      <>
                        <p>
                          {current.contributors
                            .map((i) => name(rows[i]))
                            .join(" + ")}
                        </p>
                        <strong>Combined file</strong>
                        <pre>{body(current.result!)}</pre>
                        {current.kind === "Resolved" && (
                          <button disabled={busy} onClick={() => inspect([])}>
                            Review all resolutions again
                          </button>
                        )}
                      </>
                    )}
                  </>
                )
              )}
            </div>
          </div>
        )}
        {error && <Note clear={() => warn("")}>{error}</Note>}
        <footer>
          {preview && (
            <button disabled={busy} onClick={back}>
              <ArrowLeft />
              Back
            </button>
          )}
          <small>
            {!preview
              ? ids.length + " selected"
              : testing
                ? suite.length + (suite.length === 1 ? " check" : " checks")
                : conflicts.length
                  ? "Resolve conflicts to continue"
                  : noChanges
                    ? "No changes from the base"
                    : "Compatible · Not tested"}
          </small>
          <div className="spacer" />
          {busy && <LoaderCircle className="spin" />}
          {!preview ? (
            <button
              className="i-primary"
              disabled={
                !eligible ||
                busy ||
                (mixed && !rows.some((t) => t.id === projectSource))
              }
              onClick={() => inspect()}
            >
              <GitMerge />
              Preview changes
            </button>
          ) : testing ? (
            <button
              className="i-primary"
              disabled={busy || outdated || !label.trim() || suite.length > 12}
              onClick={create}
            >
              <Terminal />
              {suite.length
                ? capacity
                  ? "Create & run checks"
                  : "Create & queue checks"
                : "Create for review"}
            </button>
          ) : (
            <button
              className="i-primary"
              disabled={busy || !!conflicts.length || outdated || noChanges}
              onClick={async () => {
                if (!prepare) return test(true);
                wait(true);
                try {
                  await prepare(selection);
                } catch (e) {
                  warn(message(e));
                } finally {
                  wait(false);
                }
              }}
            >
              {prepare ? "Use these inputs" : "Review checks"}
              <ArrowRight />
            </button>
          )}
        </footer>
      </div>
    </Modal>
  );
}

export function Sources({
  task: t,
  open,
  paths,
  jump,
}: {
  task: Task;
  open: (id: string) => void;
  paths: string[];
  jump: (n: number) => void;
}) {
  const [filter, choose] = useState("All files");
  const g = t.combined!;
  const count = g.files.filter((f) => f.kind === "Resolved").length;
  return (
    <details className="cg-provenance">
      <summary>
        {g.sources.length} source tasks · {count} resolved{" "}
        {count === 1 ? "file" : "files"}
      </summary>
      <div className="i-line">
        {g.sources.map((s, i) => (
          <button key={s.id} onClick={() => open(s.id)}>
            {i + 1}. {s.title} · R{s.round}
            <ChevronRight />
          </button>
        ))}
      </div>
      <select
        aria-label="Filter combined files"
        value={filter}
        onChange={(e) => choose(e.target.value)}
      >
        {["All files", "Shared files", "Resolutions"].map((f) => (
          <option key={f}>{f}</option>
        ))}
      </select>
      {g.files
        .filter(
          (f) =>
            filter === "All files" ||
            (filter === "Shared files"
              ? f.contributors.length > 1
              : f.kind === "Resolved"),
        )
        .map((f) => {
          const n = paths.indexOf(f.path);
          return (
            <button key={f.path} disabled={n < 0} onClick={() => jump(n)}>
              <code>{f.path}</code> · {f.kind} ·{" "}
              {f.contributors.map((i) => i + 1).join(" + ")}
              {n < 0 ? " · No diff" : ""}
            </button>
          );
        })}
    </details>
  );
}
