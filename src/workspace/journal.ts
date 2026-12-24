import type { DatabaseSync } from "node:sqlite";
import type { Audience } from "./model";

export function journal(db: DatabaseSync) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS workspace (owner TEXT, name TEXT, value TEXT NOT NULL, PRIMARY KEY(owner,name))",
  );
  const list = db.prepare("SELECT name,value FROM workspace WHERE owner=?"),
    upsert = db.prepare("INSERT OR REPLACE INTO workspace VALUES(?,?,?)"),
    remove = db.prepare("DELETE FROM workspace WHERE owner=? AND name=?");
  const id = (o: Audience) => JSON.stringify([o.provider, o.account]);
  return {
    read(owner: Audience) {
      return Object.fromEntries(
        list.all(id(owner)).map((r) => [String(r.name), String(r.value)]),
      );
    },
    save(owner: Audience, name: string, value: string | null) {
      if (typeof name !== "string" || name.length > 512) return;
      if (value === null) remove.run(id(owner), name);
      else if (typeof value === "string" && value.length <= 1024 * 1024)
        upsert.run(id(owner), name, value);
    },
  };
}
