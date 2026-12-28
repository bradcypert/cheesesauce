import { Button, Note, Progress } from "../design/Controls";
import { useState, useEffect } from "react";
import { PackageCheck, Download, RotateCcw, LoaderCircle } from "lucide-react";
import { message } from "../issues/components";
import { names } from "../projects/model";
import type { Readiness } from "./model";

export function DependencyPanel({
  request,
  cancel,
  lock,
  disabled,
  paused = false,
}: {
  request: (approval?: string) => Promise<{ dependencies?: Readiness }>;
  cancel: (approval?: string) => Promise<unknown>;
  lock: (value: boolean) => void;
  disabled: boolean;
  paused?: boolean;
}) {
  const [report, show] = useState<Readiness>(),
    [busy, wait] = useState(""),
    [error, warn] = useState(""),
    [done, progress] = useState(0);
  useEffect(() => {
    if (report?.approval && busy === "download")
      return window.desktop.downloadProgress(report.approval, progress);
  }, [report, busy]);
  async function run(approval?: string) {
    wait(approval ? "download" : "inspect");
    lock(true);
    warn("");
    progress(0);
    try {
      const result = await request(approval);
      show(result.dependencies);
    } catch (e) {
      show(undefined);
      warn(message(e));
    } finally {
      lock(false);
      wait("");
    }
  }
  const list = report?.downloads ?? [];
  const changed = report?.directories.some((d) => d.changed);
  const blocked = report?.directories.some((d) => d.problem);
  const total = list.reduce((sum, x) => sum + (x.size ?? 0), 0);
  return (
    <section className="dep-panel" aria-label="Dependencies">
      <div className="dep-head">
        <PackageCheck />
        <strong>
          {busy === "inspect"
            ? "Inspecting local files…"
            : !report
              ? "Dependencies"
              : list.length
                ? list.length +
                  " missing " +
                  (list.length === 1 ? "file" : "files")
                : blocked
                  ? "Setup needs attention"
                  : changed
                    ? "Dependency pins changed"
                    : "No downloads needed"}
        </strong>
        <div className="spacer" />
        {busy ? (
          <button onClick={() => void cancel().catch((e) => warn(message(e)))}>
            Cancel
          </button>
        ) : (
          <button disabled={disabled} onClick={() => void run()}>
            {report ? (
              <>
                <RotateCcw /> Refresh
              </>
            ) : (
              "Review dependencies"
            )}
          </button>
        )}
      </div>
      {!report && !busy && (
        <small>
          Inspect selected directories locally before contacting a registry.
        </small>
      )}
      {error && <Note tone="danger">{error}</Note>}
      {report && (
        <>
          <div className="dep-list">
            {report.directories.map((d) => {
              const count = list.filter((f) => f.dirs.includes(d.dir)).length;
              return (
                <div key={d.dir} className="dep-row">
                  <div>
                    <b>{d.dir === "." ? "Repository root" : d.dir}</b> ·{" "}
                    {names[d.manager]}{" "}
                    <small>
                      {d.source}
                      {d.changed ? " · changed since plan approval" : ""}
                    </small>
                  </div>
                  <div>
                    {d.local > 0 && (
                      <span>
                        {d.local} verified
                        {count || d.problem || d.note ? " · " : ""}
                      </span>
                    )}
                    {count
                      ? count + " missing"
                      : d.problem
                        ? "Blocked"
                        : d.note || d.local
                          ? ""
                          : "Available"}
                    {d.note && <small>{d.note}</small>}
                  </div>
                  {d.problem && <div className="dep-error">{d.problem}</div>}
                </div>
              );
            })}
          </div>
          {list.length > 0 && (
            <>
              <small>
                Each registry receives the listed package names and versions. No
                credentials are sent.{" "}
                {total > 0 ? Math.ceil(total / 1024) + " KB known. " : ""}
                {list.some((x) => x.size === undefined) &&
                  "Some sizes are unknown."}
              </small>
              <div className="dep-list">
                {[...new Set(list.map((x) => x.hosts.join(" → ")))].map(
                  (host) => {
                    const group = list.filter(
                      (x) => x.hosts.join(" → ") === host,
                    );
                    return (
                      <details key={host} open={list.length <= 8}>
                        <summary>
                          {host} · {group.length}
                          {group[0].lookup ? " · includes metadata lookup" : ""}
                        </summary>
                        {group.map((x, i) => (
                          <div className="dep-row" key={i}>
                            <div>
                              <b>{x.name}</b> {x.version} · {x.kind}
                              {x.invalid && (
                                <small className="dep-error">
                                  Replace invalid cached file
                                </small>
                              )}
                            </div>
                            <small>
                              {x.dirs.join(", ")}
                              {x.size
                                ? " · " + Math.ceil(x.size / 1024) + " KB"
                                : ""}
                            </small>
                          </div>
                        ))}
                      </details>
                    );
                  },
                )}
              </div>
            </>
          )}
          {report.failure && <Note>{report.failure}</Note>}
          {changed && (
            <small>
              Use the revised dependency files at {report.tree.slice(0, 10)} for
              this task. Affected checks will run again.
            </small>
          )}
          {busy === "download" ? (
            <div role="status" className="dep-head">
              <LoaderCircle /> Verifying files · {done} of {list.length}
              <Progress
                label="Downloads completed"
                value={done}
                total={list.length}
              />
            </div>
          ) : (
            <div className="dep-head">
              {report.approval && (
                <Button
                  disabled={disabled}

                  onClick={() => void run(report.approval)}
                >
                  <Download />
                  {list.length
                    ? changed
                      ? "Approve pins & download once"
                      : "Approve downloads once"
                    : "Use revised pins"}
                </Button>
              )}
              <button
                disabled={disabled}
                onClick={() => {
                  if (report.approval)
                    void cancel(report.approval).catch((e) => warn(message(e)));
                  show(undefined);
                }}
              >
                {report.approval ? "Cancel" : "Dismiss"}
              </button>
            </div>
          )}
          <small>
            {list.length
              ? "Approval only prepares files. No project commands run."
              : blocked
                ? "Resolve the blocked directories or deselect them."
                : paused
                  ? "Resume to retry the paused step."
                  : "Use Try setup to run checks for the selected directory."}
          </small>
        </>
      )}
    </section>
  );
}
