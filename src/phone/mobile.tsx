import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Monitor,
  ShieldCheck,
  Square,
  GitPullRequest,
  CheckCircle2,
} from "lucide-react";
import type { PlanOffer, MobileState } from "./types";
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
function App() {
  const [state, set] = useState<MobileState>(),
    [error, warn] = useState(""),
    [selected, select] = useState(""),
    [busy, wait] = useState(false),
    [notice, notify] = useState("");
  useEffect(() => {
    let timer: number;
    async function poll() {
      try {
        if (!token) {
          if (!invite) {
            warn("Scan a new code from Phone control on your desktop.");
            return;
          }
          token = (await post("pair", { invite })).token;
        }
        const data = await post("state");
        set(data);
        warn("");
      } catch (e) {
        set(undefined);
        select("");
        if (e instanceof Error && e.message.startsWith("Pairing")) {
          warn(e.message);
          return;
        }
        warn(
          "Desktop unavailable. Check your network or pair again if access ended.",
        );
      }
      timer = window.setTimeout(poll, 2000);
    }
    void poll();
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => notify(""), 4500);
    return () => clearTimeout(timer);
  }, [notice]);
  const tasks = state && "tasks" in state ? state.tasks : undefined;
  async function stop(run: string) {
    wait(true);
    try {
      await post("stop", { run });
      notify("Stop requested.");
    } catch (e) {
      notify(
        e instanceof Error && e.message.startsWith("This run")
          ? e.message
          : "Could not confirm the stop. Check your desktop.",
      );
    } finally {
      wait(false);
      select("");
    }
  }
  return (
    <main>
      <header>
        <Monitor />
        Cheesesauce<span>{tasks ? "Live" : error ? "Offline" : "Pairing"}</span>
      </header>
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
          <h1>Desktop activity</h1>
          <p>
            {state.tasks.filter((t) => t.active).length} running · Connected
            until{" "}
            {new Date(state.expires).toLocaleTimeString([], {
              hour: "numeric",
              minute: "2-digit",
            })}
          </p>
          {state.offer && (
            <Approval offer={state.offer} key={state.offer.key} />
          )}
          {notice && (
            <button className="notice" onClick={() => notify("")}>
              {notice} ×
            </button>
          )}
          {!state.tasks.length && (
            <section>
              Nothing running yet. Tasks will appear here as you work on your
              desktop.
            </section>
          )}
          {state.tasks.map((t, i) => (
            <article key={t.run ?? i}>
              <div className="status">
                {t.active && <i />}
                {t.status}
              </div>
              <h2>{t.title}</h2>
              <div className="checks">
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
              </div>
              {t.run &&
                (selected === t.run ? (
                  <>
                    <p>Stop this run? Local edits will remain.</p>
                    <div className="actions">
                      <button disabled={busy} onClick={() => select("")}>
                        Cancel
                      </button>
                      <button
                        className="stop"
                        disabled={busy}
                        onClick={() => stop(t.run!)}
                      >
                        Confirm stop
                      </button>
                    </div>
                  </>
                ) : (
                  <button
                    onClick={() => {
                      select(t.run!);
                      notify("");
                    }}
                  >
                    <Square />
                    Stop run
                  </button>
                ))}
            </article>
          ))}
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
