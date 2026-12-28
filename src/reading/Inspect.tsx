import { Button, Modal, Note } from "../design/Controls";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Pin, ScanSearch, X } from "lucide-react";
import { message } from "../issues/components";
import type { FileDiff } from "../review/diff";
import type {
  Hit,
  Position,
  Inspection,
  NavigationPreview,
  Request,
  Response,
} from "./types";
import { changed, isTest, textMatches } from "./outline";
export type Read = (req: RequestWithoutSource) => Promise<Response>;
type WithoutSource<R> = R extends { source: unknown }
  ? Omit<R, "source">
  : never;
type RequestWithoutSource = WithoutSource<Request>;
export type Selection = { word: string; p: Position };
type Excerpt = { p: Position; lines: string[]; start: number };
const side = (p: Position) => (p.side === "next" ? "After" : "Before");
export function words(
  text: string,
  p: Position,
  select: (s: Selection) => void,
) {
  if (text.length > 4000) return text;
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const m of text.matchAll(/[\p{L}_$][\p{L}\p{M}\p{N}_$]*/gu)) {
    const column = m.index,
      word = m[0];
    parts.push(
      text.slice(cursor, column),
      <button
        type="button"
        className={
          "g-word" +
          (/^(?:import|from|export|type|interface|def|fn|return|let|const|class|async|await|func|function|if|else|pub|package|use|struct)$/.test(
            word,
          )
            ? " g-keyword"
            : text[column + word.length] === "("
              ? " g-fn"
              : "")
        }
        tabIndex={-1}
        key={column}
        onClick={() => select({ p: { ...p, column }, word })}
      >
        {word}
      </button>,
    );
    cursor = column + word.length;
  }
  return (
    <>
      {parts}
      {text.slice(cursor)}
    </>
  );
}
export function Inspect({
  include,
  selection,
  files,
  read,
  close,
}: {
  include?: (ref: import("./types").ReviewExcerpt) => void;
  selection: Selection;
  files: FileDiff[];
  read: Read;
  close: () => void;
}) {
  const [trail, follow] = useState<Selection[]>([]);
  const { p, word } = trail.at(-1) ?? selection;
  const sideFile = files.find(
    (f) => (p.side === "old" ? f.oldPath : f.path) === p.path,
  );
  const context = sideFile?.rows.find(
    (r) => r.kind === "context" && r[p.side] === p.line,
  );
  const other = p.side === "old" ? "next" : "old";
  const pane = useRef<HTMLDivElement>(null);
  const drill = (s: Selection) => follow((old) => [...old.slice(-15), s]);
  useEffect(() => {
    follow([]);
  }, [selection]);
  const [info, setInfo] = useState<Inspection>(),
    [busy, wait] = useState(""),
    [error, warn] = useState(""),
    [preview, confirm] = useState<NavigationPreview>();
  const [stack, setStack] = useState<Excerpt[]>([]),
    [pin, setPin] = useState<Excerpt>();
  const serial = useRef(0);
  const current = stack.at(-1);
  const matches = textMatches(files, word, p.side);
  const hits = info?.hits.length ? info.hits : matches;
  async function run(
    label: string,
    task: () => Promise<Response>,
    apply: (r: Response) => void,
  ) {
    const id = ++serial.current;
    wait(label);
    warn("");
    try {
      const result = await task();
      if (serial.current === id) apply(result);
    } catch (e) {
      if (serial.current === id) warn(message(e));
    } finally {
      if (serial.current === id) wait("");
    }
  }
  useEffect(() => {
    setInfo(undefined);
    setStack([]);
    confirm(undefined);
    if (pane.current) pane.current.scrollTop = 0;
    void run(
      "Checking navigation…",
      () => read({ type: "lookup", position: p }),
      (r) => setInfo(r.inspection),
    );
    return () => {
      serial.current++;
      void read({ type: "cancel" }).catch(() => {});
    };
  }, [p]);
  function show(hit: Position) {
    void run(
      "Reading source…",
      () => read({ type: "read", side: hit.side, path: hit.path }),
      ({ text }) => {
        const lines = text?.split("\n") ?? [];
        if (!lines[hit.line - 1] && lines[hit.line - 1] !== "")
          throw Error("Line outside the reviewed file.");
        const start = Math.max(1, hit.line - 5);
        if (pane.current) pane.current.scrollTop = 0;
        setStack((s) => [
          ...s.slice(-19),
          { p: hit, start, lines: lines.slice(start - 1, hit.line + 5) },
        ]);
      },
    );
  }
  function back() {
    if (current) setStack(stack.slice(0, -1));
    else if (trail.length) follow(trail.slice(0, -1));
    else close();
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.ctrlKey ||
        e.altKey ||
        e.metaKey ||
        document.querySelector("dialog[open]") ||
        (e.target as HTMLElement).closest(
          "input,textarea,select,[contenteditable]",
        )
      )
        return;
      const action = e.key.toLowerCase();
      if (action === "backspace" || action === "escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        back();
      }
      if (action === "d" || action === "r") {
        const hit = hits.find((h) =>
          action === "d"
            ? h.kind === "Definition"
            : h.kind === "Reference" ||
              h.kind === "Caller" ||
              h.kind === "Text match",
        );
        if (hit) show(hit);
      }
    }
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  });
  function excerpt(e: Excerpt, pinned = false) {
    return (
      <div className="g-excerpt">
        <div className="i-line">
          <strong>
            {side(e.p)} · {e.p.path}:{e.p.line}
          </strong>
          <button
            title={pinned ? "Unpin" : "Pin excerpt"}
            onClick={() => setPin(pinned ? undefined : e)}
          >
            {pinned ? <X /> : <Pin />}
          </button>
        </div>
        {include && (
          <button
            className="g-switch"
            onClick={() =>
              include({
                path: e.p.path,
                side: e.p.side,
                start: e.start,
                end: e.start + e.lines.length - 1,
              })
            }
          >
            Ask with excerpt
          </button>
        )}
        {e.lines.map((text, i) => (
          <div className={e.start + i === e.p.line ? "g-target" : ""} key={i}>
            <small>{e.start + i}</small>
            <code>{words(text, { ...e.p, line: e.start + i }, drill)}</code>
          </div>
        ))}
      </div>
    );
  }
  const sections = new Map<string, Hit[]>();
  for (const h of hits) {
    const group =
      h.kind === "Definition"
        ? "Definition"
        : isTest(h.path)
          ? "Test leads"
          : changed(files, h)
            ? "Changed lines"
            : "Elsewhere";
    if (!sections.has(group)) sections.set(group, []);
    sections.get(group)!.push(h);
  }
  return (
    <section className="g-inspect" aria-label="Inspect symbol">
      <div className="g-head i-line">
        <button onClick={back} title="Back · Backspace">
          <ArrowLeft />
        </button>
        <strong>{word}</strong>
        <button aria-label="Close inspector" onClick={close}>
          <X />
        </button>
      </div>
      <div className="g-pane" ref={pane}>
        <button className="g-origin" onClick={() => show(p)}>
          {side(p)} · {p.path}:{p.line}
        </button>
        {context && sideFile && (
          <button
            className="g-switch"
            onClick={() =>
              drill({
                word,
                p: {
                  ...p,
                  path: other === "old" ? sideFile.oldPath : sideFile.path,
                  side: other,
                  line: context[other]!,
                },
              })
            }
          >
            Inspect {other === "old" ? "before" : "after"} instead
          </button>
        )}
        {info?.hover && (
          <pre>{info.hover.replace(/^\s*\x60{3}\w*\n|\n\x60{3}\s*$/g, "")}</pre>
        )}
        {pin && excerpt(pin, true)}
        {current && excerpt(current)}
        {busy && <small role="status">{busy}</small>}
        {error && <Note tone="danger">{error}</Note>}
        {info?.warning && <p>{info.warning}</p>}
        {!info?.server && (
          <button
            className="g-enable"
            disabled={!!busy}
            onClick={() =>
              run(
                "Finding source…",
                () => read({ type: "preview", position: p }),
                (r) => confirm(r.preview),
              )
            }
          >
            <ScanSearch />
            Explore full source
          </button>
        )}
        <p className="g-count">
          {info?.server && info.hits.length
            ? info.server
            : info?.hits.length
              ? "Source text matches"
              : "Diff text matches"}{" "}
          · {hits.length}
        </p>
        {[...sections].map(([label, items]) => (
          <Fragment key={label}>
            <h4>{label}</h4>
            {items.map((h, i) => (
              <button className="g-hit" key={i} onClick={() => show(h)}>
                <span>
                  {h.path}:{h.line}
                </span>
                <code>{h.text.trim()}</code>
                {h.kind !== "Text match" && <small>{h.kind}</small>}
              </button>
            ))}
          </Fragment>
        ))}
        <small>D definition · R reference · Backspace to return</small>
      </div>
      {preview && (
        <Modal
          narrow
          title="Explore full source"
          close={() => confirm(undefined)}
        >
          <div className="i-scroll g-confirm">
            <h3>
              {side(p)} · {preview.paths.length} files{" "}
              {preview.limited ? "· partial source" : ""}
            </h3>
            <p>
              {preview.remote
                ? "Download from the reviewed GitHub revision"
                : "Read from the saved Git revision"}{" "}
              into a temporary copy. Up to 8 MB of text, 256 KB per file.
            </p>
            <p>
              {preview.server
                ? "Run this installed server offline with project scripts and plugins disabled. Results may be incomplete without dependencies."
                : "No supported server found. Search these files as text."}
            </p>
            <code>{preview.server}</code>
            <details>
              <summary>Included files</summary>
              {preview.paths.map((f) => (
                <div key={f}>{f}</div>
              ))}
            </details>
            <Button
              onClick={() => {
                confirm(undefined);
                void run(
                  "Preparing source…",
                  () => read({ type: "enable", token: preview.token }),
                  (r) => setInfo(r.inspection),
                );
              }}
            >
              {preview.server
                ? "Enable local navigation"
                : "Search these files"}
            </Button>
          </div>
        </Modal>
      )}
    </section>
  );
}
