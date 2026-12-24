import type { Audience } from "./model";
// Only the current identity can load or update its small navigation journal.
// File contents, command output and approval dialogs never enter this cache.
export function memory(owner: Audience) {
  return makeMemory(window.desktop.workspace.read(owner), (key, value) =>
    window.desktop.workspace.save(owner, key, value),
  );
}
export function makeMemory(
  initial: Record<string, string>,
  save: (key: string, value: string | null) => void,
) {
  const records = new Map(Object.entries(initial));
  function setItem(key: string, value: string | null) {
    if (value === records.get(key) || (value === null && !records.has(key)))
      return;
    if (value === null) records.delete(key);
    else records.set(key, value);
    save(key, value);
  }
  return {
    getItem: (key: string) => records.get(key) ?? null,
    setItem,
    removeItem: (key: string) => setItem(key, null),
    get<T>(key: string, fallback: T): T {
      try {
        return JSON.parse(records.get(key) ?? "");
      } catch {
        return fallback;
      }
    },
    put(key: string, value: unknown) {
      setItem(key, value == null ? null : JSON.stringify(value));
    },
  };
}
export type Memory = ReturnType<typeof memory>;
