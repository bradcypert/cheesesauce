import { Button, Modal, Note } from "../design/Controls";
import { CurrentProject, ProjectSelect } from "../projects/view";
import { useContext, useState } from "react";
import {
  BookOpen,
  Check,
  ChevronDown,
  FileCode2,
  FolderGit2,
  GitBranch,
  GitCommitHorizontal,
  ListPlus,
  LoaderCircle,
} from "lucide-react";
import { message } from "../issues/components";
import type { Session } from "../shared";
import type {
  ChangePreview,
  Evidence,
  Owner,
  Preview,
  Reference,
} from "./types";
import { WorkPanel } from "./work";

function Edit({
  change,
  checked,
  toggle,
}: {
  change: ChangePreview;
  checked: boolean;
  toggle: () => void;
}) {
  const [expanded, show] = useState(false);
  const { before, after, path } = change;
  const old = before?.split("\n") ?? [],
    next = after?.split("\n") ?? [];
  let head = 0,
    tail = 0;
  while (head < Math.min(old.length, next.length) && old[head] === next[head])
    head++;
  while (
    tail < Math.min(old.length, next.length) - head &&
    old.at(-1 - tail) === next.at(-1 - tail)
  )
    tail++;
  return (
    <div className="x-change">
      <div className="i-line">
        <label>
          <input type="checkbox" checked={checked} onChange={toggle} />
          {path}
        </label>
        <button
          aria-expanded={expanded}
          aria-label={"Preview " + path}
          onClick={() => show(!expanded)}
        >
          {before === null ? "New" : after === null ? "Deleted" : "Modified"}
          <ChevronDown />
        </button>
      </div>
      {expanded && (
        <pre>
          {head > 0 && (
            <small>
              … {head} unchanged {head === 1 ? "line" : "lines"}
              {"\n"}
            </small>
          )}
          <span className="x-old">
            {old
              .slice(head, old.length - tail)
              .map((l) => "- " + l + "\n")
              .join("")}
          </span>
          <span className="x-new">
            {next
              .slice(head, next.length - tail)
              .map((l) => "+ " + l + "\n")
              .join("")}
          </span>
          {tail > 0 && (
            <small>
              … {tail} unchanged {tail === 1 ? "line" : "lines"}
            </small>
          )}
        </pre>
      )}
    </div>
  );
}
export function RepositoryBar({
  planFeature,
  handoff,
  owner,
  session,
  locked,
  bound,
  refresh,
  openTask,
  openDraft,
}: {
  handoff: import("./work").Handoff;
  planFeature: import("../features/view").Begin;
  owner: Owner;
  session?: Session;
  locked: boolean;
  bound: (id: string) => Promise<void>;
  refresh: (drafts?: boolean) => Promise<void>;
  openTask: (id: string) => void;
  openDraft: (id: string) => Promise<void>;
}) {
  const [preview, set] = useState<Preview>(),
    [selected, pick] = useState<string[]>([]),
    [ref, write] = useState("");
  const [busy, wait] = useState(false),
    [error, warn] = useState(""),
    [work, toggle] = useState(false);
  const context = session?.context;
  const project = useContext(CurrentProject);
  async function load(
    commit?: string,
    project?: { id: string; version: number },
  ) {
    wait(true);
    warn("");
    try {
      const result = await window.desktop.explore(
        owner,
        preview && commit
          ? { type: "preview", ticket: preview.ticket, ref: commit }
          : { type: "choose", project },
      );
      if (result.preview) {
        set(result.preview);
        pick([]);
        write("");
      }
    } catch (e) {
      warn(message(e));
    } finally {
      wait(false);
    }
  }
  async function bind() {
    if (!preview) return;
    wait(true);
    warn("");
    try {
      const { session: id } = await window.desktop.explore(owner, {
        type: "bind",
        ticket: preview.ticket,
        paths: selected,
      });
      if (id) await bound(id);
      set(undefined);
    } catch (e) {
      warn(message(e));
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <div className={"x-bar" + (context ? " attached" : "")}>
        {!context && (
          <ProjectSelect
            compact
            disabled={busy || locked}
            choose={(p) => load(undefined, { id: p.id, version: p.version })}
          />
        )}
        <button
          className="x-repo"
          disabled={locked || busy}
          onClick={() =>
            load(
              undefined,
              !context && project
                ? { id: project.id, version: project.version }
                : undefined,
            )
          }
          title={
            context
              ? "Review repository and local edits"
              : "Ask about code in a local Git repository"
          }
        >
          {busy ? <LoaderCircle className="spin" /> : <FolderGit2 />}
          {context ? (
            <>
              <strong>{context.name}</strong>
              <GitBranch />
              <span>{context.base.name}</span>
              <code>{context.base.sha.slice(0, 8)}</code>
              <span>
                {context.edits.length
                  ? context.edits.length +
                    " local edit" +
                    (context.edits.length === 1 ? "" : "s")
                  : "Commit only"}
              </span>
              <ChevronDown />
            </>
          ) : project ? (
            "Preview " + project.name
          ) : (
            "Add repository"
          )}
        </button>
        {context && session?.messages.some((m) => m.role === "assistant") && (
          <button
            disabled={locked}
            className="x-turn"
            onClick={() => toggle(true)}
          >
            <ListPlus />
            Turn into work
          </button>
        )}
      </div>
      {error && !preview && (
        <div className="error">
          <Note tone="danger">{error}</Note>
        </div>
      )}
      {preview && (
        <Modal
          title="Repository context"
          close={
            busy
              ? undefined
              : () => {
                  set(undefined);
                  warn("");
                }
          }
        >
          <div className="i-scroll i-pad x-body">
            <h2>
              <FolderGit2 />
              {preview.name}
            </h2>
            <p>
              Read-only. The agent can see eligible file names and request text
              from this snapshot. Your selected edits and cited excerpts are
              saved locally.
            </p>
            <h3>Starting commit</h3>
            <div className="i-line">
              <select
                disabled={busy}
                aria-label="Starting branch"
                value={
                  preview.branches.some(
                    (b) =>
                      b.name === preview.base.name &&
                      b.sha === preview.base.sha,
                  )
                    ? "branch:" + preview.base.name
                    : preview.base.sha
                }
                onChange={(e) => load(e.target.value)}
              >
                {!preview.branches.some((b) => b.sha === preview.base.sha) && (
                  <option value={preview.base.sha}>
                    Commit · {preview.base.sha.slice(0, 10)}
                  </option>
                )}
                {preview.branches.map((b) => (
                  <option key={b.name} value={"branch:" + b.name}>
                    {b.name} · {b.sha.slice(0, 10)}
                  </option>
                ))}
              </select>
            </div>
            <form
              className="i-line x-ref"
              onSubmit={(e) => {
                e.preventDefault();
                void load(ref.trim());
              }}
            >
              <input
                aria-label="Commit ID"
                placeholder="Or enter a commit ID"
                value={ref}
                onChange={(e) => write(e.target.value)}
              />
              <button disabled={busy || !ref.trim()}>
                <GitCommitHorizontal />
                Use commit
              </button>
            </form>
            {context && context.base.sha !== preview.base.sha && (
              <Note>
                This session uses {context.base.sha.slice(0, 10)}. Applying this
                preview switches to {preview.base.sha.slice(0, 10)}.
              </Note>
            )}
            {context && (
              <p>
                Earlier answers keep their original sources. Applying a new
                snapshot starts fresh code context for the next question.
              </p>
            )}
            {context && !!context.edits.length && (
              <details>
                <summary>
                  Files in the current selection ({context.edits.length})
                </summary>
                {context.edits.map((name) => (
                  <div key={name}>
                    <code>{name}</code>
                  </div>
                ))}
              </details>
            )}
            <h3>
              Local edits <small>{selected.length} selected</small>
            </h3>
            {!preview.current ? (
              <p>Choose the checked-out commit to include local edits.</p>
            ) : preview.changes.length ? (
              <p>
                Each selected file uses its previewed working copy. Everything
                else stays at the starting commit.
              </p>
            ) : (
              <p>No eligible local edits.</p>
            )}
            {preview.changes.map((c) => (
              <Edit
                key={preview.ticket + c.path}
                change={c}
                checked={selected.includes(c.path)}
                toggle={() =>
                  pick((old) =>
                    old.includes(c.path)
                      ? old.filter((p) => p !== c.path)
                      : [...old, c.path],
                  )
                }
              />
            ))}
            {!!preview.skipped && (
              <p>
                {preview.skipped} changes skipped due to file restrictions or
                preview limits.
              </p>
            )}
            {error && <Note tone="danger">{error}</Note>}
          </div>
          <div className="x-footer">
            <button disabled={busy} onClick={() => load()}>
              Refresh files
            </button>
            <div className="spacer" />
            <Button disabled={busy} onClick={bind}>
              <Check />
              {selected.length ? "Use selected edits" : "Use commit only"}
            </Button>
          </div>
        </Modal>
      )}
      {work && session && (
        <WorkPanel
          planFeature={planFeature}
          handoff={handoff}
          owner={owner}
          session={session}
          close={() => toggle(false)}
          refresh={refresh}
          openTask={openTask}
          openDraft={openDraft}
        />
      )}
    </>
  );
}

export function Sources({ evidence }: { evidence: Evidence }) {
  const [ref, show] = useState<Reference>();
  const { context, read, references, warnings } = evidence;
  return (
    <div className="x-evidence">
      <div className="x-links">
        {references.map((r, i) => (
          <button key={i} onClick={() => show(r)}>
            <FileCode2 />
            {r.path} · L{r.start}
            {r.end !== r.start ? "–" + r.end : ""}
            {r.local && <em>Local edit</em>}
          </button>
        ))}
      </div>
      <details>
        <summary>
          <BookOpen />
          {read.length} {read.length === 1 ? "file" : "files"} read ·{" "}
          {context.base.sha.slice(0, 8)}
          {context.edits.length ? " + " + context.edits.length + " local" : ""}
        </summary>
        {read.map((path) => (
          <div key={path}>
            {path}
            {context.edits.includes(path) ? " (local edit)" : ""}
          </div>
        ))}
      </details>
      {warnings.map((w) => (
        <div className="x-warning" key={w}>
          {w}
        </div>
      ))}
      {ref && (
        <Modal title="Source reference" close={() => show(undefined)}>
          <div className="i-scroll i-pad x-body">
            <h2>
              <FileCode2 />
              {ref.path}
            </h2>
            <p>
              {context.name} · {context.base.name} ·{" "}
              {context.base.sha.slice(0, 10)}
              {ref.local ? " + selected local edit" : ""}
            </p>
            <pre className="x-lines">
              {ref.lines.map((line, i) => {
                const n = ref.first + i;
                return (
                  <span
                    key={n}
                    className={n >= ref.start && n <= ref.end ? "cited" : ""}
                  >
                    <b>{n}</b>
                    {line || " "}
                  </span>
                );
              })}
            </pre>
            <p>
              Saved excerpt from the answer’s snapshot. Later file changes won’t
              move these lines.
            </p>
          </div>
        </Modal>
      )}
    </div>
  );
}
