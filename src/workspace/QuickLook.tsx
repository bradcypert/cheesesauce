import { Button, Modal } from "../design/Controls";
import { useLayoutEffect, useRef, useMemo } from "react";
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  GitBranch,
  CheckCircle2,
  CircleDashed,
  CircleAlert,
} from "lucide-react";
import { parsePatch } from "../review/diff";

import { currentChecks, type Task } from "../tasks/types";
import { progress, type Feature } from "../features/model";
import type { Session } from "../shared";
import type { Item, Audience } from "./model";

export type LocalRecords = {
  owner: Audience;
  projectName?: string;
  tasks: Task[];
  sessions: Session[];
  features: Feature[];
};

function Changes({ revision }: { revision: NonNullable<Task["revision"]> }) {
  const files = useMemo(() => parsePatch(revision.patch), [revision.patch]);
  return (
    <>
      <h3>Changes</h3>
      <div className="look-changes">
        {files.slice(0, 8).map((file, n) => (
          <div key={n}>
            <code>{file.path}</code>
            {file.added || file.removed ? (
              <>
                <span>+{file.added}</span>
                <span>−{file.removed}</span>
              </>
            ) : (
              <small>{file.note}</small>
            )}
          </div>
        ))}
        {files.length > 8 && <small>And {files.length - 8} more files</small>}
        {!files.length && <small>{revision.stats || "No changes"}</small>}
      </div>
    </>
  );
}

// Use only records already loaded for this account. Never follow URLs,
// fetch code, expose pending approvals or render a message as active markup.
function Details({ item: i, records }: { item: Item; records: LocalRecords }) {
  const mine = (r: Audience) =>
    r.provider === records.owner.provider &&
    r.account === records.owner.account;
  const t =
    i.view?.kind === "task" &&
    records.tasks.find((t) => t.id === i.view?.id && mine(t));
  const s =
    i.view?.kind === "session" &&
    records.sessions.find((s) => s.id === i.view?.id && mine(s));
  const f =
    i.feature && records.features.find((f) => f.id === i.feature && mine(f));
  const source = i.source;
  if (t) {
    const checks = currentChecks(t);
    const summary =
      t.summary || t.plan.body || t.issue.body || t.messages.at(-1)?.text;
    return (
      <>
        <div className="look-branch">
          <GitBranch />
          {t.base.name} <code>{t.base.sha.slice(0, 8)}</code>
          {!t.local && <b>{t.issue.display}</b>}
        </div>
        {summary && (
          <>
            <h3>
              {t.summary ? "Agent summary" : t.plan.body ? "Plan" : "Request"}
            </h3>
            <p>{excerpt(summary)}</p>
          </>
        )}
        {t.changed && (
          <p>
            The worktree changed. Refresh the review to check the latest result.
          </p>
        )}
        {checks.length > 0 && (
          <>
            <h3>Checks</h3>
            {checks.map((c, n) => (
              <div className={"look-line " + c.status} key={n}>
                {c.status === "passed" ? (
                  <CheckCircle2 />
                ) : c.status === "failed" ? (
                  <CircleAlert />
                ) : (
                  <CircleDashed />
                )}
                <code>{c.command}</code>
                <span>{c.status}</span>
              </div>
            ))}
          </>
        )}
        {t.revision ? (
          <Changes revision={t.revision} />
        ) : (
          !!t.plan.files.length && (
            <>
              <h3>Files in scope</h3>
              <pre>{excerpt(t.plan.files.join("\n"))}</pre>
            </>
          )
        )}
      </>
    );
  }
  if (s)
    return (
      <>
        {s.messages.slice(-3).map((m, n) => (
          <section key={n}>
            <h3>
              {m.role === "user"
                ? "You"
                : m.role === "assistant"
                  ? "Agent"
                  : "Notice"}
            </h3>
            <p>{excerpt(m.text, 700)}</p>
          </section>
        ))}
        {!s.messages.length && <p>No messages yet.</p>}
      </>
    );
  if (f)
    return (
      <>
        <p>{excerpt(f.outcome)}</p>
        <h3>Feature tasks</h3>
        {progress(f, records.tasks.filter(mine)).map((row) => (
          <div
            className={"look-line" + (row.ok ? " passed" : "")}
            key={row.s.key}
          >
            {row.ok ? <CheckCircle2 /> : <CircleDashed />}
            <div>{row.s.title}</div>
            <span>
              {row.stale
                ? "Changed"
                : row.ok
                  ? "Accepted"
                  : row.blocked.length
                    ? "Waiting"
                    : (row.task?.phase ?? "Ready")}
            </span>
          </div>
        ))}
      </>
    );
  return (
    <>
      {source && (
        <div className="look-branch">
          {source.provider} {source.display}
        </div>
      )}
      {source?.details && <p>{excerpt(source.details)}</p>}
      {source?.authored?.failed.map((name) => (
        <div className="look-line failed" key={name}>
          <CircleAlert />
          {name}
        </div>
      ))}
      {i.linked?.map((r) => (
        <section key={r.id}>
          <h3>
            {r.provider} {r.display}
          </h3>
          <p>{r.title}</p>
        </section>
      ))}
      {!source?.details && !i.linked?.length && (
        <p>Open this item for the latest details.</p>
      )}
    </>
  );
}
function excerpt(text: string, max = 1800) {
  return text.length > max ? text.slice(0, max).trimEnd() + "…" : text;
}

export function QuickLook({
  records,
  list,
  index,
  choose,
  open,
  close,
}: {
  records: LocalRecords;
  list: Item[];
  index: number;
  choose: (id: string) => void;
  open: (i: Item) => void;
  close: () => void;
}) {
  const item = list[index];
  const primary = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() =>
      primary.current?.focus({ preventScroll: true }),
    );
    return () => cancelAnimationFrame(frame);
  }, [item.id]);
  return (
    <Modal narrow title="Quick look" close={close}>
      <div
        className="quick-look"
        onKeyDown={(e) => {
          if (e.altKey || e.ctrlKey || e.metaKey) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const next = list[index + (e.key === "ArrowDown" ? 1 : -1)];
            if (next) choose(next.id);
          } else if (e.key === " " && e.target === primary.current) {
            e.preventDefault();
            close();
          }
        }}
      >
        <div className="look-content" key={item.id}>
          <small>
            {records.projectName ?? item.project}
            {item.agent && " · " + item.agent}
          </small>
          <h2>{item.title}</h2>
          <div className="look-status">{item.reason}</div>
          <Details item={item} records={records} />
        </div>
        <footer>
          <button
            aria-label="Previous item"
            title="Previous item (↑)"
            disabled={!index}
            onClick={() => choose(list[index - 1].id)}
          >
            <ChevronUp />
          </button>
          <span aria-live="polite">
            {index + 1} of {list.length}
          </span>
          <button
            aria-label="Next item"
            title="Next item (↓)"
            disabled={index === list.length - 1}
            onClick={() => choose(list[index + 1].id)}
          >
            <ChevronDown />
          </button>
          <Button
            ref={primary}

            onClick={() => open(item)}
          >
            {item.action}
            <ArrowRight />
          </Button>
        </footer>
      </div>
    </Modal>
  );
}
