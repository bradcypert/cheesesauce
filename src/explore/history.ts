import type { Message } from "../shared";

// The caller supplies only messages for this snapshot, including the new prompt.
export function snapshotHistory(messages: Message[]) {
  return messages
    .filter((m) => m.role !== "notice")
    .slice(-12)
    .map((m) => ({
      role: m.role,
      text: m === messages.at(-1) ? m.text : m.text.slice(-6000),
    }));
}
