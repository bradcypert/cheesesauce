import { Button, Modal, Note } from "../design/Controls";
import { assigned, agentLabel } from "../tasks/types";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  CircleAlert,
  ExternalLink,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  LoaderCircle,
  MessageSquare,
  RefreshCw,
  Upload,
} from "lucide-react";
import { message } from "../issues/components";
import type { Task, TaskBridge } from "../tasks/types";
import { deliveryReceipt, nextStep, type Preview } from "./types";
const labels = {
  commit: "Review commit",
  push: "Review push",
  draft: "Draft PR",
  feedback: "CI & feedback",
};
const actions = {
  commit: "Approve commit",
  push: "Approve push",
  draft: "Open draft PR",
  feedback: "Revise & rerun checks",
};
const icons = {
  commit: GitCommitHorizontal,
  push: Upload,
  draft: GitPullRequest,
  feedback: MessageSquare,
};

export function DeliveryButton({
  task,
  disabled,
  open,
}: {
  task: Task;
  disabled: boolean;
  open: () => void;
}) {
  const step = nextStep(task.revision!.tree, task.delivery),
    Icon = icons[step];
  return (
    <Button disabled={disabled} onClick={open}>
      <Icon />
      {labels[step]}
    </Button>
  );
}
export function DeliveryPanel({
  reviewTarget,
  task: t,
  act,
  close,
}: {
  task: Task;
  act: TaskBridge["act"];
  close: () => void;
  reviewTarget?: () => void;
}) {
  const [preview, set] = useState<Preview>();
  const [busy, wait] = useState(true),
    [error, warn] = useState("");
  const initial = {
    title: (t.fix?.title ?? t.issue.title).slice(0, 200),
    body: "",
  };
  const [commit, editCommit] = useState(initial);
  const [draft, editDraft] = useState(initial);
  const [receipt, report] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  const submitting = useRef(false);
  const [selection, pick] = useState<string[]>([]);
  const [confirm, review] = useState(false);
  const [ref] = useState(() => ({
    id: t.id,
    tree: t.revision!.tree,
    serial: t.review!.serial,
  }));
  const d = t.delivery,
    step = preview?.step ?? nextStep(ref.tree, d);
  const { title, body } = step === "commit" ? commit : draft;
  const edit = step === "commit" ? editCommit : editDraft;
  const dest = preview?.destination,
    inbox = preview?.inbox;
  async function load() {
    wait(true);
    warn("");
    if (!inbox) set(undefined);
    pick([]);
    review(false);
    try {
      const next = (await act({ type: "prepareDelivery", ...ref })).preview;
      if (!panel.current) return;
      if (!next) close();
      else set(next);
    } catch (e) {
      set(undefined);
      warn(message(e));
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  async function approve() {
    if (!preview || submitting.current || busy) return;
    if (step === "feedback" && !confirm) {
      review(true);
      return;
    }
    wait(true);
    warn("");
    try {
      submitting.current = true;
      const result = await act({
        type: "confirmDelivery",
        ...ref,
        token: preview.token,
        title: metadata ? title : "",
        body: metadata ? body : "",
        selection,
      });
      const done = deliveryReceipt(ref, preview, result.tasks);
      if (!done) return close();
      report(done);
      panel.current?.scrollTo(0, 0);
      panel.current?.focus();
      await load();
    } catch (e) {
      warn(message(e));
      set(undefined);
      review(false);
    } finally {
      submitting.current = false;
      wait(false);
    }
  }
  const metadata = step === "commit" || step === "draft";
  const current = d?.commits.at(-1);
  // A read-only follow-up can be dismissed even if the host is slow.
  const locked = busy && (!receipt || !!preview);
  return (
    <Modal
      title={confirm ? "Review selected feedback" : labels[step]}
      close={locked ? undefined : close}
    >
      <div className="i-scroll d-panel" ref={panel} tabIndex={-1}>
        {step !== "feedback" && (
          <ol className="d-steps" aria-label="Delivery progress">
            {(["commit", "push", "draft"] as const).map((key, i) => {
              const done =
                key !== step && (key === "commit" || step === "draft");
              return (
                <li
                  key={key}
                  aria-current={key === step ? "step" : undefined}
                  className={done ? "done" : ""}
                >
                  {done ? (
                    <Check aria-label="Completed" />
                  ) : (
                    <span>{i + 1}</span>
                  )}
                  {key === "commit"
                    ? "Commit"
                    : key === "push"
                      ? "Push"
                      : d?.pull
                        ? "PR #" + d.pull.number
                        : "Draft PR"}
                </li>
              );
            })}
          </ol>
        )}
        {receipt && (
          <div className="d-receipt" role="status">
            {receipt}
          </div>
        )}
        <div className="d-route">
          <GitBranch />
          {step === "commit" ? t.branch : (d?.branch ?? t.branch)}
          {dest && (
            <>
              <ArrowRight />
              {dest.base}
            </>
          )}
        </div>
        {dest && (
          <div className="d-destination">
            <strong>{dest.repository}</strong>
            <span>{dest.visibility}</span>
            <small>
              {dest.host} · @{dest.account}
            </small>
          </div>
        )}
        {busy && (
          <p className="i-line">
            <LoaderCircle className="spin" />{" "}
            {preview && (!inbox || confirm)
              ? "Applying approval…"
              : "Checking the latest state…"}
          </p>
        )}
        {error && (
          <Note>
            {error}
            {reviewTarget && (
              <button
                onClick={() => {
                  close();
                  reviewTarget();
                }}
              >
                Review update
              </button>
            )}
          </Note>
        )}
        {preview && (
          <>
            {step === "commit" && (
              <>
                <h3>
                  {preview.mergeParent
                    ? "Merge into " +
                      (d?.pull ? "PR #" + d.pull.number : d?.branch)
                    : "Local commit"}
                </h3>
                <p>{preview.author}</p>
                <code>{t.folder}</code>
                <p>
                  {preview.mergeParent ? (
                    <>
                      <small>First parent · Published branch</small>
                      <code>{preview.head}</code>
                      <small>Second parent · {t.base.name}</small>
                      <code>{preview.mergeParent}</code>
                      <small>Tested tree</small>
                      <code>{ref.tree}</code>
                    </>
                  ) : (
                    <>
                      Parent {preview.head.slice(0, 12)} · Reviewed tree{" "}
                      {ref.tree.slice(0, 12)}
                    </>
                  )}
                </p>
                <details className="d-patch">
                  <summary>Inspect patch for this commit</summary>
                  <pre>{preview.patch}</pre>
                </details>
                <p>
                  This updates only the local task branch. Next, Cheesesauce
                  checks GitHub for a push preview. Publishing needs separate
                  approval.
                </p>
              </>
            )}
            {step === "push" && (
              <>
                <h3>
                  {d?.branch
                    ? "Update " + d.branch
                    : preview.remoteHead
                      ? "Update the task branch"
                      : "Publish the task branch"}
                </h3>
                {d?.branch && (
                  <p>
                    Local <code>{t.branch}</code> · Expected remote commit{" "}
                    <code>{preview.remoteHead?.slice(0, 12)}</code> →{" "}
                    <code>{preview.head.slice(0, 12)}</code>
                  </p>
                )}
                <p>
                  Push via HTTPS using GitHub CLI. The repository’s workflows
                  may run.
                  {d?.pull ? " This updates PR #" + d.pull.number + "." : ""}
                </p>
                {d?.commits
                  .slice(
                    preview.remoteHead
                      ? d.commits.findIndex(
                          (c) => c.sha === preview.remoteHead,
                        ) + 1
                      : 0,
                  )
                  .map((c) => (
                    <div className="d-commit" key={c.sha}>
                      <code>{c.sha.slice(0, 12)}</code> {c.message}
                    </div>
                  ))}
                <p>{t.revision!.stats} from the task base</p>
                {dest?.visibility === "public" && (
                  <Note>
                    Anyone can read this branch and its commit history. Verify
                    the destination and contents.
                  </Note>
                )}
              </>
            )}
            {step === "draft" && (
              <>
                <h3>Open for early review</h3>
                <p>
                  Head {current?.sha.slice(0, 12)} · Base{" "}
                  {preview.baseHead?.slice(0, 12)}
                </p>
                <p>
                  Only this title and description will be posted. No issue
                  update or reviewer request is sent.
                </p>
              </>
            )}
            {metadata && (
              <>
                <label>
                  {step === "commit" ? "Commit subject" : "PR title"}
                  <input
                    maxLength={200}
                    disabled={busy}
                    value={title}
                    onChange={(e) => edit({ title: e.target.value, body })}
                  />
                </label>
                <label>
                  {step === "commit" ? "Commit body" : "PR description"}
                  <textarea
                    rows={5}
                    maxLength={12000}
                    placeholder={
                      step === "commit"
                        ? "Why is this change needed?"
                        : "Describe the change and how you tested it."
                    }
                    disabled={busy}
                    value={body}
                    onChange={(e) => edit({ title, body: e.target.value })}
                  />
                </label>
              </>
            )}
            {step !== "feedback" && (
              <p>
                {t.changed
                  ? "Checks outdated"
                  : t.checks.length
                    ? t.checks.filter((c) => c.status === "passed").length +
                      " of " +
                      t.checks.length +
                      " local checks passed"
                    : "No local checks"}{" "}
                · {t.review!.threads.filter((x) => !x.resolved).length}{" "}
                unresolved threads
              </p>
            )}
            {inbox && (
              <>
                <div className="i-line d-pr">
                  <button
                    disabled={busy}
                    onClick={() =>
                      void act({ type: "openPull", ...ref }).catch((e) =>
                        warn(message(e)),
                      )
                    }
                  >
                    PR #{d?.pull?.number}
                    <ExternalLink />
                  </button>
                  <code>{inbox.head.slice(0, 12)}</code>
                  <div className="spacer" />
                  {!confirm && (
                    <button disabled={busy} onClick={load}>
                      <RefreshCw />
                      Refresh
                    </button>
                  )}
                </div>
                {!!inbox.warnings?.length && (
                  <Note>
                    Partial feedback. {inbox.warnings.join(" ")} Refresh or
                    check GitHub for the rest.
                  </Note>
                )}
                <p>
                  {inbox.warnings?.length ? "Loaded results · " : ""}
                  {inbox.passed} passed · {inbox.running} pending ·{" "}
                  {inbox.items.filter((i) => i.kind === "check").length} failed
                  {!!inbox.skipped &&
                    " · " + inbox.skipped + " skipped or neutral"}
                </p>
                {!confirm && (
                  <p>
                    Select the diagnostics and comments to share with the agent.
                    Inspect excerpts for private data. Replies stay local.
                  </p>
                )}
                {!inbox.items.length && !inbox.warnings?.length && (
                  <p className="i-line">
                    <Check />
                    No failures or comments to address.
                  </p>
                )}
                {inbox.items
                  .filter((i) => !confirm || selection.includes(i.id))
                  .map((item) => {
                    const reply = d?.replies?.findLast(
                      (r) => r.item.id === item.id && r.item.text === item.text,
                    );
                    return (
                      <div className="d-item" key={item.id}>
                        <label>
                          {!confirm && (
                            <input
                              type="checkbox"
                              disabled={busy}
                              checked={selection.includes(item.id)}
                              onChange={(e) =>
                                pick(
                                  e.target.checked
                                    ? [...selection, item.id]
                                    : selection.filter((id) => id !== item.id),
                                )
                              }
                            />
                          )}
                          {item.kind === "check" ? (
                            <CircleAlert />
                          ) : (
                            <MessageSquare />
                          )}
                          {item.title}
                        </label>
                        <pre>{item.text}</pre>
                        {reply && (
                          <p>
                            R{reply.revision} · {reply.text}
                          </p>
                        )}
                      </div>
                    );
                  })}
                {confirm && (
                  <>
                    <h3>Editable files</h3>
                    {t.plan.files.map((f) => (
                      <code className="t-path" key={f}>
                        {f}
                      </code>
                    ))}
                    <h3>Local checks</h3>
                    {t.plan.checks.map((c) => (
                      <code className="t-path" key={c}>
                        {c}
                      </code>
                    ))}
                    <p>
                      One local revision with {agentLabel(assigned(t))} using
                      the selected feedback, plan and relevant code.{" "}
                      {t.plan.checks.length
                        ? "The approved commands run again in the task worktree."
                        : "No checks are configured."}{" "}
                      Review the new diff before committing or pushing.
                    </p>
                  </>
                )}
              </>
            )}
          </>
        )}
      </div>
      <div className="i-line i-bottom">
        <button
          disabled={locked}
          onClick={confirm ? () => review(false) : close}
        >
          {confirm ? "Back" : receipt ? "Stop here" : "Cancel"}
        </button>
        <div className="spacer" />
        {!preview ? (
          <button disabled={busy} onClick={load}>
            Refresh preview
          </button>
        ) : (
          <Button
            disabled={
              busy ||
              (metadata && !title.trim()) ||
              (step === "feedback" &&
                (!selection.length || selection.length > 30))
            }
            onClick={approve}
          >
            {step === "feedback" && !confirm
              ? "Review selected (" + selection.length + ")"
              : preview.mergeParent
                ? "Approve merge commit"
                : actions[step]}
          </Button>
        )}
      </div>
    </Modal>
  );
}
