import { routineStore } from "./schedules/store";
import { journal as workspaceJournal } from "./workspace/journal";
import type { IssueStorage } from "./issues/desk";
import { safeStorage } from "electron";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Journal, RecordData } from "./session";

export function storage(dir: string) {
  const db = new DatabaseSync(path.join(dir, "desktop.sqlite"));
  db.exec(
    "CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, data TEXT NOT NULL)",
  );
  const set = db.prepare("INSERT OR REPLACE INTO state VALUES (?,?)");
  const get = (key: string) =>
    db.prepare("SELECT data FROM state WHERE key=?").get(key)?.data as
      string | undefined;
  const journal: Journal = {
    save(s) {
      set.run("session:" + s.id, JSON.stringify(s));
    },
    list() {
      return db
        .prepare("SELECT data FROM state WHERE key LIKE 'session:%'")
        .all()
        .map((r) => JSON.parse(String(r.data)) as RecordData)
        .sort((a, b) => b.updated - a.updated);
    },
  };
  const persistent =
    safeStorage.isEncryptionAvailable() &&
    (process.platform !== "linux" ||
      safeStorage.getSelectedStorageBackend() !== "basic_text");
  function openVault<T extends { host: string }>(
    provider: string,
    defaults: T,
    publicState: (d: T) => unknown,
  ) {
    // Keep the original Codex keys for existing milestone 0 profiles.
    const key = (name: string) =>
      provider === "codex" ? name : provider + ":" + name;
    const encrypted = get(key("credentials"));
    const registrations = get(key("registrations"));
    const host = get(key("host"));
    if (host) defaults.host = host;
    else set.run(key("host"), defaults.host);
    let data = defaults;
    if (persistent && encrypted) {
      try {
        data = JSON.parse(
          safeStorage.decryptString(Buffer.from(encrypted, "base64")),
        );
      } catch {
        throw Error(
          "Unlock your OS keychain and reopen Cheesesauce. Your credentials could not be decrypted.",
        );
      }
    } else if (registrations) {
      data = JSON.parse(registrations);
    }
    return {
      data,
      persistent,
      save() {
        if (persistent)
          set.run(
            key("credentials"),
            safeStorage.encryptString(JSON.stringify(data)).toString("base64"),
          );
        else set.run(key("registrations"), JSON.stringify(publicState(data)));
      },
    };
  }
  const issues: IssueStorage = {
    read() {
      return JSON.parse(get("issues:v1") ?? '{"drafts":[]}');
    },
    write(data) {
      set.run("issues:v1", JSON.stringify(data));
    },
  };
  const tasks: import("./tasks/service").TaskStore = {
    ...routineStore(db),
    // A worktree can itself have been registered as a project in another account.
    projectRoots: () =>
      db
        .prepare("SELECT data FROM state WHERE key LIKE 'projects:%'")
        .all()
        .flatMap((row) =>
          (JSON.parse(String(row.data)) as { root: string }[]).map(
            (p) => p.root,
          ),
        ),
    features: () =>
      db
        .prepare("SELECT data FROM state WHERE key LIKE 'feature:%'")
        .all()
        .map((r) => JSON.parse(String(r.data))),
    saveFeature(f, sharing) {
      if (!sharing) {
        set.run("feature:" + f.id, JSON.stringify(f));
        return;
      }
      db.exec("BEGIN IMMEDIATE");
      try {
        set.run("feature:" + f.id, JSON.stringify(f));
        set.run("sharing:" + f.id, JSON.stringify(sharing));
        // A crash must not resurrect an already converted backlog draft.
        if (f.source.backlog)
          db.prepare(
            "DELETE FROM state WHERE key LIKE 'backlog:%' AND json_extract(data, '$.id')=?",
          ).run(f.id);
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
    resolution: (key, value) => {
      const name = "resolution:" + key;
      if (value !== undefined) set.run(name, JSON.stringify(value));
      const stored = get(name);
      return stored === undefined ? undefined : JSON.parse(stored);
    },
    limit: () => Number(get("coding-limit") ?? 2),
    setLimit: (n) => {
      set.run("coding-limit", String(n));
    },
    list: () =>
      db
        .prepare("SELECT data FROM state WHERE key LIKE 'task:%'")
        .all()
        .map((r) => JSON.parse(String(r.data))),
    save: (t) => set.run("task:" + t.id, JSON.stringify(t)),
  };
  function secret(provider: string) {
    const name = "tracker-key:" + provider;
    let value: string | undefined;
    const stored = get(name);
    if (persistent && stored) {
      try {
        value = safeStorage.decryptString(Buffer.from(stored, "base64"));
      } catch {
        // A locked or replaced keychain must not block unrelated providers.
      }
    }
    return {
      persistent,
      read: () => value,
      write(key: string | null) {
        if (!key) db.prepare("DELETE FROM state WHERE key=?").run(name);
        else if (persistent)
          set.run(name, safeStorage.encryptString(key).toString("base64"));
        value = key ?? undefined;
      },
    };
  }
  return {
    memoryDb: db,
    projects: {
      list(o) {
        const value = get(
          "projects:" + JSON.stringify([o.provider, o.account]),
        );
        return value ? JSON.parse(value) : [];
      },
      write(o, projects) {
        set.run(
          "projects:" + JSON.stringify([o.provider, o.account]),
          JSON.stringify(projects),
        );
      },
    } satisfies import("./projects/service").ProjectStore,
    backlog: {
      read(key: string) {
        const v = get("backlog:" + key);
        return v ? JSON.parse(v) : undefined;
      },
      write(key: string, d?: import("./backlog/model").Draft) {
        if (d) set.run("backlog:" + key, JSON.stringify(d));
        else db.prepare("DELETE FROM state WHERE key=?").run("backlog:" + key);
      },
      sharing(id: string) {
        const v = get("sharing:" + id);
        return v ? JSON.parse(v) : undefined;
      },
    },
    sharing: {
      read(id: string) {
        const value = get("sharing:" + id);
        return value ? JSON.parse(value) : undefined;
      },
      save(id: string, data: import("./features/share-model").RecordData) {
        set.run("sharing:" + id, JSON.stringify(data));
      },
    },
    workspace: workspaceJournal(db),
    journal,
    openVault,
    issues,
    tasks,
    secret,
  };
}
