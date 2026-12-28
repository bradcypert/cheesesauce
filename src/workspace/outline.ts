import type { Item } from "./model";

const groups = [
  "Pinned",
  "Needs you",
  "My PRs",
  "Incoming",
  "Running",
  "Queued",
  "Recent",
] as const;
export function outline(
  items: Item[],
  pins: string[],
  collapsed: string[],
  resume?: string,
) {
  const rank = new Map(pins.map((id, n) => [id, n]));
  return groups.flatMap((name) => {
    const list = items.filter(
      (i) => (rank.has(i.id) ? "Pinned" : i.group) === name,
    );
    if (!list.length) return [];
    list.sort((a, b) =>
      name === "Pinned"
        ? rank.get(a.id)! - rank.get(b.id)!
        : a.priority - b.priority ||
          Number(b.id === resume) - Number(a.id === resume) ||
          b.updated - a.updated ||
          a.id.localeCompare(b.id),
    );
    return [{ name, list, folded: collapsed.includes(name) }];
  });
}
