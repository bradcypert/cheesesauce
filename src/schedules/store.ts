import type { DatabaseSync } from "node:sqlite";
import type { TaskStore } from "../tasks/service";

// The unique occurrence key prevents two wake/dispatch paths from committing
// different tasks for the same deadline, even if the saved cursor is stale.
export function routineStore(
  db: DatabaseSync,
): Required<Pick<TaskStore, "routines" | "saveRoutine">> {
  const set = db.prepare("INSERT OR REPLACE INTO state(key,data) VALUES(?,?)");
  return {
    routines: () =>
      db
        .prepare("SELECT data FROM state WHERE key LIKE 'routine:%'")
        .all()
        .map((r) => JSON.parse(String(r.data))),
    saveRoutine(id, r, task) {
      const key = "routine:" + id;
      if (!r) {
        db.prepare("DELETE FROM state WHERE key=?").run(key);
        return;
      }
      db.exec("BEGIN IMMEDIATE");
      try {
        set.run(key, JSON.stringify(r));
        if (task) {
          const x = task.routine!;
          db.prepare("INSERT INTO state(key,data) VALUES(?,?)").run(
            [
              "occurrence",
              id,
              x.revision,
              x.at,
              x.manual ? "manual" : "due",
            ].join(":"),
            JSON.stringify(task.id),
          );
          set.run("task:" + task.id, JSON.stringify(task));
        }
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
}
