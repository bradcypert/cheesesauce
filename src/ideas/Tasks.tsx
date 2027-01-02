import { ScopeFields, cleanScope } from "../features/ScopeFields";
import { useState } from "react";
import { Plus, GitBranch, CircleCheck, Trash2 } from "lucide-react";
import { Button, Note } from "../design/Controls";
import {
  lines,
  uncovered,
  type Item,
  type Paper,
  type Preview,
  type Scope,
} from "./model";
import { order } from "../features/model";
import type { Project } from "../projects/model";

export function Steps({
  paper: p,
  edit,
  locked,
  scope,
}: {
  paper: Paper;
  edit: (steps: Item[]) => void;
  locked: boolean;
  scope: { id: string; name: string }[];
}) {
  const [selected, select] = useState("");
  const row = p.steps.find((s) => s.key === selected) ?? p.steps[0];
  const change = (patch: Partial<Item>) =>
    edit(p.steps.map((s) => (s === row ? { ...s, ...patch } : s)));
  const missing = uncovered(p);
  let problem = "";
  try {
    order({
      title: p.title,
      outcome: p.goal,
      checks: [],
      mode: "one",
      steps: p.steps,
    });
  } catch (e) {
    problem = (e as Error).message;
  }
  return (
    <>
      {problem && <Note>{problem}</Note>}
      {p.steps.length > 0 && (
        <div className="id-steps">
          {p.steps.map((s, n) => (
            <button
              key={s.key}
              aria-pressed={s === row}
              onClick={() => select(s.key)}
            >
              <span>{n + 1}</span>
              <strong>{s.title || "Untitled task"}</strong>
              <small>
                {scope.length > 1 &&
                  ((s.target && scope[s.target - 1]?.name) || "Unassigned") +
                    " · "}
                {s.needs.length
                  ? "After " +
                    s.needs
                      .map((x) => p.steps.findIndex((t) => t.key === x.key) + 1)
                      .join(", ")
                  : "Independent"}
              </small>
            </button>
          ))}
        </div>
      )}
      {!locked && p.steps.length < 12 && (
        <button
          onClick={() => {
            const key = crypto.randomUUID();
            select(key);
            edit([
              ...p.steps,
              { key, title: "", goal: "", criteria: "", needs: [], covers: [] },
            ]);
          }}
        >
          <Plus />
          Add task
        </button>
      )}
      {row && (
        <fieldset disabled={locked}>
          {scope.length > 1 && (
            <label>
              Project for this task
              <select
                aria-label="Project for this task"
                value={row.target ?? ""}
                onChange={(e) =>
                  change({ target: Number(e.target.value) || undefined })
                }
              >
                <option value="">Choose project</option>
                {scope.map((p, i) => (
                  <option key={p.id} value={i + 1}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            Task title
            <input
              maxLength={256}
              value={row.title}
              onChange={(e) => change({ title: e.target.value })}
            />
          </label>
          <label>
            Goal
            <textarea
              maxLength={4000}
              value={row.goal}
              onChange={(e) => change({ goal: e.target.value })}
            />
          </label>
          <label>
            Acceptance criteria
            <textarea
              maxLength={4000}
              value={row.criteria}
              onChange={(e) => change({ criteria: e.target.value })}
            />
          </label>
          <h4>Which outcomes does this cover?</h4>
          {[...new Set(lines(p.success))].map((x) => (
            <label key={x} className="id-check">
              <input
                type="checkbox"
                checked={row.covers.includes(x)}
                onChange={(e) =>
                  change({
                    covers: e.target.checked
                      ? [...row.covers, x]
                      : row.covers.filter((y) => y !== x),
                  })
                }
              />
              {x}
            </label>
          ))}
          {missing.length > 0 ? (
            <Note>Uncovered · {missing.join(" · ")}</Note>
          ) : (
            p.success.trim() && <small>All success criteria are covered.</small>
          )}
          {p.steps.length > 1 && <h4>Requires accepted code from</h4>}
          {p.steps
            .filter((s) => s !== row)
            .map((s) => {
              const dep = row.needs.find((n) => n.key === s.key);
              return (
                <div key={s.key}>
                  <label className="id-check">
                    <input
                      type="checkbox"
                      checked={!!dep}
                      onChange={(e) =>
                        change({
                          needs: e.target.checked
                            ? [...row.needs, { key: s.key, reason: "" }]
                            : row.needs.filter((n) => n !== dep),
                        })
                      }
                    />
                    {s.title || "Untitled task"}
                  </label>
                  {dep && (
                    <input
                      aria-label={"Why this needs " + s.title}
                      placeholder="Why must this work land first?"
                      maxLength={500}
                      value={dep.reason}
                      onChange={(e) =>
                        change({
                          needs: row.needs.map((n) =>
                            n === dep ? { ...dep, reason: e.target.value } : n,
                          ),
                        })
                      }
                    />
                  )}
                </div>
              );
            })}
          {!locked && (
            <button
              onClick={() => {
                edit(
                  p.steps
                    .filter((s) => s !== row)
                    .map((s) => ({
                      ...s,
                      needs: s.needs.filter((n) => n.key !== row.key),
                    })),
                );
                select("");
              }}
            >
              <Trash2 />
              Remove this task
            </button>
          )}
        </fieldset>
      )}
    </>
  );
}

export function Batch({
  paper,
  preview,
  projects,
  project,
  pick,
  inspect,
  workspace,
  set,
  approve,
  model,
  busy,
}: {
  paper: Paper;
  preview?: Preview;
  projects: Project[];
  project: string;
  pick: (id: string) => void;
  inspect: () => void;
  workspace: (batch: boolean) => void;
  set: (scopes: Scope[]) => void;
  approve: (scopes: Scope[]) => void;
  model: string;
  busy: boolean;
}) {
  const scopes = preview?.scopes ?? [];
  const chosen = projects.find((p) => p.id === project);
  return (
    <div className="id-batch">
      <h2>{preview ? "Review local implementation" : "Connect a project"}</h2>
      <p>
        Inspect the plan against a saved project’s default branch. Only
        committed source is included. Your brief, plan, tasks and eligible code
        excerpts go to {model}.
      </p>
      {!projects.length ? (
        <Note>
          Close this idea and save a checkout in Projects. Your draft will be
          here when you return.
        </Note>
      ) : (
        <div className="id-line">
          <select
            aria-label="Implementation project"
            value={project}
            onChange={(e) => pick(e.target.value)}
            disabled={busy}
          >
            <option value="">Select a project</option>
            {projects.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name} · {x.branch}
              </option>
            ))}
          </select>
          <Button
            kind={preview ? "secondary" : "primary"}
            disabled={busy || !chosen}
            onClick={inspect}
          >
            <GitBranch />
            {preview ? "Inspect again" : "Inspect repository"}
          </Button>
        </div>
      )}
      {chosen && <small>{chosen.root}</small>}
      {!preview && chosen && (
        <div className="fb-idea">
          <button disabled={busy} onClick={() => workspace(false)}>
            Save as feature
          </button>
          <button disabled={busy} onClick={() => workspace(true)}>
            Plan remaining tasks
          </button>
          <small>
            Both save a linked feature. Add repositories first or go straight to
            the batch preview. No runs start.
          </small>
        </div>
      )}
      {preview && (
        <>
          <h3>
            {preview.project.name} · {preview.base.name} ·{" "}
            {preview.base.sha.slice(0, 10)}
          </h3>
          <p>{preview.differences}</p>
          <details>
            <summary>Files inspected · {preview.read.length}</summary>
            {preview.read.map((p) => (
              <code key={p}>{p}</code>
            ))}
          </details>
          {preview.project.targets.map((t) => (
            <p key={t.dir}>
              {t.dir === "." ? "Project root" : t.dir} · {t.manager} ·{" "}
              {t.restore ? "Offline restore" : "No restore"}
            </p>
          ))}
          {scopes.map(({ key, plan }, n) => {
            const step = paper.steps.find((x) => x.key === key)!;
            const edit = (patch: Partial<typeof plan>) =>
              set(
                scopes.map((s) =>
                  s.key === key ? { key, plan: { ...s.plan, ...patch } } : s,
                ),
              );
            return (
              <fieldset key={key} disabled={busy}>
                <h3>
                  {n + 1}. {step.title}
                </h3>
                <small>
                  {step.needs.length
                    ? "After local acceptance of " +
                      step.needs
                        .map(
                          (d) =>
                            paper.steps.find((p) => p.key === d.key)?.title,
                        )
                        .join(", ")
                    : "Ready to queue"}
                </small>
                <p>{step.goal}</p>
                <p>Acceptance · {step.criteria}</p>
                <ScopeFields
                  plan={plan}
                  edit={edit}
                  project={preview.project}
                />
              </fieldset>
            );
          })}
          <Note tone="info">
            One approval lets {model} edit these paths and run these commands
            locally. Independent tasks queue together. Accept each
            prerequisite’s changes to start dependent work. Downloads and
            publishing require separate approval.
          </Note>
          <Button busy={busy} onClick={() => approve(scopes.map(cleanScope))}>
            <CircleCheck />
            Approve &amp; queue {scopes.length}{" "}
            {scopes.length === 1 ? "task" : "tasks"}
          </Button>
        </>
      )}
    </div>
  );
}
