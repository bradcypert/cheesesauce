import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import type { Task, TaskBridge } from "../tasks/types";
import { message } from "../issues/components";
export function CIStatus({
  task: t,
  act,
  disabled,
}: {
  task: Task;
  act: TaskBridge["act"];
  disabled: boolean;
}) {
  const [busy, wait] = useState(false),
    [error, warn] = useState("");
  const ci = t.delivery!.ci!;
  async function refresh() {
    if (busy || disabled) return;
    wait(true);
    warn("");
    try {
      await act({
        type: "trackCI",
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
  useEffect(() => {
    if (
      disabled ||
      busy ||
      error ||
      ci.state === "moved" ||
      ["merged", "closed"].includes(t.delivery?.lifecycle?.stage ?? "")
    )
      return;
    const interval = ["running", "waiting"].includes(ci.state) ? 30000 : 120000;
    const timer = setTimeout(
      () => {
        if (!document.hidden) void refresh();
      },
      Math.max(1000, ci.checked + interval - Date.now()),
    );
    function resume() {
      if (!document.hidden && Date.now() - ci.checked > interval)
        void refresh();
    }
    document.addEventListener("visibilitychange", resume);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [
    disabled,
    busy,
    error,
    ci.checked,
    t.id,
    t.review!.serial,
    t.delivery?.lifecycle?.stage,
  ]);
  const label = {
    unknown: "CI unavailable or incomplete",
    waiting: "Waiting for CI",
    running: ci.running + " checks running",
    passed: ci.passed + " passed",
    failed:
      "Failed · " +
      ci.failed?.slice(0, 2).join(", ") +
      (ci.failed && ci.failed.length > 2 ? " +" + (ci.failed.length - 2) : ""),
    moved: "PR moved · compare new commits",
  }[ci.state];
  return (
    <div className="i-line a-ci" role="status">
      <code>{ci.head.slice(0, 10)}</code>
      <strong className={ci.state}>{label}</strong>
      {!!ci.unanswered && <span>{ci.unanswered} unanswered</span>}
      <span className="spacer" />
      <small>
        {error || "Checked " + new Date(ci.checked).toLocaleString()}
      </small>
      <button disabled={disabled || busy} onClick={refresh}>
        <RefreshCw className={busy ? "spin" : ""} />
        Refresh CI
      </button>
    </div>
  );
}
