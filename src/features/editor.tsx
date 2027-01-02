import { Button, Note } from "../design/Controls";
import { Screen } from "../workspace/Screen";
import { ProjectEditor } from "./project-editor";
import { useState } from "react";
import { Plus, Trash2, GitFork, Check } from "lucide-react";
import type { Task } from "../tasks/types";
import { message } from "../issues/components";
import { validateBreakdown, type Breakdown, type Step } from "./model";
import type { Draft } from "./view";

export function Editor({
  draft: d,
  planning,
  tasks,
  update,
  save,
  close,
}: {
  draft: Draft;
  planning?: boolean;
  tasks: Task[];
  update: (d: Draft) => void;
  save: (plan: Breakdown, batch?: boolean) => Promise<void>;
  close: () => void;
}) {
  const [error, warn] = useState(""),
    [busy, wait] = useState(false);
  const [managing, manage] = useState(false);
  const p = d.plan;
  const s = p.steps.find((x) => x.key === d.key) ?? p.steps[0];
  const set = (change: Partial<Breakdown>, key = s?.key) =>
    update({ ...d, key, plan: { ...p, ...change } });
  const change = (patch: Partial<Step>) =>
    set({ steps: p.steps.map((x) => (x === s ? { ...x, ...patch } : x)) });
  const candidates = tasks.filter(
    (t) =>
      !t.archived &&
      !t.feature &&
      !t.combined &&
      !t.fix &&
      t.base.sha === d.base.sha &&
      t.base.name === d.base.name &&
      (d.compatible ? d.compatible.includes(t.id) : t.root === d.root) &&
      !p.steps.some((x) => x.existing === t.id),
  );
  async function submit(batch: boolean) {
    wait(true);
    warn("");
    try {
      await save(
        validateBreakdown(
          { ...p, checks: p.checks.filter((c) => c.trim()) },
          d.idea,
        ),
        batch,
      );
    } catch (e) {
      warn(message(e));
    } finally {
      wait(false);
    }
  }
  function add(t?: Task) {
    const key = "task-" + crypto.randomUUID().slice(0, 8);
    set(
      {
        steps: [
          ...p.steps,
          {
            key,
            title: t?.issue.title ?? "",
            goal:
              t?.issue.body?.slice(0, 4000) ||
              (t ? "Reuse the existing task." : ""),
            criteria: t ? "Review the linked task." : "",
            needs: [],
            existing: t?.id,
            project: s?.project ?? p.projects?.[0]?.id,
          },
        ],
      },
      key,
    );
  }
  return (
    <Screen
      title={d.revision ? "Edit feature" : "Plan a feature"}
      close={busy ? undefined : close}
    >
      {managing && (
        <ProjectEditor
          draft={d}
          close={() => manage(false)}
          apply={(patch) => {
            set(patch);
            manage(false);
          }}
        />
      )}
      <div className="ft">
        <section className="ft-summary">
          <input
            maxLength={256}
            aria-label="Feature title"
            value={p.title}
            onChange={(e) => set({ title: e.target.value })}
          />
          <small>
            {planning
              ? d.name
              : d.name +
                " · " +
                d.base.name +
                " · " +
                d.base.sha.slice(0, 9) +
                " · Committed code only"}
          </small>
          <label>
            What should work when this ships?
            <textarea
              value={p.outcome}
              onChange={(e) => set({ outcome: e.target.value })}
            />
          </label>
        </section>
        <div className="ft-split">
          <aside>
            {d.root && d.base.sha ? (
              <button
                disabled={p.steps.some((x) => !!x.existing)}
                onClick={() => manage(true)}
              >
                <GitFork />
                {p.projects
                  ? p.projects.length + " repositories · Merge order"
                  : "Add project"}
              </button>
            ) : planning ? (
              <small>Choose a checkout before adding projects.</small>
            ) : null}
            <strong>{p.steps.length} tasks</strong>
            {p.steps.map((x) => (
              <button
                key={x.key}
                aria-pressed={x === s}
                onClick={() => set({}, x.key)}
              >
                <GitFork />
                <span>
                  {x.title || "Untitled task"}
                  <small>
                    {p.projects?.find((r) => r.id === x.project)?.name}{" "}
                    {x.existing
                      ? "Linked task"
                      : x.needs.length
                        ? "Needs " +
                          x.needs
                            .map(
                              (n) =>
                                p.steps.find((y) => y.key === n.key)?.title ??
                                n.key,
                            )
                            .join(", ")
                        : "Can start independently"}
                  </small>
                </span>
              </button>
            ))}
            <button disabled={p.steps.length >= 12} onClick={() => add()}>
              <Plus />
              Add task
            </button>
            {!p.projects && candidates.length > 0 && (
              <select
                aria-label="Link existing task"
                value=""
                disabled={p.steps.length >= 12}
                onChange={(e) =>
                  add(candidates.find((t) => t.id === e.target.value))
                }
              >
                <option value="" disabled>
                  Link existing task…
                </option>
                {candidates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.issue.title}
                  </option>
                ))}
              </select>
            )}
          </aside>
          <section key={s?.key}>
            {s && (
              <>
                <label>
                  {p.projects && (
                    <>
                      Repository
                      <select
                        aria-label="Task repository"
                        value={s.project}
                        onChange={(e) => change({ project: e.target.value })}
                      >
                        {p.projects.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name} · {r.base.name}
                          </option>
                        ))}
                      </select>
                    </>
                  )}
                  Task title
                  <input
                    maxLength={256}
                    value={s.title}
                    onChange={(e) => change({ title: e.target.value })}
                  />
                </label>
                <label>
                  Goal
                  <textarea
                    value={s.goal}
                    onChange={(e) => change({ goal: e.target.value })}
                  />
                </label>
                <label>
                  Acceptance criteria
                  <textarea
                    value={s.criteria}
                    onChange={(e) => change({ criteria: e.target.value })}
                  />
                </label>
                {!s.existing && (
                  <>
                    <h3>Which tasks does this build on?</h3>
                    {s.needs.map((n) => (
                      <div key={n.key} className="ft-need">
                        <div className="i-line">
                          <strong>
                            {p.steps.find((x) => x.key === n.key)?.title ??
                              "Missing task · " + n.key}
                          </strong>
                          <div className="spacer" />
                          <button
                            onClick={() =>
                              change({ needs: s.needs.filter((m) => m !== n) })
                            }
                          >
                            Remove link
                          </button>
                        </div>
                        <input
                          aria-label="Dependency reason"
                          placeholder="Why is this needed?"
                          value={n.reason}
                          onChange={(e) =>
                            change({
                              needs: s.needs.map((m) =>
                                m === n ? { ...m, reason: e.target.value } : m,
                              ),
                            })
                          }
                        />
                      </div>
                    ))}
                    <select
                      aria-label="Add prerequisite"
                      value=""
                      onChange={(e) =>
                        change({
                          needs: [
                            ...s.needs,
                            { key: e.target.value, reason: "" },
                          ],
                        })
                      }
                    >
                      <option value="" disabled>
                        Add prerequisite…
                      </option>
                      {p.steps
                        .filter(
                          (x) =>
                            x !== s && !s.needs.some((n) => n.key === x.key),
                        )
                        .map((x) => (
                          <option value={x.key} key={x.key}>
                            {x.title}
                          </option>
                        ))}
                    </select>
                  </>
                )}
                <button
                  onClick={() =>
                    set({ steps: p.steps.filter((x) => x !== s) }, "")
                  }
                >
                  <Trash2 />
                  Remove from feature
                </button>
              </>
            )}
          </section>
        </div>
        <footer>
          <details>
            <summary>
              {p.projects ? d.name + " checks" : "Feature checks"} (
              {p.checks.filter(Boolean).length})
            </summary>
            <label>
              One command per line · Review before running
              <textarea
                value={p.checks.join("\n")}
                onChange={(e) => set({ checks: e.target.value.split("\n") })}
              />
            </label>
          </details>
          <div className="i-line">
            {p.projects ? (
              <strong>One draft PR per repository</strong>
            ) : (
              <select
                aria-label="Feature delivery"
                value={p.mode}
                onChange={(e) =>
                  set({ mode: e.target.value as Breakdown["mode"] })
                }
              >
                <option value="one">One combined PR</option>
                <option value="separate">Separate task PRs</option>
              </select>
            )}
            <small>
              {d.revision
                ? "Changed tasks and their dependents will need fresh plans."
                : "Saved locally. No runs or publishing."}
            </small>
            <div className="spacer" />
            {!planning && (
              <Button
                kind="secondary"
                disabled={busy}
                onClick={() => submit(true)}
              >
                Plan remaining tasks
              </Button>
            )}
            <Button disabled={busy} onClick={() => submit(false)}>
              <Check />
              {planning ? "Keep edits" : "Save feature"}
            </Button>
          </div>
          {error && <Note tone="danger">{error}</Note>}
        </footer>
      </div>
    </Screen>
  );
}
