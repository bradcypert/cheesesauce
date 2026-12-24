import { randomUUID } from "node:crypto";
const ids = new WeakMap<AbortController, string>();
export function runId(control?: AbortController) {
  if (!control || control.signal.aborted) return;
  let id = ids.get(control);
  if (!id) {
    id = randomUUID();
    ids.set(control, id);
  }
  return id;
}
export function interrupt(control: AbortController | undefined, id: string) {
  if (!control || !id || runId(control) !== id) return false;
  control.abort();
  return true;
}
