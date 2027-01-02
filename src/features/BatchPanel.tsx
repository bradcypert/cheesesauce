import { useRef, useState } from "react";
import { Check, GitBranch, LockKeyhole, Play, ScanSearch } from "lucide-react";
import { Button, Modal, Note } from "../design/Controls";
import { message } from "../issues/components";
import { AgentPicker, useAgentChoice } from "../tasks/AgentPicker";
import {
  assigned,
  agentLabel,
  type Task,
  type TaskBridge,
} from "../tasks/types";
import { parents, progress, type Feature } from "./model";
import {
  waitingFor,
  remaining,
  type BatchPreview,
  type Choice,
} from "./approval";
import { cleanScope, ScopeFields } from "./ScopeFields";
import { setupName } from "./repositories";
import { useLibrary } from "../memory/view";

export function BatchPanel({
  f,
  tasks,
  act,
  close,
  complete,
  open,
  decision,
}: {
  f: Feature;
  tasks: Task[];
  act: TaskBridge["act"];
  close: () => void;
  complete: (features: Feature[]) => void;
  open: (id: string) => void;
  decision: (key: string) => void;
}) {
  const { projects } = useLibrary();
  const [preview, show] = useState<BatchPreview>();
  const [choices, set] = useState<Choice[]>([]);
  const [busy, wait] = useState(""),
    [error, warn] = useState("");
  const [key, pick] = useState("");
  const lock = useRef(false);
  const rows = progress(f, tasks);
  const pending = remaining(f, tasks);
  const keys = preview
    ? choices.map((c) => c.key)
    : pending.map(({ s }) => s.key);
  const selected = rows.filter((r) => keys.includes(r.s.key));
  const kept = rows.filter((r) => !keys.includes(r.s.key));
  const ready = selected.filter((r) => !waitingFor(r, choices)).length;
  const summary = !!preview && !key;
  const current = selected.find((r) => r.s.key === key) ?? selected[0];
  const item = choices.find((x) => x.key === current?.s.key);
  const agent = useAgentChoice(item?.executor ?? assigned(f));
  const original = projects.find((p) => p.root === f.root);
  const repos = f.projects ?? [
    {
      id: original?.id,
      name: original?.name ?? f.root.split(/[\\/]/).at(-1),
      base: f.base,
    },
  ];
  const groups = repos
    .map((repo) => ({
      ...repo,
      rows: selected.filter((r) => r.s.project === repo.id || !f.projects),
    }))
    .filter((repo) => repo.rows.length);
  const repo = groups.find((r) => r.rows.includes(current));
  const inspected = preview?.repositories.find((p) =>
    p.scopes.some((s) => s.key === item?.key),
  );
  const stale =
    !!preview &&
    (keys.length !== pending.length ||
      pending.some((r) => !keys.includes(r.s.key)));
  const invalid = choices.find(
    (c) => !c.plan.body.trim() || !cleanScope(c).plan.files.length,
  );
  function change(patch: Partial<Choice>) {
    set((old) =>
      old.map((x) => (x.key === current.s.key ? { ...x, ...patch } : x)),
    );
  }
  const inspecting = busy === "Inspecting repositories…";
  async function cancel() {
    if (preview || inspecting) {
      try {
        await act({
          type: "cancelFeatureInspection",
          feature: f.id,
          version: f.version,
        });
      } catch (e) {
        warn(message(e));
        return;
      }
    }
    close();
  }
  async function run(approve: boolean) {
    if (lock.current) return;
    lock.current = true;
    wait(approve ? "Recording approval…" : "Inspecting repositories…");
    warn("");
    try {
      const ref = { feature: f.id, version: f.version };
      if (approve && preview) {
        const result = await act({
          ...ref,
          type: "approveFeature",
          ticket: preview.ticket,
          scopes: choices.map(cleanScope),
        });
        complete(result.features!);
      } else {
        const { batchPreview: v } = await act({
          ...ref,
          type: "inspectFeature",
        });
        pick("");
        show(v);
        set(v!.repositories.flatMap((p) => p.scopes));
      }
    } catch (e) {
      warn(message(e));
    } finally {
      wait("");
      lock.current = false;
    }
  }
  return (
    <Modal
      narrow
      className="id-editor fb-panel"
      title="Plan remaining tasks"
      close={busy && !inspecting ? undefined : cancel}
    >
      <section className="fb-heading">
        <h2>{f.title}</h2>
        <div>
          <strong>{selected.length} to approve</strong> · {ready} ready now ·{" "}
          {selected.length - ready} waiting · {kept.length} unchanged
        </div>
      </section>
      <div className="fb-split">
        <aside className="id-scroll" aria-label="Tasks by repository">
          {preview && (
            <button
              className="fb-all"
              aria-pressed={summary}
              onClick={() => pick("")}
            >
              All proposed changes
            </button>
          )}
          {groups.map((group) => (
            <section key={group.id ?? "original"}>
              <h3>
                <GitBranch />
                {group.name}
              </h3>
              <small>
                {group.base.name} · {group.base.sha.slice(0, 10)}
              </small>
              {group.rows.map((r) => (
                <button
                  key={r.s.key}
                  aria-pressed={!summary && current === r}
                  onClick={() => pick(r.s.key)}
                >
                  {waitingFor(r, choices) ? <LockKeyhole /> : <Play />}
                  <span>
                    {r.s.title}
                    <small>{waitingFor(r, choices) ?? "Ready to queue"}</small>
                  </span>
                </button>
              ))}
            </section>
          ))}
          {!!kept.length && (
            <section>
              <h3>Already planned</h3>
              {kept.map(({ s, task, status }) => (
                <button
                  key={s.key}
                  disabled={!!busy}
                  onClick={() => (task ? open(task.id) : decision(s.key))}
                >
                  <span>
                    {s.title}
                    <small>{status}</small>
                  </span>
                </button>
              ))}
            </section>
          )}
        </aside>
        <section className="id-paper">
          <div
            key={summary ? "" : current?.s.key}
            className="id-scroll id-batch"
          >
            {summary && !stale ? (
              <>
                <h2>Review local implementation</h2>
                {preview.repositories.map((p) => (
                  <section className="fb-repo" key={p.project.id}>
                    <h3>
                      <GitBranch />
                      {p.project.name}{" "}
                      <small>
                        {p.base.name} · {p.base.sha.slice(0, 10)}
                      </small>
                    </h3>
                    <p>{p.differences}</p>
                    {p.project.targets.map((t) => (
                      <small key={t.dir}>
                        {t.dir === "." ? "Project root" : t.dir} · {t.manager} ·{" "}
                        {t.restore ? "Offline restore" : "No restore"}
                      </small>
                    ))}
                    {p.scopes.map((scope) => {
                      const c = cleanScope(
                        choices.find((x) => x.key === scope.key)!,
                      );
                      const row = selected.find((r) => r.s.key === c.key)!;
                      return (
                        <section className="fb-scope" key={c.key}>
                          <div className="i-line">
                            <strong>{row.s.title}</strong>
                            <div className="spacer" />
                            <button
                              aria-label={"Edit " + row.s.title}
                              onClick={() => pick(c.key)}
                            >
                              Edit
                            </button>
                          </div>
                          <small>
                            {agentLabel(c.executor ?? assigned(f))} ·{" "}
                            {waitingFor(row, choices) ?? "Ready to queue"}
                          </small>
                          <p>{c.plan.body}</p>
                          <code>{c.plan.files.join("\n")}</code>
                          {c.plan.checks.length ? (
                            <code className="fb-checks">
                              {c.plan.checks
                                .map((check) => "$ " + check)
                                .join("\n")}
                            </code>
                          ) : (
                            <small>No checks configured</small>
                          )}
                          {c.reviewReferences && !!row.blocked.length && (
                            <small>
                              Pause for reference selection before starting.
                            </small>
                          )}
                        </section>
                      );
                    })}
                  </section>
                ))}
              </>
            ) : !current ? (
              <Note>
                All tasks are already planned. Return to the feature to review
                progress.
              </Note>
            ) : (
              <>
                <small>
                  {repo?.name} · {repo?.base.name} ·{" "}
                  {repo?.base.sha.slice(0, 10)}
                </small>
                <h2>{current.s.title}</h2>
                <p>{current.s.goal}</p>
                <p>Acceptance · {current.s.criteria}</p>
                {current.s.needs.map((n) => {
                  const parent = rows.find((r) => r.s.key === n.key)!;
                  return (
                    <div className="fb-input" key={n.key}>
                      <strong>{parent.s.title}</strong> · {n.reason}
                      <small>
                        {parent.s.project === current.s.project
                          ? "Inherit locally accepted code"
                          : "Other repository · No files copied"}{" "}
                        · {parent.status}
                      </small>
                    </div>
                  );
                })}
                {item && inspected ? (
                  <>
                    <details>
                      <summary>
                        Inspection · {inspected.read.length}{" "}
                        {inspected.read.length === 1 ? "file" : "files"}
                      </summary>
                      {inspected.read.map((p) => (
                        <code key={p}>{p}</code>
                      ))}
                    </details>
                    <p>{inspected.differences}</p>
                    {inspected.project.targets.map((t) => (
                      <small key={t.dir}>
                        {t.dir === "." ? "Project root" : t.dir} · {t.manager} ·{" "}
                        {t.restore ? "Offline restore" : "No restore"}
                      </small>
                    ))}
                    <AgentPicker
                      disabled={!!busy}
                      value={{
                        ...agent,
                        choose: (choice) =>
                          change({
                            executor:
                              typeof choice === "function"
                                ? choice(item.executor)
                                : choice,
                          }),
                      }}
                    />
                    <fieldset disabled={!!busy}>
                      <ScopeFields
                        plan={item.plan}
                        project={inspected.project}
                        edit={(patch) =>
                          change({ plan: { ...item.plan, ...patch } })
                        }
                      />
                      {parents(f, current.s).some(
                        (p) => p.project !== current.s.project,
                      ) && (
                        <label className="id-check">
                          <input
                            type="checkbox"
                            checked={!!item.reviewReferences}
                            onChange={(e) =>
                              change({ reviewReferences: e.target.checked })
                            }
                          />
                          Pause before starting so I can choose text references
                          from other repositories
                        </label>
                      )}
                    </fieldset>
                  </>
                ) : (
                  <>
                    <h3>Before inspection</h3>
                    <p>
                      {agentLabel(assigned(f))} will inspect each repository
                      separately. Only the feature goal, that repository’s
                      remaining tasks, eligible filenames and requested
                      committed excerpts are shared. Local edits stay in your
                      checkout.
                    </p>
                    {!original && !f.projects && (
                      <Note>
                        Save this checkout in Projects, then return to the
                        feature to inspect it.
                      </Note>
                    )}
                    {(projects.find((p) => p.id === repo?.id)?.targets ?? [])
                      .filter((t) => t.enabled)
                      .map((t) => (
                        <small key={t.dir}>
                          {setupName(t)} ·{" "}
                          {t.restore ? "Offline restore" : "No restore"} ·{" "}
                          {t.checks.length} required{" "}
                          {t.checks.length === 1 ? "check" : "checks"}
                        </small>
                      ))}
                    <code>
                      {f.bindings?.find((b) => b.setup.id === repo?.id)?.root ??
                        f.root}
                    </code>
                  </>
                )}
              </>
            )}
          </div>
        </section>
      </div>
      <footer>
        {error && <Note tone="danger">{error}</Note>}
        {stale ? (
          <Note>Existing work changed. Inspect the remaining tasks again.</Note>
        ) : invalid ? (
          <Note>
            Complete the plan and paths for{" "}
            {f.steps.find((s) => s.key === invalid.key)?.title}.
          </Note>
        ) : (
          <p>
            {preview
              ? "Approval covers local edits and checks for every listed task. Dependents wait for local acceptance. Downloads and publishing stay separate."
              : "Inspection is read-only. Existing work and its approvals stay untouched."}
          </p>
        )}
        <div className="i-line">
          <button disabled={!!busy && !inspecting} onClick={cancel}>
            {inspecting ? "Stop inspection" : "Cancel"}
          </button>
          {preview && (
            <button disabled={!!busy} onClick={() => run(false)}>
              Inspect again
            </button>
          )}
          <div className="spacer" />
          {preview && !summary ? (
            <Button disabled={!!busy} onClick={() => pick("")}>
              Review batch
            </Button>
          ) : (
            !!current && (
              <Button
                busy={!!busy}
                disabled={
                  stale ||
                  !!invalid ||
                  (!original && !f.projects) ||
                  (!!preview && !agent.ready)
                }
                onClick={() => run(!!preview)}
              >
                {busy ||
                  (preview ? (
                    <>
                      <Check />
                      Approve {choices.length}{" "}
                      {choices.length === 1 ? "task" : "tasks"}
                    </>
                  ) : (
                    <>
                      <ScanSearch />
                      Inspect{" "}
                      {groups.length > 1 ? "repositories" : "repository"}
                    </>
                  ))}
              </Button>
            )
          )}
        </div>
      </footer>
    </Modal>
  );
}
