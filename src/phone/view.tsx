import { Button, Modal, Note } from "../design/Controls";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Smartphone, QrCode, ShieldCheck, Unplug } from "lucide-react";
import { message } from "../issues/components";
import type { PhoneAction, PhoneState } from "./types";
export function PhoneControl() {
  const [state, set] = useState<PhoneState>(),
    [open, show] = useState(false),
    [address, choose] = useState(""),
    [error, warn] = useState(""),
    [busy, wait] = useState(false);
  const seq = useRef(0);
  const s = state?.session;
  async function act(a: PhoneAction) {
    const ticket = ++seq.current;
    if (a.type !== "state") {
      wait(true);
      warn("");
    }
    try {
      const next = await window.desktop.phone(a);
      if (ticket === seq.current) set(next);
    } catch (e) {
      warn(message(e));
    } finally {
      if (a.type !== "state") wait(false);
    }
  }
  useEffect(() => {
    void act({ type: "state" });
  }, [open]);
  useEffect(() => {
    if (!s || busy) return;
    const timer = setInterval(
      () => void act({ type: "state" }),
      s.connected ? 5000 : 1200,
    );
    return () => clearInterval(timer);
  }, [!!s, s?.connected, busy]);
  const selected =
    state?.addresses.find((a) => a.address === address) ?? state?.addresses[0];
  return (
    <>
      <button className="i-draftlink" onClick={() => show(true)}>
        <Smartphone />
        Phone control
        {s && <em>{s.connected ? "Live" : s.code ? "Confirm" : "Pairing"}</em>}
      </button>
      {open &&
        createPortal(
          <Modal
            narrow
            title="Phone control"
            close={busy ? undefined : () => show(false)}
          >
            <div className="i-scroll d-panel phone-panel">
              {!s ? (
                <>
                  <h2>Check in from your phone</h2>
                  <p>
                    See task titles, checks and delivery status. Stop a running
                    task or chat. Choose projects after pairing to share
                    reports, guide runs and resolve missed starts. Plan
                    approvals are separate. Publishing stays on this desktop.
                  </p>
                  <label>
                    Private network
                    <select
                      value={selected?.address ?? ""}
                      onChange={(e) => choose(e.target.value)}
                      disabled={busy}
                    >
                      {state?.addresses.map((a) => (
                        <option key={a.address} value={a.address}>
                          {a.name} · {a.address}
                        </option>
                      ))}
                    </select>
                  </label>
                  <p>
                    {selected?.address === "127.0.0.1"
                      ? "Local preview only. Choose a private network address to connect another device."
                      : "Connect both devices to the same trusted network. Use the address for your Wi-Fi or Ethernet connection."}
                  </p>
                  <p>
                    Generating a QR code opens a temporary HTTPS server for one
                    device. It closes after three minutes if unused.
                  </p>
                </>
              ) : (
                <>
                  {s.connected ? (
                    <>
                      <ShieldCheck className="phone-shield" />
                      <h2>Phone connected</h2>
                      <p>
                        This device can read task status and interrupt work
                        until {new Date(s.expires).toLocaleTimeString()}. Keep
                        the phone tab open. Close the desktop app or revoke
                        access to disconnect.
                      </p>
                      <fieldset className="phone-shares">
                        <legend>Share for this pairing</legend>
                        <p>
                          Include summaries, changed file names, check commands
                          and short failure excerpts. This phone can guide
                          approved runs and run or skip missed starts.
                        </p>
                        {s.projects?.length ? (
                          s.projects.map((p) => (
                            <label key={p.key}>
                              <input
                                type="checkbox"
                                checked={p.shared}
                                disabled={busy}
                                onChange={(e) =>
                                  act({
                                    type: "share",
                                    key: p.key,
                                    shared: e.target.checked,
                                  })
                                }
                              />
                              {p.name}
                              <small>{p.provider}</small>
                            </label>
                          ))
                        ) : (
                          <p>Save a project to share run reports.</p>
                        )}
                      </fieldset>
                    </>
                  ) : s.code ? (
                    <>
                      <h2>Do the numbers match?</h2>
                      <p>
                        Only allow access if your phone shows this same number.
                      </p>
                      <div className="phone-code">{s.code}</div>
                      <p>
                        Access lasts one hour and includes task titles, checks,
                        delivery status and stopping runs. Only plans you
                        explicitly share can be approved.
                      </p>
                    </>
                  ) : (
                    <>
                      <img
                        className="phone-qr"
                        width="190"
                        height="190"
                        alt="One-time pairing code"
                        src={s.qr}
                      />
                      <h2>Scan with your phone</h2>
                      <p>
                        Keep the QR code private. Your browser may warn about
                        the temporary self-signed certificate. Verify the
                        address and SHA-256 fingerprint before connecting. If
                        you can’t verify them, cancel.
                      </p>
                      <code>{s.fingerprint}</code>
                    </>
                  )}
                  {s.offer && (
                    <button
                      onClick={() =>
                        act({ type: "withdraw", key: s.offer!.key })
                      }
                    >
                      Withdraw shared plan v{s.offer.version}
                    </button>
                  )}
                  <p>
                    {s.origin}
                    {!s.connected &&
                      " · Expires " + new Date(s.expires).toLocaleTimeString()}
                  </p>
                </>
              )}
              {error && <Note tone="danger">{error}</Note>}
            </div>
            <div className="i-line i-bottom">
              {s && (
                <Button
                  kind={s.connected ? "danger" : "quiet"}
                  disabled={busy}
                  onClick={() => act({ type: "disable" })}
                >
                  <Unplug />
                  {s.connected ? "Revoke access" : "Cancel pairing"}
                </Button>
              )}
              <div className="spacer" />
              {!s && (
                <Button
                  disabled={busy || !selected}
                  onClick={() =>
                    act({ type: "enable", address: selected!.address })
                  }
                >
                  <QrCode />
                  {busy ? "Starting…" : "Generate QR code"}
                </Button>
              )}
              {s?.request && (
                <Button
                  disabled={busy}
                  onClick={() => act({ type: "allow", request: s.request! })}
                >
                  Allow phone
                </Button>
              )}
              {s?.connected && (
                <Button onClick={() => show(false)}>Done</Button>
              )}
            </div>
          </Modal>,
          document.body,
        )}
    </>
  );
}
