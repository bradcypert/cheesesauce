import { when } from "../schedules/time";
import { RunReport, Stop } from "./RunReport";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Monitor,
  ShieldCheck,
  ChevronRight,
  GitPullRequest,
  CheckCircle2,
} from "lucide-react";
import type {
  PlanOffer,
  MobileState,
  Decision,
  RemoteTask,
  Dashboard,
} from "./types";
const invite = location.hash.slice(1);
history.replaceState(null, "", "/");
let token = "";
async function post(path: string, data: object = {}) {
  const res = await fetch("/" + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(7500),
  });
  if (!res.ok)
    throw Error(
      res.status === 409
        ? "This run already ended."
        : "Pairing expired or revoked. Pair again from the desktop.",
    );
  return res.json();
}
function Approval({ offer }: { offer: PlanOffer }) {
  const [view, show] = useState(false),
    [result, set] = useState("");
  async function decide(action: "approve" | "decline") {
    set("Sending…");
    try {
      await post(action, { key: offer.key });
      set(action === "approve" ? "Approved" : "Declined");
    } catch {
      set("Could not confirm. Check the latest plan on your desktop.");
    }
  }
  return (
    <article className="approval">
      <div className="status">
        Plan v{offer.version} · Expires{" "}
        {new Date(offer.expires).toLocaleTimeString()}
      </div>
      <h2>{offer.title}</h2>
      <p>
        {offer.project} · {offer.model}
      </p>
      {view ? (
        <>
          <pre className="base">
            {offer.base.name}
            {"\n"}
            {offer.base.sha}
          </pre>
          <div className="body">{offer.plan.body}</div>
          <h2>Files in scope</h2>
          <pre>{offer.plan.files.join("\n")}</pre>
          <h2>Local checks</h2>
          <pre>{offer.plan.checks.join("\n") || "No checks"}</pre>
          <p>
            Allow one local pass. Commands can run project code and write
            throughout the new worktree. Network access is disabled. Changes
            stay uncommitted.
          </p>
          {result ? (
            <p role="status">{result}</p>
          ) : (
            <>
              <button className="accept" onClick={() => decide("approve")}>
                Approve &amp; implement
              </button>
              <button onClick={() => decide("decline")}>Decline</button>
            </>
          )}
        </>
      ) : (
        <button onClick={() => show(true)}>Review plan</button>
      )}
    </article>
  );
}
const groups = ["Needs you", "Running", "Recent", "Upcoming"] as const;
function groupOf(row: RemoteTask) {
  return (
    row.activity?.group ??
    (row.active ? "Running" : row.failed ? "Needs you" : "Recent")
  );
}
function Feed({
  state,
  open,
  busy,
  stop,
}: {
  state: Dashboard;
  open: (key: string) => void;
  busy: boolean;
  stop: (run: string) => void;
}) {
  const [filter, choose] = useState<string>();
  return (
    <>
      <h1>Desktop activity</h1>
      <p>
        {state.shared
          ? state.shared + " shared project" + (state.shared === 1 ? "" : "s")
          : "Status only · Share projects in Phone control"}
      </p>
      {state.offer && <Approval offer={state.offer} key={state.offer.key} />}
      <nav aria-label="Filter activity">
        {groups.map((group) => (
          <button
            key={group}
            data-group={group}
            aria-pressed={filter === group}
            onClick={() => choose(filter === group ? undefined : group)}
          >
            <b>{state.tasks.filter((t) => groupOf(t) === group).length}</b>
            {group}
          </button>
        ))}
      </nav>
      {!state.tasks.length && !filter && (
        <section>Tasks will appear here as you work on your desktop.</section>
      )}
      {groups.map((group) => {
        if (filter && filter !== group) return null;
        const rows = state.tasks.filter((t) => groupOf(t) === group);
        if (!rows.length && !filter) return null;
        if (group === "Upcoming")
          rows.sort((a, b) => a.activity!.start!.at - b.activity!.start!.at);
        return (
          <div key={group} data-group={group} className="group">
            <h2>{group}</h2>
            {!rows.length && (
              <p>
                No items here.{" "}
                <button className="back" onClick={() => choose(undefined)}>
                  Show all activity
                </button>
              </p>
            )}
            {rows.map((t, i) => {
              const a = t.activity;
              const label = (
                <span className="label">
                  <span className="status">
                    <i />
                    {t.status}
                  </span>
                  <span className="title">{t.title}</span>
                  {a && (
                    <span className="meta">
                      {a.project} · {a.kind}
                    </span>
                  )}
                  {a?.start && <span className="meta">{when(a.start)}</span>}
                  {a && !a.start && (
                    <span className="meta">
                      Updated{" "}
                      {new Date(a.updated).toLocaleString(undefined, {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </span>
                  )}
                  <span className="checks">
                    {t.pr && (
                      <>
                        <GitPullRequest />#{t.pr}
                      </>
                    )}
                    {!!t.total && (
                      <>
                        <CheckCircle2 />
                        {t.passed}/{t.total} passed{" "}
                        {!!t.failed && "· " + t.failed + " failed"}
                      </>
                    )}
                  </span>
                </span>
              );
              return a ? (
                <button className="row" key={a.key} onClick={() => open(a.key)}>
                  {label}
                  <ChevronRight />
                </button>
              ) : (
                <div className="row" key={t.run ?? i}>
                  {label}
                  {t.run && <Stop run={t.run} stop={stop} busy={busy} />}
                </div>
              );
            })}
          </div>
        );
      })}
    </>
  );
}
function App() {
  const [state, set] = useState<MobileState>(),
    [selected, select] = useState(""),
    [error, warn] = useState(""),
    [notice, notify] = useState(""),
    [last, heard] = useState(""),
    [busy, wait] = useState(false),
    [revision, refresh] = useState(0);
  const sending = useRef(false),
    awaiting = useRef("");
  function open(key: string) {
    select(key);
    notify("");
    window.scrollTo(0, 0);
  }
  useEffect(() => {
    let timer: number,
      closed = false;
    function offline() {
      set(undefined);
      notify("");
      warn(
        "Desktop unavailable. Check your network or pair again if access ended.",
      );
    }
    async function poll() {
      try {
        if (!token) {
          if (!invite) {
            warn("Scan a new code from Phone control on your desktop.");
            return;
          }
          token = (await post("pair", { invite })).token;
        }
        const reconcile = awaiting.current;
        const data: MobileState = await post("state", { selected, reconcile });
        if (closed) return;
        if (!navigator.onLine) offline();
        else if (!sending.current && reconcile === awaiting.current) {
          if ("tasks" in data) {
            if (!reconcile) wait(false);
            if (selected && !data.report) select("");
            if (reconcile && data.receipt) {
              notify(data.receipt);
              if (data.receipt !== "Checking with desktop…") {
                awaiting.current = "";
                wait(false);
              }
            }
          }
          set(data);
          heard(new Date().toLocaleTimeString());
          warn("");
        }
      } catch (e) {
        if (closed) return;
        offline();
        if (e instanceof Error && e.message.startsWith("Pairing")) {
          select("");
          awaiting.current = "";
          token = "";
          warn(e.message);
          return;
        }
      }
      if (!closed) timer = window.setTimeout(poll, 2000);
    }
    window.addEventListener("offline", offline);
    void poll();
    return () => {
      closed = true;
      clearTimeout(timer);
      window.removeEventListener("offline", offline);
    };
  }, [selected, revision]);
  useEffect(() => {
    if (!notice || busy) return;
    const timer = window.setTimeout(() => notify(""), 8000);
    return () => clearTimeout(timer);
  }, [notice, busy]);
  async function submit(d: Decision | { run: string }) {
    if (
      busy ||
      sending.current ||
      awaiting.current ||
      error ||
      !navigator.onLine
    )
      return;
    sending.current = true;
    wait(true);
    notify("Sending…");
    try {
      if ("run" in d) {
        await post("stop", d);
        notify("Stop requested.");
      } else {
        const { receipt } = await post("action", d);
        notify(receipt);
        if (receipt === "Checking with desktop…") awaiting.current = d.ticket;
      }
    } catch {
      if ("ticket" in d) {
        awaiting.current = d.ticket;
        notify("Checking with desktop…");
      } else notify("Could not confirm the stop. Check your desktop.");
    } finally {
      sending.current = false;
      // Wait for a fresh ticket before enabling controls again.
      refresh((n) => n + 1);
    }
  }
  const stop = (run: string) => void submit({ run });
  const data = state && "tasks" in state ? state : undefined;
  const row = data?.tasks.find((t) => t.activity?.key === selected);
  return (
    <main>
      <header>
        <Monitor />
        Cheesesauce<span>{data ? "Live" : error ? "Offline" : "Pairing"}</span>
      </header>
      {last && (
        <div className="sync">
          Last update {last}
          {data &&
            " · Until " +
              new Date(data.expires).toLocaleTimeString([], {
                hour: "numeric",
                minute: "2-digit",
              })}
        </div>
      )}
      {error ? (
        <section role="alert">{error}</section>
      ) : !state ? (
        <p>Connecting to desktop…</p>
      ) : "code" in state ? (
        <section>
          <ShieldCheck />
          <h1>Confirm on desktop</h1>
          <strong>{state.code}</strong>
          <p>
            Check that the numbers match, then choose Allow phone. Keep this tab
            open.
          </p>
        </section>
      ) : (
        <>
          {notice && (
            <div className="notice" role="status">
              {notice}
              <button aria-label="Dismiss" onClick={() => notify("")}>
                ×
              </button>
            </div>
          )}
          {selected ? (
            row && state.report?.key === selected ? (
              <RunReport
                key={selected}
                report={state.report}
                row={row}
                back={() => open("")}
                busy={busy}
                send={submit}
                stop={stop}
              />
            ) : (
              <p>Opening run report…</p>
            )
          ) : (
            <Feed state={state} open={open} busy={busy} stop={stop} />
          )}
          <footer>
            Manage access in Phone control on your desktop. Reloading this tab
            requires a new pairing.
          </footer>
        </>
      )}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
