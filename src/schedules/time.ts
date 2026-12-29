export type Start = { at: number; zone: string };
export type Calendar = { days: number[]; time: string; zone: string };
export type Occurrence = { at: number; skipped?: boolean };
export function when({ at, zone }: Start) {
  return (
    new Date(at).toLocaleString(undefined, {
      timeZone: zone,
      dateStyle: "medium",
      timeStyle: "short",
    }) +
    " · " +
    zone
  );
}
export function future(start: Start, now: number) {
  if (
    !Number.isSafeInteger(start?.at) ||
    start.at <= now ||
    start.at > 253402214400000 ||
    typeof start.zone !== "string"
  )
    throw Error("Choose a future date and time.");
  when(start);
  return { at: start.at, zone: start.zone };
}
const day = 86400000;
// Encode local calendar fields as UTC for arithmetic, independent of the host zone.
export function calendar({ days, time, zone }: Calendar) {
  if (
    !Array.isArray(days) ||
    !days.length ||
    days.length > 7 ||
    days.some((d) => !Number.isInteger(d) || d < 0 || d > 6) ||
    typeof time !== "string" ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) ||
    typeof zone !== "string" ||
    !zone.trim()
  )
    throw Error("Choose a time, time zone and at least one day.");
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  function wall(at: number) {
    const parts = Object.fromEntries(
      fmt.formatToParts(at).map((x) => [x.type, Number(x.value)]),
    );
    return Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
    );
  }
  const [h, m] = time.split(":").map(Number);
  return (after: number): Occurrence => {
    const midnight = Math.floor(wall(after) / day) * day;
    for (let i = 0; i <= 8; i++) {
      const target = midnight + i * day + (h * 60 + m) * 60000;
      if (!days.includes(new Date(target).getUTCDay())) continue;
      // Try offsets on both sides of a transition. A fold has two matches
      // (choose only the first), a gap has none (record it as missed).
      const candidates = [target - day, target + day]
        .map((at) => target - (wall(at) - at))
        .sort((a, b) => a - b);
      const match = candidates.find((at) => wall(at) === target);
      const at = match ?? candidates[1];
      if (at > after)
        return match === undefined ? { at, skipped: true } : { at };
    }
    throw Error("Could not find the next run.");
  };
}
