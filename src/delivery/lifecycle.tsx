import { Button, Modal, Note } from "../design/Controls";
import { useState } from "react";
import {
  GitMerge,
  Tag,
  RefreshCw,
  CornerDownRight,
  GitPullRequest,
  ExternalLink,
} from "lucide-react";
import { message } from "../issues/components";
import { milestone, matchesPull } from "./status";
import type { useTasks } from "../tasks/view";
export function Related({ tasks }: { tasks: ReturnType<typeof useTasks> }) {
  const t = tasks.task!;
  const [show, display] = useState(false),
    [busy, wait] = useState(false),
    [error, warn] = useState("");
  const d = !t.archived && t.phase === "review" ? t.delivery : undefined,
    s = d?.lifecycle;
  const related = tasks.list.filter(
    (x) => x.parentId === t.id || x.id === t.parentId,
  );
  if (!related.length && (t.archived || t.phase !== "review")) return null;
  async function run(type: "trackPull" | "openPull" | "openRelease") {
    wait(true);
    warn("");
    try {
      await tasks.act({
        type,
        id: t.id,
        tree: t.revision!.tree,
        serial: t.review!.serial,
      });
    } catch (e) {
      warn(message(e));
    } finally {
      wait(false);
    }
  }
  function follow() {
    display(false);
    tasks.prepare({ parent: t });
  }
  return (
    <>
      <button
        className="d-related"
        onClick={() => {
          if (!d?.pull && !related.length) return follow();
          display(true);
          if (d?.pull && (!s || Date.now() - s.checked > 60000))
            void run("trackPull");
        }}
      >
        {d?.pull ? <GitMerge /> : <CornerDownRight />}
        {d?.pull
          ? s
            ? milestone(s)
            : "Track PR"
          : related.length
            ? "Related tasks"
            : "Report regression"}
        {related.length > 0 && " · " + related.length}
      </button>
      {show && (
        <Modal
          narrow
          title={d?.pull ? "Merge & release" : "Related tasks"}
          close={() => display(false)}
        >
          <div className="i-scroll d-panel">
            {d?.pull && (
              <>
                <div className="d-destination">
                  <code>{d.destination?.repository}</code>
                  <small>
                    {s
                      ? "Checked " + new Date(s.checked).toLocaleString()
                      : "No saved status"}
                  </small>
                </div>
                <div className="d-timeline">
                  <GitPullRequest />
                  <div>
                    <button disabled={busy} onClick={() => run("openPull")}>
                      PR #{d.pull.number} <ExternalLink />
                    </button>
                    <p>
                      {s
                        ? {
                            open: "Ready for review",
                            draft: "Draft",
                            merged: "Merged",
                            closed: "Closed without merging",
                          }[s.stage]
                        : busy
                          ? "Checking pull request…"
                          : "Status unavailable"}{" "}
                      · {d.destination?.base}
                    </p>
                    {s && !matchesPull(t) && s.head === d.pushed && (
                      <Note>
                        This status covers the pushed PR. Your local revision
                        differs.
                      </Note>
                    )}
                    {s && s.head !== d.pushed && (
                      <Note>
                        The PR head differs from the last push recorded here.
                      </Note>
                    )}
                  </div>
                  <GitMerge />
                  <div>
                    <b>
                      {s?.stage === "merged"
                        ? "Merged" + (s.mergedBy ? " by " + s.mergedBy : "")
                        : s?.stage === "closed"
                          ? "Not merged"
                          : "Awaiting merge"}
                    </b>
                    <p>
                      {s?.mergedAt && new Date(s.mergedAt).toLocaleString()}{" "}
                      <code>{s?.mergeSha?.slice(0, 12)}</code>
                    </p>
                  </div>
                  <Tag />
                  <div>
                    {s?.release ? (
                      <>
                        <button
                          disabled={busy}
                          onClick={() => run("openRelease")}
                        >
                          {milestone(s)} <ExternalLink />
                        </button>
                        <p>
                          {new Date(s.release.publishedAt).toLocaleString()} ·
                          Contains the merge
                        </p>
                      </>
                    ) : (
                      <b>
                        {s?.stage !== "merged"
                          ? "No release to check"
                          : s.incomplete
                            ? "Release not verified"
                            : "No matching release yet"}
                      </b>
                    )}
                    {s?.lastVerified && (
                      <p>
                        Last verified {s.lastVerified.tag} on{" "}
                        {new Date(s.lastVerified.checked).toLocaleString()}.
                      </p>
                    )}
                    {s?.incomplete && (
                      <p>
                        Some tags could not be checked. Only the 12 most recent
                        candidates are compared, stable releases first.
                      </p>
                    )}
                  </div>
                </div>
                <button disabled={busy} onClick={() => run("trackPull")}>
                  <RefreshCw />
                  {busy ? "Checking GitHub…" : "Refresh status"}
                </button>
                {error && <Note tone="danger">{error}</Note>}
              </>
            )}
            {related.map((x) => (
              <button
                key={x.id}
                className="d-link"
                onClick={() => tasks.select(x.id)}
              >
                <CornerDownRight />
                <span>
                  {x.id === t.parentId ? "Original task" : "Follow-up"} ·{" "}
                  {x.issue.title}
                </span>
              </button>
            ))}
          </div>
          {!t.archived && t.phase === "review" && (
            <div className="i-line i-bottom">
              <button onClick={() => display(false)}>Done</button>
              <div className="spacer" />
              <Button onClick={follow} disabled={busy}>
                <CornerDownRight />
                Report regression
              </Button>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
