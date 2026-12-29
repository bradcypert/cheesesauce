import { useState } from "react";
import type { Start } from "./time";
function local(at: number) {
  return new Date(at - new Date(at).getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
export function useStart(at?: number) {
  const [value, set] = useState(() => local(at ?? Date.now() + 3600000));
  const instant = new Date(value).getTime();
  const [zone] = useState(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
  );
  const start: Start | undefined =
    instant > Date.now() && local(instant) === value
      ? { at: instant, zone }
      : undefined;
  return {
    start,
    control: (
      <div className="s-date">
        <label>
          Start time
          <input
            type="datetime-local"
            value={value}
            onChange={(e) => set(e.target.value)}
          />
        </label>
        <small>{start ? zone : "Choose a valid future time in " + zone}</small>
      </div>
    ),
  };
}
