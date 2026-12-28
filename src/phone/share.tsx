import { Note } from "../design/Controls";
import { useEffect, useState } from "react";
import { Smartphone } from "lucide-react";
import type { Task } from "../tasks/types";
import type { PhoneState, PhoneAction } from "./types";
import { message } from "../issues/components";
export function SharePlan({ task }: { task: Task }) {
  const [session, set] = useState<PhoneState["session"]>(),
    [error, warn] = useState("");
  async function act(a: PhoneAction) {
    try {
      set((await window.desktop.phone(a)).session);
    } catch (e) {
      warn(message(e));
    }
  }
  useEffect(() => {
    void act({ type: "state" });
  }, []);
  useEffect(() => {
    if (!session?.offer) return;
    const interval = setInterval(() => void act({ type: "state" }), 2000);
    return () => clearInterval(interval);
  }, [session?.offer?.key]);
  if (!session?.connected) return null;
  const offer = session.offer;
  return (
    <div className="t-share">
      {offer ? (
        <>
          <p>
            Waiting for phone approval of “{offer.title}” until{" "}
            {new Date(offer.expires).toLocaleTimeString()}. Closing this dialog
            keeps the request active.
          </p>
          <button onClick={() => act({ type: "withdraw", key: offer.key })}>
            Withdraw request
          </button>
        </>
      ) : (
        <>
          <p>
            Share this plan, file names, base and commands with your paired
            phone for one-time approval within five minutes.
          </p>
          <button
            onClick={() =>
              act({ type: "offer", id: task.id, version: task.version })
            }
          >
            <Smartphone />
            Send plan to phone
          </button>
        </>
      )}
      {error && <Note tone="danger">{error}</Note>}
    </div>
  );
}
