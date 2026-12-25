import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  FileCode2,
  ListTree,
  Plus,
  Search,
  X,
} from "lucide-react";
import { message, Note } from "../issues/components";
import type { Memory } from "../workspace/memory";
import type { Audience } from "../workspace/model";
import type { FileDiff, Point } from "../review/diff";
import type { Side, Source } from "./types";
import { outline, expand, generated, type Unit } from "./outline";
import { Inspect, words, type Read, type Selection } from "./Inspect";

type Props = {
  files: FileDiff[];
  owner: Audience;
  source: Source;
  book: Memory;
  progress: string;
  version: string;
  body: RefObject<HTMLDivElement | null>;
  point?: Point;
  locked?: boolean;
  comment: (file: number, row: number, extend: boolean) => void;
  after: (file: number, row: number, range: boolean) => ReactNode;
  children?: ReactNode;
  panel?: ReactNode;
  include?: (ref: import("./types").ReviewExcerpt) => void;
};
export function Guide({
  files,
  owner,
  source,
  book,
  progress,
  version,
  body,
  point,
  locked,
  comment,
  after,
  children,
  panel,
  include,
}: Props) {
  const [query, search] = useState<string>(),
    [match, choose] = useState(-1);
  const results = useMemo(() => {
    const hits: { file: number; row: number }[] = [];
    if (query) {
      const term = query.toLowerCase();
      for (const [file, f] of files.entries())
        for (const [row, line] of f.rows.entries()) {
          if (line.kind !== "meta" && line.text.toLowerCase().includes(term))
            hits.push({ file, row });
          if (hits.length >= 500) return hits;
        }
    }
    return hits;
  }, [query, files]);
  function find(step: number) {
    if (!results.length) return;
    const index =
      match === -1
        ? step < 0
          ? results.length - 1
          : 0
        : (match + step + results.length) % results.length;
    choose(index);
    const { file, row } = results[index];
    change((old) => new Set(old).add(file));
    requestAnimationFrame(() => {
      const fileBox = document.getElementById(
        "file-" + file,
      ) as HTMLDetailsElement;
      if (fileBox) fileBox.open = true;
      document
        .getElementById("line-" + file + "-" + row)
        ?.scrollIntoView({ block: "center" });
    });
  }
  const units = useMemo(() => outline(files, version), [files, version]);
  const [marked, setMarks] = useState<string[]>(() => book.get(progress, [])),
    [active, setActive] = useState(() => book.get(progress + ":focus", ""));
  const done = new Set(marked),
    count = units.filter((u) => done.has(u.id)).length;
  const [drawer, setDrawer] = useState<boolean>(),
    [byFile, mode] = useState(false),
    [selection, select] = useState<Selection>();
  const [error, warn] = useState(""),
    [whole, setWhole] = useState<Record<number, { side: Side; text: string }>>(
      {},
    ),
    [loading, load] = useState<number>();
  const expansionKey = progress + ":expanded:" + version;
  const [expanded, change] = useState<Set<number>>(
    () =>
      new Set([
        ...book.get<number[]>(expansionKey, []),
        ...(point ? [point.file] : []),
      ]),
  );
  useEffect(() => {
    if (source.kind === "pull") book.put(expansionKey, [...expanded]);
  }, [expanded, expansionKey]);
  const container = useRef<HTMLDivElement>(null);
  const priorScroll = useRef(0);
  function inspect(s: Selection) {
    if (!selection) priorScroll.current = body.current?.scrollTop ?? 0;
    select(s);
    requestAnimationFrame(() => {
      if ((container.current?.clientWidth ?? 0) < 661)
        body.current
          ?.querySelector(".r-line.focus")
          ?.scrollIntoView({ block: "center" });
    });
  }
  function hideInspector() {
    select(undefined);
    requestAnimationFrame(() => {
      if (body.current) body.current.scrollTop = priorScroll.current;
    });
  }
  const read: Read = (req) => window.desktop.reading(owner, { ...req, source });
  useEffect(
    () => () => {
      if (source.kind === "local") void read({ type: "close" }).catch(() => {});
    },
    [version],
  );
  const focus =
    units.find((u) => u.id === active) ??
    units.find((u) => !done.has(u.id)) ??
    units[0];
  const grouped = new Map<number, Unit[]>();
  for (const unit of units) {
    if (!grouped.has(unit.file)) grouped.set(unit.file, []);
    grouped.get(unit.file)!.push(unit);
  }
  function mark(u: Unit) {
    setActive(u.id);
    book.put(progress + ":focus", u.id);
    const next = done.has(u.id)
      ? marked.filter((id) => id !== u.id)
      : [...marked, u.id].slice(-12000);
    setMarks(next);
    book.put(progress, next);
  }
  function jump(file: number, u?: Unit) {
    if (u) {
      setActive(u.id);
      book.put(progress + ":focus", u.id);
    }
    change(new Set(expanded).add(file));
    if ((container.current?.clientWidth ?? 0) < 850) setDrawer(false);
    requestAnimationFrame(() => {
      const box = document.getElementById("file-" + file) as HTMLDetailsElement;
      if (!box) return;
      box.open = true;
      const row =
        u && document.getElementById("line-" + file + "-" + u.rows[0]);
      (row ?? box).scrollIntoView({ block: row ? "center" : "start" });
    });
  }
  function next() {
    const start = units.findIndex((u) => u === focus) + 1;
    const u = [...units.slice(start), ...units.slice(0, start)].find(
      (u) => !done.has(u.id),
    );
    if (u) jump(u.file, u);
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === "f" &&
        !document.querySelector("dialog[open]")
      ) {
        e.preventDefault();
        search("");
        choose(-1);
        return;
      }
      if (
        e.ctrlKey ||
        e.altKey ||
        e.metaKey ||
        document.querySelector("dialog[open]") ||
        (e.target as HTMLElement).closest(
          "textarea,input,select,[contenteditable]",
        )
      )
        return;
      if (e.key === "j") next();
      if (e.key === "c" && focus && !locked) {
        const idx = files.findIndex(
          (f) =>
            (selection?.p.side === "old" ? f.oldPath : f.path) ===
            selection?.p.path,
        );
        const row =
          selection && idx >= 0
            ? files[idx].rows.findIndex(
                (r) => r[selection.p.side] === selection.p.line,
              )
            : -1;
        if (row >= 0) comment(idx, row, false);
        else {
          jump(focus.file, focus);
          comment(focus.file, focus.rows[0], false);
        }
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  useLayoutEffect(() => {
    const el = body.current!;
    el.scrollTop = book.get(progress + ":y:" + version, 0);
  }, [version]);
  async function toggle(i: number) {
    if (whole[i]) {
      const copy = { ...whole };
      delete copy[i];
      setWhole(copy);
      return;
    }
    const f = files[i];
    const side = f.rows.some((r) => r.next) ? "next" : "old";
    load(i);
    warn("");
    try {
      const { text } = await read({
        type: "read",
        side,
        path: side === "old" ? f.oldPath : f.path,
      });
      if (text === undefined) throw Error("Missing source.");
      setWhole((prev) => ({ ...prev, [i]: { side, text } }));
    } catch (e) {
      warn(message(e));
    } finally {
      load(undefined);
    }
  }
  useEffect(() => {
    if (panel) select(undefined);
  }, [!!panel]);
  const shown = drawer ?? (!selection && !panel);
  const sidePanel = selection ? (
    <Inspect
      include={include}
      read={read}
      selection={selection}
      files={files}
      close={hideInspector}
    />
  ) : (
    panel
  );
  return (
    <div className="g-shell" ref={container}>
      <div className="g-bar i-line">
        <button
          title="Toggle change navigator"
          aria-label="Change navigator"
          onClick={() =>
            setDrawer(
              !(
                drawer ??
                ((container.current?.clientWidth ?? 0) >= 850 && shown)
              ),
            )
          }
        >
          <ListTree />
          Changes
        </button>
        <button
          aria-label="Find in diff"
          title="Find in diff · Ctrl/Cmd+F"
          onClick={() => search(query === undefined ? "" : undefined)}
        >
          <Search />
        </button>
        <progress value={count} max={units.length || 1} />
        <small>
          {count} of {units.length} read
        </small>
        <div className="spacer" />
        {focus && (
          <button
            className="g-mark"
            aria-pressed={done.has(focus.id)}
            onClick={() => mark(focus)}
          >
            <Check />
            {done.has(focus.id) ? "Mark unread" : "Mark read"}
          </button>
        )}
        <button
          className="g-next"
          disabled={count === units.length}
          title="Next unread change · J"
          onClick={next}
        >
          Next unread <kbd>J</kbd>
        </button>
      </div>
      {query !== undefined && (
        <div className="g-search i-line">
          <input
            autoFocus
            aria-label="Search both sides of the diff"
            value={query}
            placeholder="Search both sides of the diff"
            onChange={(e) => {
              search(e.target.value);
              choose(-1);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                search(undefined);
              }
              if (e.key === "Enter") {
                e.preventDefault();
                find(e.shiftKey ? -1 : 1);
              }
            }}
          />
          <small>
            {results.length}
            {results.length === 500 ? "+" : ""}{" "}
            {results.length === 1 ? "match" : "matches"}
          </small>
          <button disabled={!results.length} onClick={() => find(-1)}>
            Previous
          </button>
          <button disabled={!results.length} onClick={() => find(1)}>
            Next
          </button>
          <button
            aria-label="Close diff search"
            onClick={() => search(undefined)}
          >
            <X />
          </button>
        </div>
      )}
      <div className="g-columns">
        {shown && (
          <nav
            className={"g-nav" + (drawer ? " g-show" : "")}
            aria-label="Changed files"
          >
            <div className="i-line">
              <button aria-pressed={!byFile} onClick={() => mode(false)}>
                Symbols
              </button>
              <button aria-pressed={byFile} onClick={() => mode(true)}>
                Files · {files.length}
              </button>
              <button
                aria-label="Hide changes"
                onClick={() => setDrawer(false)}
              >
                <X />
              </button>
            </div>
            {files.map((f, file) => (
              <div className="g-group" key={file}>
                <button
                  className="g-path"
                  onClick={() => jump(file, grouped.get(file)?.[0])}
                  title={f.path}
                >
                  <FileCode2 />
                  <span>{f.path}</span>
                </button>
                {!byFile &&
                  grouped.get(file)?.map((u) => (
                    <div
                      className={"g-unit" + (focus === u ? " g-active" : "")}
                      key={u.id}
                    >
                      <button
                        title={done.has(u.id) ? "Mark unread" : "Mark read"}
                        aria-label={
                          (done.has(u.id) ? "Mark unread " : "Mark read ") +
                          u.name
                        }
                        onClick={() => mark(u)}
                      >
                        {done.has(u.id) ? <Check /> : <Circle />}
                      </button>
                      <button onClick={() => jump(file, u)} title={u.name}>
                        {u.test && !u.name.startsWith("Line ") && (
                          <small>test</small>
                        )}
                        <span>{u.name}</span>
                        <ChevronRight />
                      </button>
                    </div>
                  ))}
              </div>
            ))}
            <small>
              J next unread{!locked && " · C comment"}
              <br />
              Select a name to inspect it.
            </small>
          </nav>
        )}
        <div
          className="r-scroll"
          ref={body}
          onScroll={(e) =>
            book.put(progress + ":y:" + version, e.currentTarget.scrollTop)
          }
        >
          {children}
          {error && <Note clear={() => warn("")}>{error}</Note>}
          {files.map((f, i) => {
            const reason = generated(f.path)
              ? "Generated or vendored"
              : f.rows.length > 600 || i >= 20
                ? "Large comparison"
                : "";
            const visible = !reason || expanded.has(i);
            return (
              <details
                className="r-file"
                key={i}
                id={"file-" + i}
                open={visible}
                onToggle={(e) => {
                  if (e.currentTarget.open && !visible)
                    change((prev) => new Set(prev).add(i));
                }}
              >
                <summary>
                  <ChevronDown />
                  <code>
                    {f.oldPath !== f.path ? f.oldPath + " → " : ""}
                    {f.path}
                  </code>
                  <div className="spacer" />
                  {!visible && <small>{reason}</small>}
                  <span className="r-pass">+{f.added}</span>
                  <span className="r-fail">−{f.removed}</span>
                  {visible && f.rows.length > 0 && (
                    <button
                      disabled={loading !== undefined}
                      onClick={(e) => {
                        e.preventDefault();
                        void toggle(i);
                      }}
                    >
                      {loading === i
                        ? "Loading…"
                        : whole[i]
                          ? "Diff only"
                          : "Whole file"}
                    </button>
                  )}
                </summary>
                {f.note && <div className="r-meta">{f.note}</div>}
                {visible &&
                  expand(f, whole[i]).map(({ line, index: j }, n) => {
                    if (line.kind === "meta")
                      return (
                        <div className="r-meta" key={"m" + n}>
                          {line.text}
                        </div>
                      );
                    const range =
                      j !== undefined &&
                      point?.file === i &&
                      j >= point.row &&
                      j <= (point.end ?? point.row);
                    const side = line.next ? "next" : "old",
                      num = line[side]!,
                      path = side === "old" ? f.oldPath : f.path;
                    const selected =
                      (selection?.p.path === path &&
                        selection.p.side === side &&
                        selection.p.line === num) ||
                      (results[match]?.file === i && results[match]?.row === j);
                    return (
                      <Fragment key={j ?? "extra" + n}>
                        <div
                          id={
                            j === undefined ? undefined : "line-" + i + "-" + j
                          }
                          className={
                            "r-line " +
                            line.kind +
                            (range || selected ? " focus" : "") +
                            (j !== undefined &&
                            focus?.file === i &&
                            focus.rows.includes(j)
                              ? " g-current"
                              : "")
                          }
                          onClick={() => {
                            const u =
                              j === undefined
                                ? undefined
                                : grouped
                                    .get(i)
                                    ?.find((x) => x.rows.includes(j));
                            if (u) {
                              setActive(u.id);
                              book.put(progress + ":focus", u.id);
                            }
                          }}
                        >
                          <button
                            disabled={locked || j === undefined}
                            title={
                              locked
                                ? undefined
                                : "Comment on this line · Shift-click to extend"
                            }
                            aria-label={
                              "Comment on " +
                              f.path +
                              " " +
                              (line.kind === "del" ? "old " : "") +
                              "line " +
                              num
                            }
                            onClick={(e) =>
                              j !== undefined && comment(i, j, e.shiftKey)
                            }
                          >
                            <span>{line.old}</span>
                            <span>{line.next}</span>
                            <Plus />
                          </button>
                          <code>
                            {line.kind === "add"
                              ? "+"
                              : line.kind === "del"
                                ? "-"
                                : " "}
                            {words(
                              line.text,
                              { path, side, line: num, column: 0 },
                              inspect,
                            )}
                          </code>
                        </div>
                        {j !== undefined && after(i, j, range)}
                      </Fragment>
                    );
                  })}
              </details>
            );
          })}
        </div>
        {sidePanel}
      </div>
    </div>
  );
}
