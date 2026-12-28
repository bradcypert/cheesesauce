import { Button, Modal, Note } from "../design/Controls";
import { Screen } from "../workspace/Screen";
import { SavedCoverage } from "../backlog/coverage";
import { useEffect, useState, useRef } from "react";
import {
  ArrowRight,
  Check,
  ExternalLink,
  GitFork,
  ListChecks,
  Link2,
  RefreshCw,
  Search,
  Sparkles,
} from "lucide-react";
import { ProjectPicker, message, shortTime } from "../issues/components";
import {
  sameScope,
  type TrackerInfo,
  type Issue,
  type Scope,
} from "../issues/types";
import { type Feature, type Breakdown, taskFor, parents } from "./model";
import type { Task } from "../tasks/types";
import {
  initialRows,
  checklist,
  description,
  edges,
  parentKey,
  missing,
  mapped,
  evidence,
  status,
  localCopy,
  type Entry,
  type Plan,
  type ShareResult,
  type ShareRequest,
  type Summary,
  type Action,
  type Choice,
  type Target,
  type Suggestion,
} from "./share-model";

const call = window.desktop.sharing;
export function useSharing(
  features: Feature[],
  home: boolean,
  view: string,
  tasks: Task[],
) {
  const [state, set] = useState<Map<string, Summary>>(new Map());
  const signature = JSON.stringify(
    features.map((f) => [f.id, f.version, evidence(f, tasks)]),
  );
  useEffect(() => {
    let live = true;
    const refresh = async () => {
      if (document.hidden) return;
      for (const f of features) {
        if (!live) return;
        const result = await call(f.id, { type: "summary" }).catch(
          () => undefined,
        );
        if (live && result?.summary)
          set((prev) => new Map(prev).set(f.id, result.summary!));
      }
    };
    const start = setTimeout(refresh, 300),
      timer = setInterval(refresh, 180000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      live = false;
      clearInterval(timer);
      clearTimeout(start);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [signature, home, view]);
  return {
    state,
    change: (id: string, s: Summary) => set((prev) => new Map(prev).set(id, s)),
  };
}
function destination(s: Scope) {
  return [
    s.provider === "github" ? "GitHub" : "Linear",
    s.project.workspace,
    s.project.name,
    s.user.name,
    s.project.visibility ?? (s.project.private ? "Private" : "Public"),
  ]
    .filter(Boolean)
    .join(" · ");
}
function target(i: Issue): Target {
  return { id: i.id, key: i.key, display: i.display, url: i.url };
}
function ComparedText({ text, other }: { text: string; other: string }) {
  // Highlight changed lines while keeping the entire approved body readable.
  const counts = new Map<string, number>();
  for (const line of other.split("\n"))
    counts.set(line, (counts.get(line) ?? 0) + 1);
  return (
    <pre>
      {text.split("\n").map((line, n) => {
        const left = counts.get(line) ?? 0;
        if (left) counts.set(line, left - 1);
        return (
          <span key={n} className={left ? "" : "sh-changed"}>
            {line || "\u00a0"}
          </span>
        );
      })}
    </pre>
  );
}
function ActionView({ a }: { a: Action }) {
  const { before, fields } = a;
  return (
    <div className="sh-action">
      <strong>
        {before ? before.display + " · " + before.title : a.label}
      </strong>
      <small>{a.reasons.join(" · ")}</small>
      {a.relation && (
        <p>
          Native relationship ·{" "}
          {a.relation.kind === "parent" ? "Child of" : "Blocked by"}{" "}
          {a.relation.target.display}
        </p>
      )}
      {fields.title && before && (
        <p>
          {before.title} → {fields.title}
        </p>
      )}
      {before && fields.body !== undefined && (
        <div className="sh-compare">
          <div>
            <b>Before</b>
            <ComparedText
              text={before.body || "Empty description"}
              other={fields.body}
            />
          </div>
          <div>
            <b>After</b>
            <ComparedText text={fields.body} other={before.body} />
          </div>
        </div>
      )}
      {!before && <pre>{fields.body}</pre>}
      {before && !Object.keys(fields).length && !a.workflow && !a.relation && (
        <pre>{before.body}</pre>
      )}
    </div>
  );
}
function Match({
  feature,
  scope,
  row,
  task,
  choose,
  close,
}: {
  feature: string;
  scope: Scope;
  row: Entry;
  task?: Task;
  choose: (i: Issue) => void;
  close: () => void;
}) {
  const [text, set] = useState(""),
    [matches, list] = useState<Issue[]>(),
    [error, warn] = useState(""),
    [busy, wait] = useState(false);
  const linked = task && sameScope(task.scope, scope) ? task.issue : undefined;
  const id = useRef(0);
  async function search(q: string) {
    const token = ++id.current;
    wait(true);
    warn("");
    try {
      const result = await call(feature, { type: "search", scope, text: q });
      if (token === id.current) list(result.matches);
    } catch (e) {
      list(undefined);
      warn(message(e));
    } finally {
      wait(false);
    }
  }

  return (
    <Modal narrow title="Find an existing issue" close={close}>
      <div className="i-pad i-scroll sh-find">
        <small>{destination(scope)}</small>
        <form
          className="i-line"
          onSubmit={(e) => {
            e.preventDefault();
            void search(text);
          }}
        >
          <input
            autoFocus
            placeholder="Issue key or title"
            aria-label="Issue key or title"
            value={text}
            onChange={(e) => set(e.target.value)}
          />
          <button disabled={busy}>
            <Search />
            Search
          </button>
        </form>
        {linked && (
          <button
            onClick={() => {
              set(linked.display);
              void search(linked.display);
            }}
          >
            Check {linked.display} · linked to this coding task
          </button>
        )}
        <button
          onClick={() => {
            set(row.title);
            void search(row.title);
          }}
        >
          Search by proposed title
        </button>
        {error && <Note tone="danger">{error}</Note>}
        {matches?.length === 0 && <p>No matches. Try the issue key.</p>}
        {matches?.map((i) => (
          <button key={i.id} onClick={() => choose(i)}>
            <strong>
              {i.display} · {i.title}
            </strong>
            <small>
              {status(i)} ·{" "}
              {linked?.id === i.id
                ? "Current task issue"
                : i.title === row.title
                  ? "Exact title match"
                  : "Search result"}
            </small>
          </button>
        ))}
      </div>
    </Modal>
  );
}

type Props = {
  followUp: (draft: { title: string; body: string }) => void;
  f: Feature;
  tasks: Task[];
  close: () => void;
  update: (summary: Summary) => void;
  adopt: (p: Breakdown) => void;
  hasDraft: boolean;
};
export function SharePanel({
  followUp,
  f,
  tasks,
  close,
  update,
  adopt,
  hasDraft,
}: Props) {
  const [result, set] = useState<ShareResult>(),
    [scope, connect] = useState<Scope>(),
    [rows, list] = useState(() => initialRows(f)),
    [format, mode] = useState<Plan["format"]>("checklist");
  const [providers, pick] = useState<TrackerInfo[]>(),
    [match, find] = useState<Entry>(),
    [busy, wait] = useState(false),
    [error, warn] = useState(""),
    [notice, say] = useState("");
  const [choices, select] = useState<Choice[]>([]),
    [edits, edit] = useState<Map<string, Choice>>(new Map());
  const data = result?.data,
    preview = result?.preview,
    started = !!(data?.links.length || data?.pending);
  const selected = rows.filter((r) => r.include),
    linked = format === "linked";
  const plan = scope ? { scope, format, rows } : undefined;
  const remaining = data && missing(f, data).length;
  const scroll = useRef<HTMLDivElement>(null);
  function change(row: Entry, patch: Partial<Entry>) {
    list((rows) =>
      rows.map((r) => (r.key === row.key ? { ...r, ...patch } : r)),
    );
    say("");
  }
  async function run(req: ShareRequest) {
    wait(true);
    warn("");
    say("");
    try {
      const value = await call(f.id, req);
      if (value.summary) update(value.summary);
      if (value.error) {
        connect(undefined);
        pick(undefined);
        find(undefined);
        list(initialRows(f));
        select([]);
        edit(new Map());
        set(value);
        return;
      }
      if (req.type === "open") return;
      if (value.copy) {
        let i = 0;
        list(rows.map((r) => (r.include ? { ...r, ...value.copy![i++] } : r)));
        say("Agent copy ready. Check every selected row.");
        return;
      }
      const p = value.data?.plan;
      if (p && (req.type !== "read" || !result || started || !scope)) {
        connect(p.scope);
        mode(p.format);
        list(
          value.data?.links.length
            ? p.rows
            : initialRows(f).map(
                (r) =>
                  p.rows.find((x) => x.key === r.key) ?? {
                    ...r,
                    include: false,
                  },
              ),
        );
      }
      set(value);
      if (req.type === "save") say("Saved locally");
      if (req.type === "coverage") {
        say("Coverage saved locally");
        select((choices) =>
          choices.filter((c) => value.suggestions.some((s) => s.id === c.id)),
        );
      }
      if (req.type === "approve" && !value.data?.failure)
        say("Approved actions complete · See activity for details");
      if (req.type === "approve" || req.type === "recover") {
        select([]);
        edit(new Map());
      }
      if (req.type !== "read") scroll.current?.scrollTo(0, 0);
    } catch (e) {
      warn(message(e));
      if (data && req.type !== "read") {
        const verified = await call(f.id, { type: "read" }).catch(
          () => undefined,
        );
        if (verified?.error) {
          connect(undefined);
          list(initialRows(f));
          select([]);
          edit(new Map());
          find(undefined);
          pick(undefined);
        }
        if (verified) set(verified);
      }
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    void run({ type: "read" });
  }, []);
  useEffect(() => {
    if (!result || busy || !data) return;
    const timer = setInterval(() => {
      if (document.hidden) return;
      if (!preview) void run({ type: "read" });
      else
        void call(f.id, { type: "summary" })
          .then((v) => {
            if (v.error) {
              connect(undefined);
              set(v);
            }
          })
          .catch(() => {});
    }, 120000);
    return () => clearInterval(timer);
  }, [result, busy, preview, scope, rows]);
  async function picker() {
    try {
      pick((await window.desktop.issues("state", undefined)).providers);
    } catch (e) {
      warn(message(e));
    }
  }
  function toggle(s: Suggestion, checked: boolean) {
    select([
      ...choices.filter((c) => c.id !== s.id),
      ...(checked ? [{ id: s.id }] : []),
    ]);
  }
  function patch(s: Suggestion, c: Partial<Choice>) {
    edit(new Map(edits).set(s.id, { id: s.id, ...edits.get(s.id), ...c }));
  }
  const chosen =
    result?.suggestions
      .filter((s) => choices.some((c) => c.id === s.id))
      .map((s) => edits.get(s.id) ?? { id: s.id }) ?? [];
  const link = (key: string) => data?.links.find((l) => l.key === key);
  const label = (key: string) => rows.find((r) => r.key === key)?.title;
  const proof = evidence(f, tasks);
  function adoptCopy(s: Suggestion) {
    const i = link(s.key)!.issue;
    const body = description(i.body, format, link(s.key)?.references);
    const parts = body.split(/\r?\n\r?\n## Acceptance criteria\r?\n/);
    const parent = s.key === parentKey;
    adopt({
      title: parent ? i.title : f.title,
      outcome: parent ? body : f.outcome,
      mode: f.mode,
      projects: f.projects,
      checks: f.checks,
      steps: f.steps.map((step) =>
        step.key === s.key
          ? {
              ...step,
              title: i.title,
              goal: parts[0],
              criteria: parts[1] ?? step.criteria,
            }
          : step,
      ),
    });
  }
  const pending = data?.pending;
  const header = f.source.backlog
    ? "Issue coverage"
    : started
      ? "Review changes"
      : "Share plan";
  const counts =
    preview &&
    [
      preview.actions.filter((a) => !a.before).length + " new",
      preview.actions.filter(
        (a) =>
          a.before &&
          !a.relation &&
          (Object.keys(a.fields).length || a.workflow),
      ).length + " edits",
      preview.actions.reduce((n, a) => n + a.done.length, 0) + " links",
    ].join(" · ");
  return (
    <Screen title={header} close={busy ? undefined : close}>
      <div className="sh">
        <div className="sh-top i-line">
          <div>
            <h2>{f.title}</h2>
            <small>
              {scope
                ? destination(scope)
                : "Local feature · Choose a tracker when you’re ready"}
            </small>
          </div>
          <div className="spacer" />
          {!preview && result && !result.error && !started && (
            <Button
              kind={scope ? "quiet" : "primary"}
              disabled={busy}
              onClick={picker}
            >
              <Link2 />
              {scope ? "Change destination" : "Choose destination"}
            </Button>
          )}
          {started && !preview && (
            <button disabled={busy} onClick={() => run({ type: "read" })}>
              <RefreshCw />
              Refresh
            </button>
          )}
        </div>
        {error && (
          <Note tone="danger" clear={() => warn("")}>
            {error}
          </Note>
        )}
        <div className="sh-scroll" ref={scroll} inert={busy}>
          {!result ? (
            <p>Opening plan…</p>
          ) : result.error ? (
            <div className="sh-action">
              <Note>{result.error}</Note>
              <p>
                {result.summary?.checked
                  ? "Last verified " +
                    new Date(result.summary.checked).toLocaleString()
                  : "Local work remains available."}
              </p>
              <button onClick={() => run({ type: "read" })}>Try again</button>
            </div>
          ) : preview ? (
            <div className="sh-review">
              <h3>Final preview · {counts}</h3>
              <p>
                Only these actions will run. Tracker rules may change related
                issue statuses or notify teammates.
              </p>
              {preview.actions.map((a, i) => (
                <ActionView key={i} a={a} />
              ))}
            </div>
          ) : started && data ? (
            <div className="sh-review">
              {data.failure && <Note>{data.failure}</Note>}
              {pending ? (
                <div className="sh-action">
                  <h3>Verify the last result</h3>
                  <ActionView a={pending} />
                  <button
                    onClick={() =>
                      pending.before
                        ? run({ type: "recover" })
                        : find(rows.find((r) => r.key === pending.key)!)
                    }
                  >
                    {pending.before ? "Check result" : "Find created issue"}
                  </button>
                  <details>
                    <summary>I checked the tracker</summary>
                    <button
                      disabled={busy}
                      onClick={() => run({ type: "recover", absent: true })}
                    >
                      Confirm change was not applied
                    </button>
                  </details>
                </div>
              ) : (
                !!remaining && (
                  <Button
                    onClick={() =>
                      run({
                        type: "preview",
                        plan: data.plan,
                        version: f.version,
                      })
                    }
                  >
                    Preview {remaining} remaining
                  </Button>
                )
              )}
              <div className="i-line">
                <h3>
                  {format === "backlog"
                    ? "Delivery by issue"
                    : linked
                      ? "Linked issues"
                      : "Checklist"}
                </h3>
                <div className="spacer" />
                <small>
                  Verified {data.checked && shortTime(data.checked)} · Automatic
                  refresh
                </small>
              </div>
              {data.planning &&
                (data.planning.guidance ||
                  data.planning.questions.length > 0) && (
                  <details>
                    <summary>Original guidance and open questions</summary>
                    {data.planning.guidance && (
                      <pre>{data.planning.guidance}</pre>
                    )}
                    {data.planning.questions.map((q, i) => (
                      <p key={i}>{q}</p>
                    ))}
                  </details>
                )}
              <div className="sh-grid sh-labels">
                <span>
                  {format === "backlog" ? "Source issues" : "Feature & tasks"}
                </span>
                <span>Local progress</span>
                <span>Tracker</span>
              </div>
              {rows
                .filter((r) => r.include)
                .map((r) => {
                  const l = link(r.key),
                    e = proof.find((x) => x.key === r.key),
                    root = link(parentKey);
                  if (l?.coverage) {
                    const mapped = proof.filter((x) =>
                      l.coverage!.steps.includes(x.key),
                    );
                    return (
                      <div key={r.key}>
                        <div className="sh-grid">
                          <strong>{l.issue.title}</strong>
                          <span>
                            {mapped.length
                              ? mapped.filter((e) => e.merged).length +
                                " of " +
                                mapped.length +
                                " merged"
                              : "No tasks linked"}
                          </span>
                          <div>
                            <button
                              onClick={() => run({ type: "open", key: r.key })}
                            >
                              {l.issue.display} · {status(l.issue)}
                              <ExternalLink />
                            </button>
                            <small>
                              {[...l.issue.assignees, ...l.issue.labels].join(
                                " · ",
                              )}
                            </small>
                          </div>
                        </div>
                        <SavedCoverage
                          followUp={followUp}
                          key={JSON.stringify([
                            l.issue.version,
                            l.coverage,
                            l.shared,
                            l.commentsChanged,
                          ])}
                          link={l}
                          f={f}
                          run={run}
                          required={result.suggestions.some(
                            (s) => s.kind === "coverage" && s.key === r.key,
                          )}
                        />
                      </div>
                    );
                  }
                  const box =
                    root && !linked && !l
                      ? mapped(root.issue.body, r)
                      : undefined;
                  return (
                    <div className="sh-grid" key={r.key}>
                      <strong>{e ? localCopy(f, r.key).title : r.title}</strong>
                      <span>
                        {e?.status ??
                          (r.key === parentKey
                            ? proof.filter((x) => x.merged).length +
                              " of " +
                              proof.length +
                              " merged"
                            : "Removed locally")}
                      </span>
                      {l ? (
                        <div>
                          <button
                            onClick={() => run({ type: "open", key: r.key })}
                          >
                            {l.issue.display} · {status(l.issue)}
                            <ExternalLink />
                          </button>
                          <small>
                            {[...l.issue.assignees, ...l.issue.labels].join(
                              " · ",
                            )}
                          </small>
                        </div>
                      ) : linked ? (
                        <span>Pending</span>
                      ) : (
                        <span>
                          {box
                            ? box.checked
                              ? "Checked"
                              : "Unchecked"
                            : "Match needed"}
                        </span>
                      )}
                    </div>
                  );
                })}
              <h3>
                {result.suggestions.length
                  ? "Review changes · " + result.suggestions.length
                  : "No updates pending"}
              </h3>
              {result.suggestions.map((s) => {
                const checked = choices.some((c) => c.id === s.id),
                  value = edits.get(s.id),
                  l = link(s.target)!;
                if (s.kind === "coverage")
                  return (
                    <p key={s.id}>
                      {l.issue.display} · {s.reason}
                    </p>
                  );
                const affected = f.steps.filter(
                  (x) =>
                    s.key === parentKey ||
                    x.key === s.key ||
                    parents(f, x).some((p) => p.key === s.key),
                );
                return (
                  <div key={s.id} className="sh-option">
                    <div className="i-line">
                      <label>
                        {s.kind !== "notice" && (
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={!!pending}
                            onChange={(e) => toggle(s, e.target.checked)}
                          />
                        )}
                        <strong>{s.title}</strong>
                      </label>
                      <div className="spacer" />
                      <button
                        onClick={() => run({ type: "dismiss", id: s.id })}
                      >
                        Keep difference
                      </button>
                    </div>
                    <small>
                      {l.issue.display} · {s.reason}
                    </small>
                    {s.kind === "copy" && (
                      <details>
                        <summary>Compare descriptions</summary>
                        <b>Last shared · {l.shared.title}</b>
                        <pre>{l.shared.body}</pre>
                        <b>Tracker · {l.issue.title}</b>
                        <pre>{l.issue.body}</pre>
                        <b>Local · {localCopy(f, s.key).title}</b>
                        <pre>{localCopy(f, s.key).body}</pre>
                        <p>
                          Review affected plans ·{" "}
                          {affected.map((x) => x.title).join(", ")}
                        </p>
                        <button
                          disabled={hasDraft}
                          onClick={() => adoptCopy(s)}
                        >
                          {hasDraft
                            ? "Finish your feature draft first"
                            : "Use tracker copy in feature draft"}
                        </button>
                      </details>
                    )}
                    {s.kind === "repair" && checked && (
                      <select
                        aria-label="Match row"
                        value={value?.body ?? ""}
                        onChange={(e) => patch(s, { body: e.target.value })}
                      >
                        <option value="">Select the row to restore</option>
                        <option value="restore">
                          Add a missing row at the end
                        </option>
                        {l.issue.body
                          .split(/\r?\n/)
                          .filter((line) => /^\s*[-*] \[[ xX]\] /.test(line))
                          .map((line, i) => (
                            <option key={i}>{line}</option>
                          ))}
                      </select>
                    )}
                    {s.native && checked && (
                      <label>
                        <input
                          type="checkbox"
                          checked={!!value?.native}
                          onChange={(e) =>
                            patch(s, { native: e.target.checked })
                          }
                        />
                        Use a native relationship instead of a text reference
                      </label>
                    )}
                    {checked && s.issueTitle !== undefined && (
                      <input
                        aria-label="Issue title"
                        value={value?.issueTitle ?? s.issueTitle}
                        onChange={(e) =>
                          patch(s, { issueTitle: e.target.value })
                        }
                      />
                    )}
                    {checked && s.body !== undefined && !value?.native && (
                      <textarea
                        aria-label="Outgoing text"
                        rows={4}
                        value={value?.body ?? s.body}
                        onChange={(e) => patch(s, { body: e.target.value })}
                      />
                    )}
                  </div>
                );
              })}
              {data.results.length > 0 && (
                <details>
                  <summary>Activity · {data.results.length} completed</summary>
                  {data.results.map((x, i) => (
                    <p key={i}>{x}</p>
                  ))}
                </details>
              )}
            </div>
          ) : (
            <div className="sh-layout">
              <div className="sh-map">
                <div className="i-line sh-mode">
                  {(["checklist", "linked"] as const).map((m) => (
                    <button
                      key={m}
                      aria-pressed={format === m}
                      onClick={() => mode(m)}
                    >
                      {m === "checklist" ? <ListChecks /> : <GitFork />}
                      {m === "checklist" ? "Checklist" : "Linked issues"}
                    </button>
                  ))}
                </div>
                <small>
                  {selected.length - 1} of {rows.length - 1} tasks included ·{" "}
                  {linked ? "One issue per task" : "One issue"}
                </small>
                {rows.map((r, index) => (
                  <div
                    className={"sh-row" + (!r.include ? " sh-off" : "")}
                    key={r.key}
                  >
                    <div className="i-line">
                      {index > 0 && (
                        <input
                          type="checkbox"
                          aria-label={"Include " + r.title}
                          checked={r.include}
                          onChange={(e) =>
                            change(r, { include: e.target.checked })
                          }
                        />
                      )}
                      <strong>{index === 0 ? "Feature issue" : r.title}</strong>
                    </div>
                    {r.include && (
                      <details>
                        <summary>
                          {r.target
                            ? r.target.display
                            : linked || !index
                              ? "New issue"
                              : "Checklist row"}{" "}
                          · Edit
                        </summary>
                        {(!r.target || (!linked && index > 0)) && (
                          <>
                            <input
                              aria-label="Public title"
                              value={r.title}
                              onChange={(e) =>
                                change(r, { title: e.target.value })
                              }
                            />
                            {(linked || index === 0) && (
                              <textarea
                                rows={4}
                                aria-label="Public description"
                                value={r.body}
                                onChange={(e) =>
                                  change(r, { body: e.target.value })
                                }
                              />
                            )}
                          </>
                        )}
                        {scope && (
                          <button
                            onClick={() =>
                              r.target
                                ? change(r, { target: undefined })
                                : find(r)
                            }
                          >
                            <Search />
                            {r.target
                              ? "Remove " + r.target.display
                              : !linked && index
                                ? "Reference an issue"
                                : "Reuse an issue"}
                          </button>
                        )}
                      </details>
                    )}
                  </div>
                ))}
              </div>
              <div className="sh-paper">
                {data?.failure && <Note>{data.failure}</Note>}
                <div className="i-line">
                  <b>OUTGOING PREVIEW</b>
                  <div className="spacer" />
                  <Button
                    kind="agent"
                    disabled={busy}
                    onClick={() =>
                      run({ type: "draft", keys: selected.map((r) => r.key) })
                    }
                  >
                    <Sparkles />
                    Draft public copy
                  </Button>
                </div>
                {!linked ? (
                  <>
                    <h2>{rows[0].target?.display ?? rows[0].title}</h2>
                    {rows[0].target && (
                      <p>The final preview includes the current description.</p>
                    )}
                    {!rows[0].target && (
                      <p className="sh-body">{rows[0].body}</p>
                    )}
                    <h3>Tasks</h3>
                    {selected.slice(1).map((r) => (
                      <div className="sh-check" key={r.key}>
                        <span />
                        {r.title}
                        {r.target && <em>{r.target.display}</em>}
                      </div>
                    ))}
                    <details>
                      <summary>Show Markdown and row references</summary>
                      <pre>
                        {checklist(
                          { rows },
                          rows[0].target ? { body: "" } : undefined,
                        )}
                      </pre>
                    </details>
                  </>
                ) : (
                  <>
                    {selected.map((r) => (
                      <div className="sh-action" key={r.key}>
                        <strong>
                          {r.target ? "Reuse " + r.target.display : r.title}
                        </strong>
                        {!r.target && <pre>{r.body}</pre>}
                      </div>
                    ))}
                    <h3>Relationships · review after issue creation</h3>
                    {edges(f, { rows }).map((e) => (
                      <p key={e.key + ":" + e.other}>
                        {label(e.key)}{" "}
                        <em>
                          {e.kind === "parent" ? "part of" : "blocked by"}
                        </em>{" "}
                        {label(e.other)}
                      </p>
                    ))}
                  </>
                )}
                <small>
                  Check the public text for private details. Draft public copy
                  sends the original outcome, selected goals and criteria to
                  your agent.
                </small>
              </div>
            </div>
          )}
        </div>
        <div className="sh-foot i-line">
          <small role="status">
            {busy
              ? "Working…"
              : notice ||
                (preview
                  ? "Approval applies only to this preview."
                  : started
                    ? "Unchecked proposals stay here for later."
                    : "Nothing is published until you approve.")}
          </small>
          <div className="spacer" />
          {preview ? (
            <>
              <button
                disabled={busy}
                onClick={() => set({ ...result!, preview: undefined })}
              >
                Back
              </button>
              <Button
                disabled={busy}
                onClick={() => run({ type: "approve", token: preview.token })}
              >
                <Check />
                Approve {preview.actions.length}{" "}
                {preview.actions.length === 1 ? "action" : "actions"}
              </Button>
            </>
          ) : started ? (
            <>
              <button disabled={busy} onClick={close}>
                Done
              </button>
              <Button
                disabled={busy || !chosen.length || !!pending}

                onClick={() =>
                  run({ type: "batch", choices: chosen, version: f.version })
                }
              >
                Preview selected ({chosen.length})<ArrowRight />
              </Button>
            </>
          ) : (
            !result?.error && (
              <>
                <button
                  disabled={!plan || busy || selected.length < 2}
                  onClick={() =>
                    run({ type: "save", plan: plan!, version: f.version })
                  }
                >
                  Save for later
                </button>
                <Button
                  disabled={!plan || busy || selected.length < 2}

                  onClick={() =>
                    run({ type: "preview", plan: plan!, version: f.version })
                  }
                >
                  Review actions
                  <ArrowRight />
                </Button>
              </>
            )
          )}
        </div>
      </div>
      {providers && (
        <ProjectPicker
          providers={providers}
          scope={scope}
          configured={(s) => pick(s.providers)}
          close={() => pick(undefined)}
          connect={async (provider, project) => {
            const next = await window.desktop.issues("destination", {
              provider,
              project,
            });
            if (!sameScope(next, scope))
              list(rows.map((r) => ({ ...r, target: undefined })));
            connect(next);
            pick(undefined);
          }}
        />
      )}
      {match && scope && (
        <Match
          feature={f.id}
          scope={scope}
          row={match}
          task={
            f.steps.find((s) => s.key === match.key) &&
            taskFor(
              f,
              f.steps.find((s) => s.key === match.key)!,
              tasks,
            )
          }
          close={() => find(undefined)}
          choose={(i) => {
            if (pending) void run({ type: "recover", target: target(i) });
            else change(match, { target: target(i) });
            find(undefined);
          }}
        />
      )}
    </Screen>
  );
}
