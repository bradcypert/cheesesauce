import { createContext, useContext, useState, type ReactNode } from "react";
import {
  HardDrive,
  RefreshCw,
  FolderOpen,
  Archive,
  ArrowRight,
} from "lucide-react";
import { Button, Modal, Note, Status } from "../design/Controls";
import { message } from "../issues/components";
import { useLibrary } from "../memory/view";
import type { Task, TaskBridge } from "../tasks/types";
import { belongsTo } from "../workspace/projects";
import { size, type Folder, type Inventory, type Outcome } from "./model";

const Context = createContext<(project?: string) => void>(() => {});
export function StorageButton({
  project,
  close,
}: {
  project?: string;
  close?: () => void;
}) {
  const show = useContext(Context);
  return (
    <button
      className="mem-button"
      onClick={() => {
        close?.();
        show(project);
      }}
    >
      <HardDrive /> Storage
    </button>
  );
}
type Props = {
  tasks: Task[];
  act: TaskBridge["act"];
  open: (id: string) => void;
  children: ReactNode;
};
type Report = {
  accountKey: string;
  name: string;
  project?: string;
  inventory?: Inventory;
  error?: string;
  loading?: boolean;
  ids?: string[];
};
export function StorageProvider({ tasks, act, open, children }: Props) {
  const { projects, owner } = useLibrary();
  const accountKey = JSON.stringify([owner.provider, owner.account]);
  const [report, set] = useState<Report>();
  async function scan(project?: string) {
    const p = projects.find((p) => p.id === project);
    const info: Report = {
      accountKey,
      project,
      name: p?.name ?? "All projects",
      ids: project
        ? tasks.filter((t) => p && belongsTo(p, t)).map((t) => t.id)
        : undefined,
      loading: true,
    };
    set(info);
    try {
      const { inventory } = await act({
        type: "storage",
        owner,
        ids: info.ids,
      });
      set((old) =>
        old === info ? { ...info, inventory, loading: false } : old,
      );
    } catch (e) {
      set((old) =>
        old === info ? { ...info, error: message(e), loading: false } : old,
      );
    }
  }
  return (
    <Context.Provider value={scan}>
      {children}
      {report && report.accountKey === accountKey && (
        <Modal title="Storage" className="storage" close={() => set(undefined)}>
          {report.loading ? (
            <div className="i-pad">
              <Status tone="muted" busy>
                Measuring task worktrees…
              </Status>
            </div>
          ) : report.inventory ? (
            <InventoryView
              key={report.inventory.token}
              inventory={report.inventory}
              tasks={tasks}
              act={act}
              open={(id) => {
                set(undefined);
                open(id);
              }}
              name={report.name}
              refresh={() => void scan(report.project)}
            />
          ) : (
            <Note tone="danger">{report.error}</Note>
          )}
        </Modal>
      )}
    </Context.Provider>
  );
}
type Action = "archive" | "release";
function InventoryView({
  inventory: { token, folders },
  tasks,
  act,
  open,
  name,
  refresh,
}: Omit<Props, "children"> & {
  inventory: Inventory;
  name: string;
  refresh: () => void;
}) {
  const { owner } = useLibrary();
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const [selection, select] = useState<Record<string, Action>>(() =>
    Object.fromEntries(
      folders
        .filter((f) => f.suggested)
        .map((f) => [f.key, "release" as const]),
    ),
  );
  const [confirm, preview] = useState(false),
    [busy, wait] = useState(false),
    [error, warn] = useState(""),
    [results, report] = useState<Outcome[]>();
  const [q, search] = useState("");
  const selected = folders.filter((f) => selection[f.key]);
  const sum = (rows: Folder[]) => rows.reduce((s, f) => s + (f.bytes ?? 0), 0);
  const total = sum(folders),
    eligible = sum(folders.filter((f) => !f.keep && !f.blocked)),
    unknown = folders.filter((f) => f.bytes === undefined).length;
  const release = selected.filter((f) => selection[f.key] === "release");
  const rows = confirm
    ? selected
    : folders.filter((f) =>
        [byId.get(f.id)?.issue.title, f.path, f.branch, byId.get(f.id)?.root]
          .join(" ")
          .toLowerCase()
          .includes(q.trim().toLowerCase()),
      );
  function choose(key: string, value: Action | "") {
    select((old) => {
      const next = { ...old };
      if (value) next[key] = value;
      else delete next[key];
      return next;
    });
  }
  async function apply() {
    wait(true);
    warn("");
    try {
      const { outcomes } = await act({
        type: "cleanup",
        token,
        owner,
        items: selected.map(({ key }) => ({
          key,
          release: selection[key] === "release",
        })),
      });
      report(outcomes);
    } catch (e) {
      warn(message(e));
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <div className="storage-head">
        <div className="i-line">
          <strong>{name}</strong>
          <div className="spacer" />
          <button onClick={refresh} disabled={busy}>
            <RefreshCw /> Scan again
          </button>
        </div>
        {confirm ? (
          <>
            <h2>
              {results
                ? "Cleanup results"
                : "Review " +
                  selected.length +
                  " selected " +
                  (selected.length === 1 ? "task" : "tasks")}
            </h2>
            {!results && (
              <p>
                Archive the selected tasks and remove {release.length}{" "}
                {release.length === 1 ? "worktree" : "worktrees"}. Local
                branches, commits and saved reviews stay available. Changed
                folders will be skipped. Close other editors and stop external
                builds in these folders before proceeding.
              </p>
            )}
          </>
        ) : (
          <>
            <div className="storage-totals">
              <span>
                <b>{size(total)}</b> measured
              </span>
              <span>
                <b>{size(eligible)}</b> eligible
              </span>
            </div>
            <div className="storage-meter" aria-hidden="true">
              <div
                style={{ width: (total ? (eligible / total) * 100 : 0) + "%" }}
              />
            </div>
            <p>
              Estimated private file sizes exclude shared Git objects, shared
              caches and linked files. {unknown > 0 && unknown + " unmeasured."}
            </p>
            <div className="i-line">
              <input
                aria-label="Filter worktrees"
                placeholder="Filter by task, branch or folder"
                value={q}
                onChange={(e) => search(e.target.value)}
              />
              <button onClick={() => select({})} disabled={!selected.length}>
                Clear selection
              </button>
            </div>
          </>
        )}
      </div>
      <div className="i-scroll storage-rows" key={String(confirm) + !!results}>
        {!rows.length && (
          <p>
            {q ? "No matching worktrees." : "No task worktrees in this view."}
          </p>
        )}
        {rows.map((f) => {
          const t = byId.get(f.id);
          if (!t) return null;
          const action = selection[f.key],
            result = results?.find((r) => r.key === f.key);
          const title = t.issue.title;
          return (
            <article key={f.key} data-selected={!!action}>
              <div className="storage-title">
                <strong>{title}</strong>
                <code>{size(f.bytes)}</code>
              </div>
              <small>
                {f.attempt
                  ? "Saved attempt"
                  : f.previous
                    ? "Earlier feature revision"
                    : t.archived
                      ? "Archived"
                      : t.routine
                        ? "Routine"
                        : t.delivery?.pull
                          ? "PR #" + t.delivery.pull.number
                          : "Task"}{" "}
                · {new Date(f.used).toLocaleDateString()} · {f.branch} ·{" "}
                {f.previous
                  ? "Tree " + f.tree?.slice(0, 10)
                  : (f.head?.slice(0, 10) ?? f.tree?.slice(0, 10))}
              </small>
              <code className="storage-path">{f.path}</code>
              {result ? (
                <Status tone={result.done ? "success" : "attention"}>
                  {result.message}
                </Status>
              ) : confirm ? (
                <Status tone={action === "release" ? "attention" : "muted"}>
                  {action === "release"
                    ? "Remove worktree · Keep branch and history"
                    : "Archive only · Keep files"}
                </Status>
              ) : (
                <>
                  <p>
                    {f.blocked ??
                      f.keep ??
                      (f.suggested
                        ? "Suggested · Clean and recoverable from the retained branch."
                        : "Clean worktree. Review before removing.")}
                  </p>
                  <div className="i-line">
                    {!f.blocked && (!t.archived || !f.keep) && (
                      <select
                        aria-label={"Action for " + title}
                        value={action ?? ""}
                        onChange={(e) =>
                          choose(f.key, e.target.value as Action | "")
                        }
                      >
                        <option value="">Leave unchanged</option>
                        {!t.archived && (
                          <option value="archive">
                            Archive and keep files
                          </option>
                        )}
                        {!f.keep && (
                          <option value="release">
                            {t.archived
                              ? "Free space"
                              : "Archive and free space"}
                          </option>
                        )}
                      </select>
                    )}
                    <div className="spacer" />
                    {f.open && (
                      <button
                        onClick={() =>
                          void act({
                            type: "showFolder",
                            id: t.id,
                            key: f.key,
                          }).catch((e) => warn(message(e)))
                        }
                      >
                        <FolderOpen />
                        Open folder
                      </button>
                    )}
                    {f.dependent && (
                      <button onClick={() => open(f.dependent!)}>
                        Dependent task
                      </button>
                    )}
                    <button onClick={() => open(t.id)}>
                      {t.archived ? (
                        <>
                          <Archive />
                          Saved review
                        </>
                      ) : (
                        "Open task"
                      )}
                      <ArrowRight />
                    </button>
                  </div>
                </>
              )}
            </article>
          );
        })}
      </div>
      {error && <Note tone="danger">{error}</Note>}
      <div className="storage-foot i-line">
        {results ? (
          <strong role="status">
            {results.filter((r) => r.done).length} completed ·{" "}
            {results.filter((r) => !r.done).length} skipped
          </strong>
        ) : (
          <strong>
            {selected.length} selected · {size(sum(release))} estimated savings
          </strong>
        )}
        <div className="spacer" />
        {!confirm ? (
          <Button disabled={!selected.length} onClick={() => preview(true)}>
            Review selection
          </Button>
        ) : results ? (
          <Button onClick={refresh}>View storage</Button>
        ) : (
          <>
            <Button disabled={busy} kind="quiet" onClick={() => preview(false)}>
              Back
            </Button>
            <Button busy={busy} onClick={apply}>
              {release.length ? "Approve cleanup" : "Approve archive"}
            </Button>
          </>
        )}
      </div>
    </>
  );
}
