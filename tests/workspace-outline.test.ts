import { test } from "node:test";
import assert from "node:assert/strict";
import { outline } from "../src/workspace/outline";
import type { Item } from "../src/workspace/model";

const row = (
  id: string,
  priority: number,
  updated: number,
  group: Item["group"] = "Needs you",
): Item => ({
  id,
  group,
  priority,
  updated,
  title: id,
  action: "Review",
  keywords: "",
  reason: "Ready",
  icon: "diff",
  project: "Orbit",
  projectId: "orbit",
});

test("resume moves within its priority without burying a blocker or duplicating pinned work", () => {
  const items = [
    row("earlier", 3, 10),
    row("resume", 3, 2),
    row("failed", 1, 9),
    row("last", 3, 11),
    row("recent", 5, 12, "Recent"),
  ];
  const result = outline(items, ["gone", "recent", "last"], [], "resume");
  assert.deepEqual(
    result.map((g) => [g.name, g.list.map((i) => i.id)]),
    [
      ["Pinned", ["recent", "last"]],
      ["Needs you", ["failed", "resume", "earlier"]],
    ],
  );
  assert.deepEqual(
    items.map((i) => i.id),
    ["earlier", "resume", "failed", "last", "recent"],
  );
});

test("a folded group still has an accurate count and leaves other groups navigable", () => {
  const items = [row("a", 1, 3), row("b", 2, 5), row("c", 3, 7, "Queued")];
  const result = outline(items, [], ["Needs you", "Running"]);
  assert.deepEqual(
    result.map((g) => [g.name, g.list.length, g.folded]),
    [
      ["Needs you", 2, true],
      ["Queued", 1, false],
    ],
  );
  assert.deepEqual(outline([], ["stale"], ["Pinned"]), []);
});
