import { useState, useEffect } from "react";
import { ArrowUp, GitBranch, Plus } from "lucide-react";
import { Modal, Note, message } from "../issues/components";
import type { Project } from "../projects/model";
import type { Branch } from "../tasks/types";
import type { Draft } from "./view";
import type { Breakdown } from "./model";
import {
  setupName,
  planningContext,
  type FeatureProject,
} from "./repositories";

export function ProjectEditor({
  draft,
  apply,
  close,
}: {
  draft: Draft;
  apply: (patch: Partial<Breakdown>) => void;
  close: () => void;
}) {
  const [saved, list] = useState<Project[]>([]),
    [choices, branches] = useState<Record<string, Branch[]>>({}),
    [error, warn] = useState(""),
    [busy, wait] = useState(false),
    [proposal, suggest] = useState<Breakdown>(),
    [plan, set] = useState(draft.plan);
  const primary = saved.find((p) => p.root === draft.root);
  const projects = plan.projects ?? [];
  useEffect(() => {
    let live = true;
    window.desktop.projects(draft.owner, { type: "list" }).then(
      (r) => {
        if (live) list(r.projects);
      },
      (e) => {
        if (live) warn(message(e));
      },
    );
    return () => {
      live = false;
    };
  }, []);
  function change(next: FeatureProject[]) {
    suggest(undefined);
    set({
      ...plan,
      mode: "one",
      projects: next.length > 1 ? next : undefined,
      steps: plan.steps.map((s) => ({
        ...s,
        project:
          next.length < 2
            ? undefined
            : (next.find((p) => p.id === s.project)?.id ?? primary!.id),
      })),
    });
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
  async function add(id: string) {
    const p = saved.find((p) => p.id === id)!;
    const { preview } = await window.desktop.projects(draft.owner, {
      type: "inspect",
      id,
    });
    if (!preview || preview.project?.version !== p.version)
      throw Error("Reopen the project list.");
    branches({ ...choices, [id]: preview.repo.branches });
    const pin = (p: Project, base: Branch) => ({
      id: p.id,
      name: p.name,
      version: p.version,
      reason: "",
      base,
    });
    change([
      ...(projects.length ? projects : [pin(primary!, draft.base)]),
      pin(p, preview.base),
    ]);
  }
  return (
    <Modal title="Repositories & merge order" close={busy ? undefined : close}>
      <div className="ft">
        <section className="i-scroll i-pad ft-projects">
          <fieldset disabled={busy || !primary}>
            <p>
              Choose saved projects for this feature. Arrange them in the order
              their PRs should merge. Tasks can start in a different order.
            </p>
            {!primary && (
              <Note>
                Save the starting checkout in Projects, then reopen this list.
              </Note>
            )}
            {!projects.length && primary && (
              <strong>
                {primary.name} · {draft.base.name} ·{" "}
                {draft.base.sha.slice(0, 9)}
              </strong>
            )}
            {projects.map((p, i) => {
              const savedProject = saved.find((x) => x.id === p.id);
              const options = choices[p.id];
              return (
                <div key={p.id} className="ft-repository">
                  <div className="i-line">
                    <strong>
                      {i + 1}. {p.name}
                    </strong>
                    <small>
                      <GitBranch size={13} /> {p.base.name} ·{" "}
                      {p.base.sha.slice(0, 9)}
                    </small>
                    <div className="spacer" />
                    {i > 0 && (
                      <button
                        disabled={busy}
                        onClick={() => {
                          const next = [...projects];
                          next.splice(i, 1);
                          next.splice(i - 1, 0, p);
                          change(next);
                        }}
                      >
                        <ArrowUp />
                        Earlier
                      </button>
                    )}
                    {p.id !== primary?.id && (
                      <button
                        disabled={busy}
                        onClick={() => change(projects.filter((x) => x !== p))}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                  <small>
                    {savedProject?.root ?? "Project unavailable"} ·{" "}
                    {savedProject?.targets
                      .filter((t) => t.enabled)
                      .map(setupName)
                      .join(", ") || "Manual checks"}{" "}
                    ·{" "}
                    {savedProject?.trials.find((t) => t.sha === p.base.sha)
                      ?.step ?? "Setup untested on this commit"}
                  </small>
                  {p.id !== primary?.id &&
                    (options ? (
                      <select
                        aria-label={"Target for " + p.name}
                        value={p.base.name}
                        onChange={(e) =>
                          change(
                            projects.map((x) =>
                              x === p
                                ? {
                                    ...x,
                                    base: options.find(
                                      (b) => b.name === e.target.value,
                                    )!,
                                  }
                                : x,
                            ),
                          )
                        }
                      >
                        {options.map((b) => (
                          <option key={b.name} value={b.name}>
                            {b.name} · {b.sha.slice(0, 9)}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <button
                        onClick={() =>
                          run(async () => {
                            const r = await window.desktop.projects(
                              draft.owner,
                              { type: "inspect", id: p.id },
                            );
                            branches({
                              ...choices,
                              [p.id]: r.preview!.repo.branches,
                            });
                          })
                        }
                      >
                        Choose target branch
                      </button>
                    ))}
                  <input
                    aria-label={"Merge reason for " + p.name}
                    placeholder="Why should this merge here?"
                    value={p.reason}
                    maxLength={500}
                    onChange={(e) =>
                      change(
                        projects.map((x) =>
                          x === p ? { ...x, reason: e.target.value } : x,
                        ),
                      )
                    }
                  />
                </div>
              );
            })}
            <label>
              Add project
              <select
                disabled={busy || !primary || projects.length >= 12}
                value=""
                onChange={(e) => void run(() => add(e.target.value))}
              >
                <option value="" disabled>
                  Choose a saved repository…
                </option>
                {saved
                  .filter(
                    (p) =>
                      p !== primary && !projects.some((x) => x.id === p.id),
                  )
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.branch}
                    </option>
                  ))}
              </select>
            </label>
            {projects.length > 1 && (
              <details>
                <summary>Ask the agent to split the work</summary>
                <p>
                  Review what will be sent to {draft.owner.model}. You can also
                  assign tasks yourself.
                </p>
                <pre className="ft-diff">
                  {JSON.stringify(planningContext(plan), null, 2)}
                </pre>
                <button
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      const r = await window.desktop.tasks.act({
                        type: "distribute",
                        owner: draft.owner,
                        plan,
                      });
                      if (r.error) throw Error(r.error);
                      suggest(r.distribution);
                    })
                  }
                >
                  Suggest task breakdown
                </button>
              </details>
            )}
            {proposal && (
              <>
                <h3>Suggested merge order</h3>
                {proposal.projects?.map((p, i) => (
                  <p key={p.id}>
                    {i + 1}. {p.name} · {p.reason}
                  </p>
                ))}
                <h3>Suggested tasks</h3>
                {proposal.steps.map((s) => (
                  <details key={s.key}>
                    <summary>
                      {projects.find((p) => p.id === s.project)?.name} ·{" "}
                      {s.title}
                    </summary>
                    <p>{s.goal}</p>
                    <p>{s.criteria}</p>
                    {s.needs.map((n) => (
                      <small key={n.key}>
                        {n.key} · {n.reason}
                      </small>
                    ))}
                  </details>
                ))}
              </>
            )}
          </fieldset>
        </section>
        <footer>
          {error && <Note>{error}</Note>}
          <div className="i-line">
            <small>
              {busy
                ? "Working…"
                : "Only the draft changes. Removing a project moves its tasks to the starting repository."}
            </small>
            <div className="spacer" />
            <button disabled={busy} onClick={() => apply(plan)}>
              Keep my tasks
            </button>
            {proposal && (
              <button
                className="i-primary"
                disabled={busy}
                onClick={() => apply(proposal)}
              >
                <Plus />
                Use suggestion
              </button>
            )}
          </div>
        </footer>
      </div>
    </Modal>
  );
}
