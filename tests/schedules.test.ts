import { test } from "node:test";
import assert from "node:assert/strict";
import { calendar, future } from "../src/schedules/time";
import { DatabaseSync } from "node:sqlite";
import { routineStore } from "../src/schedules/store";
import type { Routine } from "../src/schedules/model";
import type { Task } from "../src/tasks/types";

test("named-zone daily schedules skip gaps, fire once at a fold and keep wall time", () => {
  const base = { days: [0, 1, 2, 3, 4, 5, 6], zone: "America/New_York" };
  const spring = calendar({ ...base, time: "02:30" });
  const gap = spring(Date.parse("2026-03-07T07:30Z"));
  assert.ok(gap.skipped);
  assert.deepEqual(spring(gap.at), { at: Date.parse("2026-03-09T06:30Z") });
  const fall = calendar({ ...base, time: "01:30" });
  const first = fall(Date.parse("2026-10-31T05:30Z"));
  assert.equal(first.at, Date.parse("2026-11-01T05:30Z"));
  assert.equal(fall(first.at).at, Date.parse("2026-11-02T06:30Z"));
  assert.throws(() => calendar({ ...base, time: "24:00" }));
  assert.throws(() => future({ at: 1, zone: "UTC" }, 2));
  assert.throws(() => future({ at: 10, zone: "bad" }, 2));
});

test("SQLite commits the cursor and task together and rejects a second claim for the same occurrence", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE state(key TEXT PRIMARY KEY,data TEXT NOT NULL)");
    const store = routineStore(db);
    const r = { id: "daily", revision: 1, next: { at: 20 } } as Routine;
    const t = {
      id: "one",
      routine: { id: r.id, revision: 1, at: 10, manual: false },
    } as Task;
    store.saveRoutine(r.id, r, t);
    assert.throws(
      () =>
        store.saveRoutine(
          r.id,
          { ...r, next: { at: 30 } },
          { ...t, id: "two" },
        ),
      /UNIQUE/,
    );
    assert.deepEqual(store.routines(), [r]);
    assert.deepEqual(
      db
        .prepare("SELECT key FROM state WHERE key LIKE 'task:%'")
        .all()
        .map((row) => row.key),
      ["task:one"],
    );
    store.saveRoutine(r.id);
    assert.equal(store.routines().length, 0);
    assert.ok(db.prepare("SELECT 1 FROM state WHERE key='task:one'").get());
  } finally {
    db.close();
  }
});
