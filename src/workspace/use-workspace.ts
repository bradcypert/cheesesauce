import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  combine,
  localItems,
  type SourceResult,
  type Incoming,
  type Audience,
  type Item,
} from "./model";
import { memory } from "./memory";
import type { Snapshot } from "../shared";
import type { Task } from "../tasks/types";

export function useWorkspace(
  owner: Audience,
  home: boolean,
  state: Snapshot,
  tasks: Task[],
) {
  const book = useMemo(() => memory(owner), [owner]);
  const [sources, setSources] = useState<SourceResult[]>([]),
    [busy, wait] = useState(false),
    [error, warn] = useState("");
  const [seen, mark] = useState<Record<string, string>>({}),
    [last, resume] = useState<string>();
  const [preview, inspect] = useState<string>(),
    [search, find] = useState(false);
  const sequence = useRef(0);
  useLayoutEffect(() => {
    setSources([]);
    mark(book.get("seen", {}));
    resume(book.get("continue", ""));
    warn("");
    wait(false);
    inspect(undefined);
    find(false);
    return () => {
      sequence.current++;
    };
  }, [book]);
  function invalidate() {
    sequence.current++;
    setSources([]);
    wait(false);
    inspect(undefined);
  }
  async function refresh(force = true) {
    const id = ++sequence.current;
    wait(true);
    if (force) warn("");
    try {
      const results = await window.desktop.workspace.discover(
        owner,
        force,
        book.get("teams", false),
      );
      if (id === sequence.current) setSources(results);
    } catch {
      if (id === sequence.current)
        warn("Could not refresh this workspace. Reconnect and try again.");
    } finally {
      if (id === sequence.current) wait(false);
    }
  }
  useEffect(() => {
    if ((home || search) && owner.provider) void refresh(false);
  }, [home, search, owner]);
  function worked(id: string) {
    book.put("continue", id);
    resume(id);
  }
  function ack(r: Incoming) {
    const next = { ...seen };
    if (next[r.id] === r.version) delete next[r.id];
    else next[r.id] = r.version;
    book.put("seen", next);
    mark(next);
  }
  function external(r: Incoming) {
    void window.desktop.workspace
      .open(owner, r.id)
      .catch(() =>
        warn(
          "This request is no longer available. Refresh and check your connection.",
        ),
      );
  }
  const base = useMemo(
    () => localItems(tasks, state.sessions, state.running),
    [tasks, state.sessions, state.running],
  );
  const items = combine(
    base,
    tasks,
    sources.flatMap((s) => s.rows),
    seen,
  );
  for (const item of items) {
    if (item.group === "Recent")
      item.updated = book.get("visit:" + item.id, item.updated);
    if (
      item.view?.kind === "task" &&
      book.getItem("unfinished:" + item.view.id)
    )
      item.reason += " · Unsent comment";
    if (
      item.view?.kind === "session" &&
      book.getItem("compose:" + item.view.id)
    )
      item.reason += " · Unsent message";
  }
  items.sort((a, b) => b.updated - a.updated);
  return {
    book,
    items,
    worked,
    find,
    search,
    warn,
    invalidate,
    inspect,
    count: items.filter((i) => i.group === "Incoming" && !i.source?.team)
      .length,
    props: {
      sources,
      busy,
      error,
      refresh: () => refresh(true),
      changeTeams: (enabled: boolean) => {
        book.put("teams", enabled);
        void refresh(false);
      },
      book,
      seen,
      ack,
      external,
      last,
      preview: items.find((i: Item) => i.id === preview),
      close: () => inspect(undefined),
    },
  };
}
