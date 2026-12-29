import {
  MemoryPicker,
  MemoryNotice,
  MemoryCitation,
  useGuidance,
  useLibrary,
} from "../memory/view";
import { forPull } from "../memory/model";
import { AgentText } from "../design/Agent";
import { Button, Modal, Note } from "../design/Controls";
import { useState } from "react";
import { Sparkles, Terminal, X } from "lucide-react";
import { message } from "../issues/components";
import type { Audience } from "../workspace/model";
import type { Memory } from "../workspace/memory";
import type { Anchor, Point } from "../review/diff";
import { label } from "../review/diff";
import type {
  CheckReport,
  Evidence,
  Investigation,
  Launch,
  ReviewExcerpt,
  WorkPlan,
  WorkRequest,
} from "./types";

function EvidencePreview({ data }: { data: Evidence }) {
  let previous = "";
  const code = data.evidence
    .map((l) => {
      const label = (l.side === "old" ? "Before" : "After") + " · " + l.path;
      const group = previous === label ? "" : label + "\n";
      previous = label;
      const prefix = l.change === "add" ? "+" : l.change === "del" ? "−" : " ";
      return group + prefix + " " + l.line + "  " + l.text;
    })
    .join("\n");
  return (
    <>
      <p>{data.question}</p>
      {data.projectMemory?.map((x) => (
        <p key={x.reference}>
          {x.kind} · {x.path} — {x.text}
        </p>
      ))}
      <small>
        {data.evidence.length} source{" "}
        {data.evidence.length === 1 ? "line" : "lines"} ·{" "}
        {data.mergeBase.slice(0, 10)} → {data.head.slice(0, 10)}
      </small>
      <pre aria-label="Evidence to send">{code}</pre>
      {data.discussion && (
        <details>
          <summary>
            Description and discussion · {data.discussion.comments.length}{" "}
            comments
          </summary>
          <p>{data.discussion.description}</p>
          {data.discussion.comments.map((c, i) => (
            <p key={i}>
              <strong>
                @{c.author} {c.path} {c.line}
              </strong>
              {"\n"}
              {c.text}
            </p>
          ))}
        </details>
      )}
      {data.githubChecks && (
        <details>
          <summary>GitHub checks · {data.githubChecks.length}</summary>
          {data.githubChecks.map((c, i) => (
            <p key={i}>
              {c.name} · {c.status}
            </p>
          ))}
        </details>
      )}
      {data.localOutput && (
        <>
          <small>Selected local output</small>
          <pre>{data.localOutput}</pre>
        </>
      )}
      <details>
        <summary>View exact request data</summary>
        <pre>{JSON.stringify(data, null, 2)}</pre>
      </details>
    </>
  );
}
type Props = {
  launch: Launch;
  owner: Audience;
  agent?: { name: string; model: string };
  book: Memory;
  occupied: boolean;
  capture: (text: string) => void;
  draft: (point: Point, text: string, privateNote: boolean) => void;
};
export function useReviewActions({
  launch,
  owner,
  agent,
  book,
  occupied,
  capture,
  draft,
}: Props) {
  const { source, pull } = launch;
  const version = pull.base + "/" + pull.mergeBase + "/" + pull.head;
  const [view, show] = useState<"ask" | "checks" | "history" | "access">(),
    [plan, preview] = useState<WorkPlan>(),
    [busy, wait] = useState(""),
    [error, warn] = useState("");
  const [question, write] = useState(
    () => book.getItem("question:" + version) ?? "",
  );
  const [commands, enter] = useState(
    () => book.getItem("commands:" + pull.head) ?? "",
  );
  const [target, scope] = useState<Anchor>(),
    [extras, add] = useState<ReviewExcerpt[]>([]);
  const [discussion, includeDiscussion] = useState(false),
    [checks, includeChecks] = useState(false),
    [output, share] = useState("");
  const [results, save] = useState<Investigation[]>(() =>
    book.get("investigations", []),
  );
  const library = useLibrary();
  const memory = useGuidance(
    owner,
    forPull(library.projects, pull.key),
    question,
    [
      ...(target
        ? [target.path]
        : pull.files.flatMap((f) => [f.path, f.oldPath])),
      ...extras.map((e) => e.path),
    ],
    version + ":" + results.length,
  );
  const [reports, record] = useState<CheckReport[]>(() =>
    book.get("reports", []),
  );
  const [excerpt, setExcerpt] = useState<{
    item: Investigation["findings"][number];
    code: string;
  }>();
  const [selected, pick] = useState<string[]>([]);
  const [filter, search] = useState("");
  const files = plan?.kind === "checks" ? plan.available : [];
  const selectedSet = new Set(selected);
  const filtered = filter.trim()
    ? files.filter((f) => f.toLowerCase().includes(filter.trim().toLowerCase()))
    : [...selected, ...files.filter((f) => !selectedSet.has(f))];
  const latest = reports.find((x) => x.head === pull.head);
  const call = (request: WorkRequest) => window.desktop.reading(owner, request);
  const discardPlan = () => {
    if (plan) void call({ source, type: "stopWork" }).catch(() => {});
    preview(undefined);
  };
  const close = () => {
    if (busy) return;
    setExcerpt(undefined);
    show(undefined);
    discardPlan();
    warn("");
    share("");
  };
  function ask(point?: Anchor, excerpt?: ReviewExcerpt) {
    scope(point);
    if (excerpt)
      add((old) =>
        [
          ...old.filter((e) => JSON.stringify(e) !== JSON.stringify(excerpt)),
          excerpt,
        ].slice(-8),
      );
    show("ask");
    preview(undefined);
    warn("");
  }
  async function history() {
    if (busy) return;
    warn("");
    show("history");
    wait("Checking review access…");
    try {
      await window.desktop.reading(owner, { source, type: "verify" });
    } catch (e) {
      warn(message(e));
      show("access");
    } finally {
      wait("");
    }
  }
  async function act(req: WorkRequest) {
    if (busy) return;
    warn("");
    wait(
      req.type === "confirmWork"
        ? plan?.kind === "checks"
          ? "Running approved checks…"
          : "Investigating changes…"
        : "Preparing preview…",
    );
    try {
      const response = await call(req);
      if (response.plan) {
        search("");
        preview(response.plan);
        if (response.plan.kind === "checks") pick(response.plan.paths);
      } else {
        preview(undefined);
        if (response.result) {
          const rows = [response.result, ...results].slice(0, 6);
          while (JSON.stringify(rows).length > 980000 && rows.length > 1)
            rows.pop();
          book.put("investigations", rows);
          save(rows);
          memory.reset();
          write("");
          book.removeItem("question:" + version);
          add([]);
          share("");
          includeDiscussion(false);
          includeChecks(false);
        }
        if (response.report) {
          const rows = [response.report, ...reports].slice(0, 5);
          while (JSON.stringify(rows).length > 980000 && rows.length > 1)
            rows.pop();
          book.put("reports", rows);
          record(rows);
        }
        show("history");
      }
    } catch (e) {
      warn(message(e));
      preview(undefined);
    } finally {
      wait("");
    }
  }
  function dismiss(r: Investigation, i: number) {
    setExcerpt(undefined);
    const next = results.map((item) =>
      item === r
        ? { ...item, findings: item.findings.filter((_, n) => n !== i) }
        : item,
    );
    book.put("investigations", next);
    save(next);
  }
  const controls = (
    <div className="g-work-actions i-line">
      <button onClick={() => ask()}>
        <Sparkles />
        Review changes
      </button>
      <button onClick={() => show("checks")}>
        <Terminal />
        Run checks
      </button>
      {(results.length > 0 || reports.length > 0) && (
        <button onClick={history}>
          Review history · {results.length + reports.length}
        </button>
      )}
    </div>
  );
  const modal = view && (
    <Modal
      title={
        plan
          ? "Confirm review action"
          : view === "history" || view === "access"
            ? "Review history"
            : view === "ask"
              ? target
                ? "Ask about selection"
                : "Review changes"
              : "Local checks"
      }
      close={!busy ? close : undefined}
    >
      <div className="i-scroll g-work">
        <small>
          {pull.key.repository} #{pull.key.number} · {pull.head.slice(0, 10)}
        </small>
        {error && (
          <Note tone="danger" clear={() => warn("")}>
            {error}
          </Note>
        )}
        {busy ? (
          <div role="status">
            <p>{busy}</p>
            <button
              onClick={() =>
                void call({ source, type: "stopWork" }).catch((e) =>
                  warn(message(e)),
                )
              }
            >
              Stop
            </button>
          </div>
        ) : view === "access" ? (
          <button onClick={history}>Check access again</button>
        ) : plan ? (
          <>
            {plan.warnings.map((w) => (
              <Note key={w}>{w}</Note>
            ))}
            {plan.kind === "ask" ? (
              <>
                <h3>
                  Share with {agent?.name} · {plan.model} · {owner.account}
                </h3>
                <p>
                  Only this question and the evidence below will be sent.
                  Private drafts stay here.
                </p>
                <EvidencePreview data={plan.payload} />
              </>
            ) : (
              <>
                <h3>Run offline on {plan.head.slice(0, 10)}</h3>
                <pre>{plan.commands.join("\n")}</pre>
                <p>
                  These commands can execute code from the author. They run in
                  order in a new temporary copy and stop on failure. No
                  installed project dependencies, account credentials or network
                  access.
                </p>
                <details>
                  <summary>
                    {selected.length} of {files.length} files · edit selection
                  </summary>
                  <input
                    type="search"
                    aria-label="Filter check files"
                    placeholder="Find a file by path"
                    value={filter}
                    onChange={(e) => search(e.target.value)}
                  />
                  <button onClick={() => pick([])}>Clear selection</button>
                  <button onClick={() => pick(plan.paths)}>
                    Restore preview
                  </button>
                  {selected.length === 120 && (
                    <p>
                      Remove a file to add another. Up to 120 files fit in a
                      review copy.
                    </p>
                  )}
                  {filtered.length > 160 && (
                    <p>Showing 160 matches. Filter to see more.</p>
                  )}
                  {!filtered.length && <p>No matching files.</p>}
                  {filtered.slice(0, 160).map((f) => (
                    <label key={f}>
                      <input
                        type="checkbox"
                        checked={selectedSet.has(f)}
                        disabled={!selectedSet.has(f) && selected.length >= 120}
                        onChange={(e) =>
                          pick(
                            e.target.checked
                              ? [...selected, f]
                              : selected.filter((x) => x !== f),
                          )
                        }
                      />
                      {f}
                    </label>
                  ))}
                </details>
              </>
            )}
            <div className="i-line">
              <button onClick={discardPlan}>Edit</button>
              {plan.kind === "checks" &&
              (selected.length !== plan.paths.length ||
                plan.paths.some((f) => !selectedSet.has(f))) ? (
                <Button
                  disabled={!selected.length}
                  onClick={() =>
                    act({
                      source,
                      type: "prepareChecks",
                      commands: plan.commands,
                      paths: selected,
                    })
                  }
                >
                  Update preview
                </Button>
              ) : (
                <Button
                  kind={plan.kind === "ask" ? "agent" : "primary"}

                  onClick={() =>
                    act({ source, type: "confirmWork", token: plan.token })
                  }
                >
                  {plan.kind === "ask" ? "Send to agent" : "Approve and run"}
                </Button>
              )}
            </div>
          </>
        ) : view === "ask" ? (
          <>
            <h3>{target ? label(target) : "Review the comparison"}</h3>
            {target ? (
              <pre>{target.quote}</pre>
            ) : (
              <p>
                The agent gets the previewed diff and any additional evidence
                you select.
              </p>
            )}
            {memory.project ? (
              <MemoryPicker
                choice={memory}
                agent={agent?.name + " · " + owner.account}
              />
            ) : (
              <small>
                No project memory. To use it, link this GitHub repository to one
                saved project with a matching origin.
              </small>
            )}
            <AgentText
              aria-label="Review question"
              rows={4}
              placeholder="What might break for existing callers?"
              value={question}
              maxLength={4000}
              onChange={(e) => {
                write(e.target.value);
                book.setItem("question:" + version, e.target.value);
              }}
            />
            {extras.map((ex, i) => (
              <button
                key={i}
                title="Remove excerpt"
                onClick={() => add(extras.filter((x) => x !== ex))}
              >
                <X />
                {ex.side === "old" ? "Before" : "After"} · {ex.path} {ex.start}–
                {ex.end}
              </button>
            ))}
            <label>
              <input
                type="checkbox"
                checked={discussion}
                onChange={(e) => includeDiscussion(e.target.checked)}
              />
              Include PR description and discussion
            </label>
            <label>
              <input
                type="checkbox"
                checked={checks}
                onChange={(e) => includeChecks(e.target.checked)}
              />
              Include GitHub check results
            </label>
            {latest && (
              <details>
                <summary>Choose local output to share</summary>
                <p>
                  Copy only the lines relevant to your question. Remove
                  sensitive values first.
                </p>
                {latest.checks.map((c, i) => (
                  <pre key={i}>
                    {c.command} · {c.status}
                    {"\n"}
                    {c.output}
                  </pre>
                ))}
                <textarea
                  rows={3}
                  aria-label="Local output to share"
                  placeholder="Paste selected lines"
                  value={output}
                  maxLength={12000}
                  onChange={(e) => share(e.target.value)}
                />
              </details>
            )}
            {!agent ? (
              <Note>Connect your agent and choose a model first.</Note>
            ) : (
              <Button
                disabled={memory.blocked}
                onClick={() =>
                  act({
                    source,
                    type: "prepareQuestion",
                    input: {
                      memory: memory.selection,
                      model: agent.model,
                      question:
                        question.trim() ||
                        "Review for regressions and missing tests. Prioritize risks to existing callers.",
                      point: target && {
                        file: target.file,
                        row: target.row,
                        end: target.end,
                      },
                      excerpts: extras,
                      checks,
                      discussion,
                      localOutput: output,
                    },
                  })
                }
              >
                Preview evidence
              </Button>
            )}
          </>
        ) : view === "checks" ? (
          <>
            <h3>Check this revision locally</h3>
            <p>
              Enter commands you trust, one per line. Preview the exact copy
              before running. Up to 120 eligible text files and 12 MB total.
            </p>
            <textarea
              rows={4}
              aria-label="Check commands"
              value={commands}
              placeholder="node --test"
              onChange={(e) => {
                enter(e.target.value);
                book.setItem("commands:" + pull.head, e.target.value);
              }}
            />
            <Button
              disabled={!commands.trim()}
              onClick={() =>
                act({
                  source,
                  type: "prepareChecks",
                  commands: commands.split("\n"),
                })
              }
            >
              Preview checks
            </Button>
          </>
        ) : (
          <>
            {reports.map((report, i) => (
              <details key={report.at} open={i === 0}>
                <summary>
                  Local checks · {report.head.slice(0, 10)}
                  {report.head !== pull.head ? " · historical" : ""}
                </summary>
                <p>
                  {new Date(report.at).toLocaleString()} · {report.files} files{" "}
                  {report.limited ? "· partial copy" : ""}
                </p>
                {report.checks.map((c, j) => (
                  <div key={j}>
                    <strong>
                      {c.status} · {c.command}
                    </strong>
                    {c.status === "failed" && (
                      <p>
                        Stopped here
                        {c.code != null ? " with exit code " + c.code : ""}.
                        Check for missing files or dependencies in the offline
                        copy.
                      </p>
                    )}
                    <pre>{c.output || "No output."}</pre>
                  </div>
                ))}
              </details>
            ))}
            <MemoryNotice
              choice={memory}
              source={pull.key.repository + "#" + pull.key.number}
            />
            {results.map((result, i) => (
              <article key={i}>
                <h3>{result.question}</h3>
                <small>
                  {result.model} · {result.head.slice(0, 10)}
                  {result.version !== version ? " · historical" : ""}
                </small>
                <p>{result.answer}</p>
                <details>
                  <summary>Evidence supplied</summary>
                  <p>{result.coverage.join(", ")}</p>
                </details>
                {result.warnings.map((w) => (
                  <Note key={w}>{w}</Note>
                ))}
                {occupied &&
                  result.version === version &&
                  result.findings.some((f) => f.line?.point) && (
                    <p>
                      Save or cancel your open draft to turn a finding into a
                      comment or private note.
                    </p>
                  )}
                {result.findings.map((item, j) => {
                  const l = item.line;
                  return (
                    <div className="g-finding" key={j}>
                      <small>
                        Agent finding ·{" "}
                        {l
                          ? (l.side === "old" ? "Before" : "After") +
                            " · " +
                            l.path +
                            ":" +
                            l.line
                          : "No verified line"}
                      </small>
                      <MemoryCitation
                        choice={memory}
                        citation={item.citation}
                      />
                      {l && <pre>{l.text}</pre>}
                      {l && result.version === version && (
                        <button
                          onClick={async () => {
                            try {
                              const { text } = await window.desktop.reading(
                                owner,
                                {
                                  source,
                                  type: "read",
                                  side: l.side,
                                  path: l.path,
                                },
                              );
                              const rows = text?.split("\n");
                              if (
                                !rows ||
                                rows[l.line - 1]?.replace(/\r$/, "") !==
                                  l.text.replace(/\r$/, "")
                              )
                                throw Error(
                                  "This excerpt could not be verified.",
                                );
                              const start = Math.max(0, l.line - 6);
                              setExcerpt({
                                item,
                                code: rows
                                  .slice(start, l.line + 5)
                                  .map(
                                    (line, n) =>
                                      (n + start + 1 === l.line ? "› " : "  ") +
                                      (n + start + 1) +
                                      "  " +
                                      line,
                                  )
                                  .join("\n"),
                              });
                            } catch (e) {
                              warn(message(e));
                            }
                          }}
                        >
                          Show source context
                        </button>
                      )}
                      {excerpt?.item === item && <pre>{excerpt.code}</pre>}
                      <p>{item.text}</p>
                      <div className="i-line">
                        {l?.point && result.version === version && (
                          <>
                            {!pull.mine && (
                              <button
                                disabled={occupied}
                                onClick={() => {
                                  close();
                                  draft(l.point!, item.text, false);
                                }}
                              >
                                Draft comment
                              </button>
                            )}
                            <button
                              disabled={occupied}
                              onClick={() => {
                                close();
                                draft(l.point!, item.text, true);
                              }}
                            >
                              Private note
                            </button>
                          </>
                        )}
                        <button
                          onClick={() => {
                            close();
                            capture(
                              item.text +
                                "\n\n" +
                                pull.key.repository +
                                " #" +
                                pull.key.number +
                                " · " +
                                result.head.slice(0, 10) +
                                (l
                                  ? "\n" +
                                    (l.side === "old" ? "Before" : "After") +
                                    " · " +
                                    l.path +
                                    ":" +
                                    l.line
                                  : ""),
                            );
                          }}
                        >
                          Create issue
                        </button>
                        <button onClick={() => dismiss(result, j)}>
                          Dismiss
                        </button>
                      </div>
                    </div>
                  );
                })}
              </article>
            ))}
          </>
        )}
      </div>
    </Modal>
  );
  return { modal, controls, ask };
}
