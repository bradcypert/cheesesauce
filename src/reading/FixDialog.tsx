import { Button, Modal, Note } from "../design/Controls";
import { AgentPicker, useAgentChoice } from "../tasks/AgentPicker";
import { agentLabel } from "../tasks/types";
import { ProjectSelect } from "../projects/view";
import { useState } from "react";
import { FolderOpen, ArrowRight } from "lucide-react";
import { message } from "../issues/components";
import type { Audience } from "../workspace/model";
import type { Repository } from "../tasks/types";
import type { FixPreview, Launch } from "./types";
import { threadState } from "./author";

function toggle<T>(items: T[], item: T) {
  return items.includes(item)
    ? items.filter((i) => i !== item)
    : [...items, item];
}
export function FixDialog({
  owner,
  launch,
  agent,
  close,
  start,
}: {
  owner: Audience;
  launch: Launch;
  agent?: { name: string; model: string };
  close: () => void;
  start: (id: string) => Promise<void>;
}) {
  const choice = useAgentChoice(agent && { ...owner, model: agent.model });
  const { pull, source, linkedFix } = launch;
  const info = pull.authorDetails!;
  const [checks, pick] = useState<number[]>([]),
    [logs, include] = useState<number[]>([]),
    [threads, select] = useState<string[]>([]);
  const [repo, choose] = useState<Repository>(),
    [preview, show] = useState<FixPreview>();
  const [busy, wait] = useState(""),
    [error, warn] = useState("");
  const count = checks.length + threads.length,
    linked = !repo && linkedFix;
  async function run(action: "checkout" | "preview" | "start") {
    if (busy || !agent) return;
    warn("");
    wait(action);
    try {
      if (action === "checkout") {
        const r = await window.desktop.tasks.act({ type: "choose" });
        if (r.error) throw Error(r.error);
        if (r.repository) choose(r.repository);
      } else if (action === "preview") {
        const r = await window.desktop.reading(owner, {
          type: "previewFix",
          source,
          selection: { checks, logs, threads },
          checkout: repo?.ticket,
          model: agent.model,
          executor: linked ? undefined : choice.selected,
        });
        show(r.fix);
      } else if (preview) {
        const r = await window.desktop.reading(owner, {
          type: "startFix",
          source,
          token: preview.token,
        });
        if (r.taskId) await start(r.taskId);
      }
    } catch (e) {
      warn(message(e));
      show(undefined);
    } finally {
      wait("");
    }
  }
  const available =
    info.checks.some((c) => c.failed) ||
    info.threads.some((t) => !t.resolved && !t.incomplete);
  const reason = !agent
    ? "Connect an agent to plan a fix."
    : pull.headRepositoryId !== pull.key.repositoryId
      ? "Fixes require a verified branch in this repository. You can still review and reply on fork PRs."
      : !available
        ? "No failed checks or complete open threads to fix."
        : undefined;
  return (
    <Modal
      title={preview ? "Review agent context" : "Plan a fix"}
      close={busy ? undefined : close}
    >
      <div className="i-scroll g-work a-fix">
        <strong>
          {pull.key.repository} #{pull.key.number}
        </strong>
        <p>
          <code>
            {pull.branch} · {pull.head.slice(0, 12)}
          </code>{" "}
          → {pull.target}
        </p>
        {reason ? (
          <Note>{reason}</Note>
        ) : preview ? (
          <>
            <h3>{preview.title}</h3>
            <p>
              {preview.linked
                ? "Continue the reviewed task"
                : "Start an isolated task"}{" "}
              from <code>{preview.root}</code>.
            </p>
            <p>
              {preview.executor
                ? agentLabel(preview.executor)
                : agent?.name + " · " + preview.model}{" "}
              will receive these findings and eligible file paths at{" "}
              <code>{pull.head.slice(0, 12)}</code>. It can read text files at
              this commit. Local edits stay out. Selected findings and the plan
              will be saved in the local task.
            </p>
            {preview.items.map((i) => (
              <article key={i.id}>
                <strong>{i.title}</strong>
                <pre>{i.text}</pre>
              </article>
            ))}
            <small>
              Planning is read-only. Review editable files and test commands
              before implementation. Posting replies, committing and pushing
              each need separate approval.
            </small>
          </>
        ) : (
          <>
            {!linked && <AgentPicker value={choice} disabled={!!busy} />}
            <h3>What needs fixing?</h3>
            {info.checks.map(
              (c, i) =>
                c.failed && (
                  <article key={i}>
                    <label>
                      <input
                        type="checkbox"
                        checked={checks.includes(i)}
                        onChange={() => {
                          pick(toggle(checks, i));
                          include(logs.filter((n) => n !== i));
                        }}
                      />
                      {c.name} · {c.status.toLowerCase()}
                    </label>
                    {checks.includes(i) && c.job && (
                      <label>
                        <input
                          type="checkbox"
                          checked={logs.includes(i)}
                          onChange={() => include(toggle(logs, i))}
                        />
                        Include failed step log excerpt
                      </label>
                    )}
                  </article>
                ),
            )}
            {info.threads.map(
              (t) =>
                !t.resolved && (
                  <article key={t.id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={threads.includes(t.id)}
                        disabled={t.incomplete}
                        onChange={() => select(toggle(threads, t.id))}
                      />
                      {t.path}
                      {t.line ? ":" + t.line : ""} ·{" "}
                      {t.incomplete ? "Incomplete thread" : threadState(t)}
                      {t.outdated ? " · Outdated" : ""}
                    </label>
                    <small>
                      @{t.comments.at(-1)?.author} ·{" "}
                      {t.comments.at(-1)?.body.slice(0, 220)}
                    </small>
                  </article>
                ),
            )}
            <h3>{linked ? "Reuse linked task" : "Trusted checkout"}</h3>
            {linked ? (
              <p>
                The accepted revision matches this PR. Keep its worktree and
                history, and start a fresh plan.
              </p>
            ) : (
              <p>
                {repo && (
                  <code>
                    {repo.root}
                    <br />
                  </code>
                )}
                Use a separate worktree at the published commit. If missing,
                Cheesesauce will fetch it when you start planning. Your files
                and index stay in place.
              </p>
            )}
            <ProjectSelect
              disabled={!!busy}
              selected={repo?.root}
              use={choose}
            />
            <button disabled={!!busy} onClick={() => run("checkout")}>
              <FolderOpen />
              {linked
                ? "Use a separate checkout"
                : repo
                  ? "Change checkout"
                  : "Choose checkout"}
            </button>
          </>
        )}
        {error && <Note tone="danger">{error}</Note>}
      </div>
      <div className="i-line i-bottom">
        <button
          disabled={!!busy}
          onClick={() => (preview ? show(undefined) : close())}
        >
          {preview ? "Back" : "Cancel"}
        </button>
        <div className="spacer" />
        {!reason && (
          <Button
            disabled={!!busy || !count || (!repo && !linked)}
            onClick={() => run(preview ? "start" : "preview")}
          >
            {busy
              ? "Verifying…"
              : preview
                ? "Draft plan"
                : "Preview context · " + count}
            <ArrowRight />
          </Button>
        )}
      </div>
    </Modal>
  );
}
