import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Lightbulb,
  Send,
  Undo2,
  Sparkles,
  MessagesSquare,
  Check,
  GitBranch,
  NotebookPen,
  ListChecks,
  Map as MapIcon,
} from "lucide-react";
import { Button, Modal, Note } from "../design/Controls";
import { message, Rich } from "../issues/components";
import type { Audience } from "../workspace/model";
import type { Session } from "../shared";
import type { Project } from "../projects/model";
import {
  basis,
  briefFields,
  fields,
  planFields,
  readiness,
  type Idea,
  type Change,
  type Row,
  type Section,
  type Preview,
  type Action,
  type Result,
  type Field,
} from "./model";
import { NewWork, ScopeButton, AcrossProjects, scopeLabel } from "./Work";
import { Steps, Batch } from "./Tasks";

export type Start = {
  work?: boolean;
  id?: string;
  session?: Session;
  seed?: string;
  picked?: number[];
};
type Props = {
  owner: Audience;
  model: string;
  projects: Project[];
  project?: string;
  start: Start;
  close: () => void;
  feature: (id: string, batch?: boolean) => Promise<void>;
  task: (title: string, body: string, project: string) => void;
};
const send = (owner: Audience, a: Action) => window.desktop.ideas(owner, a);
export function Ideas(props: Props) {
  const { owner, model, project, start } = props;
  const [rows, list] = useState<Row[]>([]),
    [open, set] = useState<Result>(),
    [seed, write] = useState(start.seed ?? ""),
    [picked, pick] = useState<number[]>(start.picked ?? []),
    [busy, wait] = useState(false),
    [error, warn] = useState("");
  const session = start.session;
  const [search, filter] = useState("");
  const visible = rows.filter((r) =>
    [
      r.title,
      r.stage,
      ...(r.scope?.length
        ? r.scope.map((p) => p.name)
        : r.project
          ? [props.projects.find((p) => p.id === r.project)?.name]
          : ["No project"]),
    ]
      .join(" ")
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  const launch = useRef(false);
  async function load(a: Action) {
    wait(true);
    warn("");
    if (a.type !== "create") launch.current = false;
    try {
      const result = await send(owner, a);
      if (result.rows) {
        list(result.rows);
        set(undefined);
      } else {
        set(result);
        if (a.type === "create") {
          write("");
          pick([]);
        }
      }
    } catch (e) {
      warn(message(e));
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    void load(start.id ? { type: "open", id: start.id } : { type: "list" });
  }, []);
  const create = (ask: boolean, projects?: string[]) => {
    if (!seed.trim() || busy) return;
    void load({
      type: "create",
      text: seed.trim(),
      model,
      project: projects ? undefined : project,
      projects,
      session: picked.length ? session?.id : undefined,
      messages: picked,
    });
    launch.current = ask;
  };
  if (open?.idea)
    return (
      <Editor
        key={open.idea.id}
        {...props}
        idea={open.idea}
        linked={open.feature}
        startChat={launch.current}
        back={() => {
          launch.current = false;
          void load({ type: "list" });
        }}
      />
    );
  return (
    <Modal
      className="id-library"
      title={start.work ? "New work" : "Ideas"}
      narrow
      close={busy ? undefined : props.close}
    >
      <div className="id-scroll">
        {start.work ? (
          <NewWork
            projects={props.projects}
            current={project}
            busy={busy}
            submit={create}
            {...{ seed, write, model }}
          />
        ) : (
          <div className="id-starter">
            <div className="id-lamp">
              <Lightbulb />
            </div>
            <h2>What are you imagining?</h2>
            <p>
              Start with a problem, a hunch, or a rough example. You can choose
              a repository later.
            </p>
            <textarea
              aria-label="New idea"
              autoFocus
              value={seed}
              maxLength={4000}
              placeholder="I wish I could…"
              onChange={(e) => write(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") create(true);
              }}
            />
            {session && (
              <details>
                <summary>
                  Include messages from this conversation · {picked.length}/12
                </summary>
                {session.messages.map(
                  (m, n) =>
                    m.role !== "notice" && (
                      <label className="id-check" key={n}>
                        <input
                          type="checkbox"
                          disabled={!picked.includes(n) && picked.length >= 12}
                          checked={picked.includes(n)}
                          onChange={(e) =>
                            pick(
                              e.target.checked
                                ? [...picked, n]
                                : picked.filter((x) => x !== n),
                            )
                          }
                        />
                        <span>
                          {m.role === "user" ? "You" : "Agent"} ·{" "}
                          {m.text.slice(0, 220)}
                        </span>
                      </label>
                    ),
                )}
              </details>
            )}
            <div className="id-line">
              <button
                disabled={!seed.trim() || busy}
                onClick={() => create(false)}
              >
                Save for later
              </button>
              <div className="spacer" />
              <Button
                disabled={!seed.trim() || busy}
                onClick={() => create(true)}
              >
                <Sparkles />
                Develop with agent
              </Button>
            </div>
          </div>
        )}
        {error && <Note tone="danger">{error}</Note>}
        {!!rows.length && (
          <section>
            <h3>Pick up where you left off</h3>
            {rows.length > 4 && (
              <input
                className="nw-search"
                type="search"
                aria-label="Find saved work"
                placeholder="Search by title, project or stage"
                value={search}
                onChange={(e) => filter(e.target.value)}
              />
            )}
            {!visible.length && <p>No matching work.</p>}
            {visible.map((r) => (
              <button
                className="id-row"
                key={r.id}
                disabled={busy}
                onClick={() => load({ type: "open", id: r.id })}
              >
                <NotebookPen />
                <strong>{r.title}</strong>
                {r.scope && (
                  <small
                    className="nw-row-scope"
                    title={r.scope.map((p) => p.name).join(", ")}
                  >
                    {scopeLabel(r.scope)}
                  </small>
                )}
                <small>{r.stage}</small>
                <ArrowRight />
              </button>
            ))}
          </section>
        )}
      </div>
    </Modal>
  );
}

const tabs = [
  ["brief", "Brief", NotebookPen],
  ["plan", "Plan", MapIcon],
  ["tasks", "Tasks", ListChecks],
  ["batch", "Implementation", GitBranch],
] as const;
type Tab = (typeof tabs)[number][0];
function Editor({
  idea,
  owner,
  projects,
  project,
  linked,
  feature,
  close,
  back,
  startChat,
  task,
}: Props & {
  idea: Idea;
  linked?: string;
  back: () => void;
  startChat: boolean;
}) {
  const [record, show] = useState(idea),
    latest = useRef(idea),
    dirty = useRef<Change>({}),
    saving = useRef<Promise<void> | null>(null);
  const [tab, visit] = useState<Tab>(
    linked
      ? "brief"
      : (idea.pending?.section ??
          (idea.paper.steps.length
            ? "tasks"
            : idea.paper.approach
              ? "plan"
              : "brief")),
  );
  const [busy, wait] = useState(""),
    [error, warn] = useState(""),
    [draft, write] = useState(""),
    [preview, review] = useState<Preview>(),
    [chosen, pick] = useState(
      idea.project ?? (idea.scope ? undefined : project) ?? "",
    ),
    [saved, mark] = useState(true);
  const thread = useRef<HTMLDivElement>(null),
    once = useRef(false);
  const p = record.paper,
    pending = record.pending;
  const ref = () => ({ id: idea.id, version: latest.current.version });
  function display(i: Idea) {
    if (i.version < latest.current.version) return;
    latest.current = i;
    show({ ...i, paper: { ...i.paper, ...dirty.current } });
  }
  function edit(patch: Change) {
    if (linked || record.finished) return;
    Object.assign(dirty.current, patch);
    mark(false);
    review(undefined);
    show((i) => ({
      ...i,
      paper: { ...i.paper, ...patch },
      previous: undefined,
      suggestion: undefined,
    }));
  }
  function flush(): Promise<void> {
    if (saving.current) return saving.current;
    if (!Object.keys(dirty.current).length) return Promise.resolve();
    saving.current = (async () => {
      while (Object.keys(dirty.current).length) {
        const patch = dirty.current;
        dirty.current = {};
        try {
          display((await send(owner, { type: "edit", ...ref(), patch })).idea!);
        } catch (e) {
          dirty.current = { ...patch, ...dirty.current };
          throw e;
        }
      }
      mark(true);
    })().finally(() => (saving.current = null));
    return saving.current;
  }
  useEffect(() => {
    if (saved) return;
    const timer = setTimeout(() => {
      void flush().catch((e) => warn(message(e)));
    }, 200);
    return () => clearTimeout(timer);
  }, [p, saved]);
  async function run(label: string, fn: () => Promise<void> | void) {
    if (busy) return;
    wait(label);
    warn("");
    try {
      await flush();
      await fn();
    } catch (e) {
      warn(message(e));
    } finally {
      wait("");
    }
  }
  function command(
    type:
      | "use"
      | "keep"
      | "undo"
      | "confirmPlan"
      | "confirmTasks"
      | "finish"
      | "reopen",
  ) {
    void run("Saving", async () => {
      display((await send(owner, { ...ref(), type })).idea!);
      review(undefined);
    });
  }
  function ask(section: Section, text = draft) {
    void run("Thinking", async () => {
      visit(section);
      review(undefined);
      const reply = await send(owner, { ...ref(), type: "ask", section, text });
      display(reply.idea!);
      write("");
      await flush();
    });
  }
  useEffect(() => {
    if (startChat && !once.current) {
      once.current = true;
      ask("brief", "");
    }
  }, []);
  useEffect(() => {
    if (thread.current) thread.current.scrollTop = thread.current.scrollHeight;
  }, [record.messages.length, busy]);
  const readOnly = !!linked || !!record.finished;
  const disable = !!busy || !!pending || readOnly;
  const selected = record.scope ?? [];
  const multi = selected.length > 1;
  const canDraft =
    selected.length === 1 &&
    !!p.goal.trim() &&
    !!p.title.trim() &&
    projects.some((x) => x.id === selected[0].id);
  const draftOne = () =>
    void run("Opening", () =>
      task(
        p.title,
        Object.entries(briefFields)
          .filter(([k]) => p[k as Field].trim())
          .map(([k, label]) => label + "\n" + p[k as Field])
          .join("\n\n"),
        selected[0].id,
      ),
    );
  const issue = readiness(record);
  const updatePlan = record.planned !== basis(p, "plan");
  const updateTasks = record.split !== basis(p, "tasks");
  const closeWith = (fn: () => void) => void run("Saving", fn);
  const stage = tab === "batch" ? "tasks" : tab;
  return (
    <Modal
      className="id-editor"
      title={record.scope ? "Work details" : "Idea workspace"}
      narrow
      close={busy ? undefined : () => closeWith(close)}
    >
      <div className="id-toolbar">
        <button disabled={!!busy} onClick={() => closeWith(back)}>
          <ArrowLeft />
          Ideas
        </button>
        <input
          aria-label="Idea title"
          maxLength={256}
          readOnly={readOnly || tab === "batch"}
          value={p.title}
          onChange={(e) => edit({ title: e.target.value })}
        />
        {readOnly && record.scope && (
          <small className="nw-row-scope">{scopeLabel(selected)}</small>
        )}
        {!readOnly && (
          <ScopeButton
            value={
              record.scope ?? projects.filter((p) => p.id === record.project)
            }
            projects={projects}
            current={project}
            planned={!!p.approach}
            busy={disable}
            apply={(ids) =>
              run("Saving", async () => {
                const next = (
                  await send(owner, { ...ref(), type: "scope", projects: ids })
                ).idea!;
                display(next);
                pick(next.project ?? "");
                review(undefined);
                if (tab === "batch")
                  visit(next.paper.approach ? "plan" : "brief");
              })
            }
          />
        )}
        <small role="status">
          {busy ? busy + "…" : saved ? "Saved locally" : "Saving…"}
        </small>
        {!linked &&
          (record.finished ? (
            <Button disabled={!!busy} onClick={() => command("reopen")}>
              Reopen work
            </Button>
          ) : (
            <button
              title="Keep this discussion and mark it finished"
              disabled={disable}
              onClick={() => {
                if (tab === "batch") visit("tasks");
                command("finish");
              }}
            >
              <Check />
              Finish
            </button>
          ))}
        {linked && (
          <Button onClick={() => void run("Opening", () => feature(linked))}>
            Open feature
            <ArrowRight />
          </Button>
        )}
      </div>
      {record.finished && (
        <Note tone="success">
          Finished. Your discussion and notes are saved in Ideas.
        </Note>
      )}
      {error && (
        <Note tone="danger" clear={() => warn("")}>
          {error}
        </Note>
      )}
      <div className="id-split">
        <div className="id-talk">
          <div className="id-byline">
            <MessagesSquare />
            Discussion <span className="spacer" />
            <small>{idea.model}</small>
          </div>
          <div className="id-scroll" ref={thread}>
            {record.messages.map((entry, index) => (
              <article key={index} className={"id-" + entry.role}>
                <strong>{entry.role === "user" ? "You" : "Agent"}</strong>
                <Rich text={entry.text} />
              </article>
            ))}
            {tab === "brief" && !disable && record.suggestion && (
              <div className="nw-next">
                {record.suggestion === "task" && canDraft ? (
                  <button onClick={draftOne}>
                    Review a task for {selected[0].name}
                    <ArrowRight />
                  </button>
                ) : record.suggestion === "plan" && p.goal.trim() ? (
                  <button
                    onClick={() => (p.approach ? visit("plan") : ask("plan"))}
                  >
                    {p.approach ? "See the plan" : "Plan this work"}
                    <ArrowRight />
                  </button>
                ) : record.suggestion === "finish" ? (
                  <button onClick={() => command("finish")}>
                    <Check />
                    Keep this answer and finish
                  </button>
                ) : null}
              </div>
            )}
            {busy === "Thinking" && (
              <article className="id-assistant">
                <Sparkles /> Updating the {stage}…
              </article>
            )}
          </div>
          {!readOnly && tab !== "batch" && (
            <div className="id-compose">
              <textarea
                aria-label="Discuss idea"
                placeholder={
                  tab === "brief"
                    ? "Answer, ask a question, or defer a decision…"
                    : "Ask for a revision…"
                }
                maxLength={4000}
                value={draft}
                disabled={disable}
                onChange={(e) => write(e.target.value)}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !e.shiftKey &&
                    !e.nativeEvent.isComposing &&
                    draft.trim()
                  ) {
                    e.preventDefault();
                    ask(stage);
                  }
                }}
              />
              <div className="id-line">
                {tab === "brief" && (
                  <button
                    disabled={disable || !!draft.trim()}
                    onClick={() =>
                      ask("brief", "Ask the next focused question.")
                    }
                  >
                    Ask me a question
                  </button>
                )}
                <div className="spacer" />
                <Button
                  disabled={disable || !draft.trim()}
                  onClick={() => ask(stage)}
                >
                  <Send />
                  Send
                </Button>
              </div>
            </div>
          )}
        </div>
        <section className="id-paper">
          <div className="id-tabs">
            {tabs.map(
              ([key, label, Icon]) =>
                (!readOnly || key !== "batch") && (
                  <button
                    key={key}
                    disabled={!!busy}
                    aria-pressed={tab === key}
                    onClick={() => visit(key)}
                  >
                    <Icon />
                    {label}
                  </button>
                ),
            )}
          </div>
          <div className="id-scroll" key={tab}>
            {tab === "plan" && updatePlan && p.approach && (
              <Note>
                Check this approach against the current brief. Ask for a
                revision or confirm it below.
              </Note>
            )}
            {tab === "tasks" && updateTasks && p.steps.length > 0 && (
              <Note>
                Check task coverage and dependencies against the current plan.
              </Note>
            )}
            {pending && (
              <div className="id-pending">
                <strong>
                  {pending.conflict
                    ? "Your edits and the agent’s reply overlap"
                    : "Review proposed revisions"}
                </strong>
                <p>
                  Your version is still saved. Review the suggested
                  replacements.
                </p>
                {Object.entries(pending.patch).map(([k, v]) => (
                  <div key={k}>
                    <h4>{k === "steps" ? "Tasks" : fields[k as Field]}</h4>
                    <p>
                      {typeof v === "string"
                        ? v
                        : v
                            .map(
                              (s) =>
                                s.title +
                                " · " +
                                s.goal +
                                " · " +
                                s.criteria +
                                "\nCovers " +
                                s.covers.join(", ") +
                                (s.needs.length
                                  ? "\nRequires " +
                                    s.needs
                                      .map((n) => n.key + " (" + n.reason + ")")
                                      .join(", ")
                                  : ""),
                            )
                            .join("\n")}
                    </p>
                  </div>
                ))}
                <div className="id-line">
                  <button disabled={!!busy} onClick={() => command("keep")}>
                    Keep my version
                  </button>
                  <Button disabled={!!busy} onClick={() => command("use")}>
                    Use suggestion
                  </Button>
                </div>
              </div>
            )}
            {!readOnly && tab !== "batch" && !pending && record.previous && (
              <div className="id-update">
                <Sparkles />
                <span>
                  Updated{" "}
                  {record.previous.fields
                    .map((k) => (k === "steps" ? "tasks" : fields[k as Field]))
                    .join(", ")}
                </span>
                <button disabled={!!busy} onClick={() => command("undo")}>
                  <Undo2 />
                  Undo
                </button>
              </div>
            )}
            {tab === "batch" ? (
              issue ? (
                <Note>{issue}</Note>
              ) : multi ? (
                <AcrossProjects
                  record={record}
                  projects={projects}
                  busy={disable}
                  back={() => visit("tasks")}
                  save={(list, batch) =>
                    void run("Saving", async () => {
                      const result = await send(owner, {
                        ...ref(),
                        type: "createFeature",
                        projects: list.map(({ id, version }) => ({
                          id,
                          version,
                        })),
                      });
                      await feature(result.feature!, batch);
                    })
                  }
                />
              ) : (
                <Batch
                  key={preview?.ticket ?? "new"}
                  {...{ projects, preview, busy: !!busy }}
                  paper={p}
                  model={idea.model}
                  project={chosen}
                  pick={(id) => {
                    pick(id);
                    review(undefined);
                  }}
                  workspace={(batch) =>
                    void run("Saving", async () => {
                      const project = projects.find((x) => x.id === chosen)!;
                      const result = await send(owner, {
                        type: "saveFeature",
                        ...ref(),
                        project: chosen,
                        projectVersion: project.version,
                      });
                      await feature(result.feature!, batch);
                    })
                  }
                  inspect={() =>
                    void run("Inspecting", async () => {
                      const project = projects.find((x) => x.id === chosen)!;
                      review(
                        (
                          await send(owner, {
                            type: "inspect",
                            ...ref(),
                            project: chosen,
                            projectVersion: project.version,
                          })
                        ).preview,
                      );
                    })
                  }
                  set={(scopes) => review((v) => v && { ...v, scopes })}
                  approve={(scopes) =>
                    void run("Queuing", async () => {
                      const result = await send(owner, {
                        type: "approve",
                        ...ref(),
                        ticket: preview!.ticket,
                        scopes,
                      });
                      await feature(result.feature!);
                    })
                  }
                />
              )
            ) : (
              <>
                {tab === "tasks" ? (
                  <Steps
                    paper={p}
                    scope={selected}
                    locked={readOnly}
                    edit={(steps) => edit({ steps })}
                  />
                ) : (
                  <fieldset disabled={readOnly}>
                    {Object.entries(
                      tab === "brief" ? briefFields : planFields,
                    ).map(([k, label]) => (
                      <label
                        key={k}
                        className={
                          record.previous?.fields.includes(k)
                            ? "id-highlight"
                            : ""
                        }
                      >
                        {label}
                        <textarea
                          value={p[k as Field]}
                          maxLength={4000}
                          placeholder={
                            k === "success"
                              ? "One outcome per line"
                              : k === "questions"
                                ? "What’s still undecided?"
                                : "Add a note…"
                          }
                          rows={1}
                          onChange={(e) => edit({ [k]: e.target.value })}
                        />
                      </label>
                    ))}
                  </fieldset>
                )}
              </>
            )}
          </div>
          {!readOnly && tab !== "batch" && (
            <div className="id-actions">
              {tab === "brief" && canDraft && (
                <button disabled={disable} onClick={draftOne}>
                  Draft one task
                </button>
              )}
              {tab === "brief" ? (
                <Button
                  disabled={disable || !p.goal.trim()}
                  onClick={() => (p.approach ? visit("plan") : ask("plan"))}
                >
                  {p.approach ? "Review plan" : "Draft plan"}
                  <ArrowRight />
                </Button>
              ) : tab === "plan" ? (
                <>
                  <button disabled={disable} onClick={() => ask("plan")}>
                    {p.approach ? "Revise plan" : "Draft plan"}
                  </button>
                  {updatePlan && p.approach.trim() && p.success.trim() ? (
                    <Button
                      disabled={disable}
                      onClick={() => command("confirmPlan")}
                    >
                      <Check />
                      Confirm plan for this brief
                    </Button>
                  ) : (
                    <Button
                      disabled={
                        disable || !p.approach.trim() || !p.success.trim()
                      }
                      onClick={() =>
                        p.steps.length ? visit("tasks") : ask("tasks")
                      }
                    >
                      {p.steps.length ? "Review tasks" : "Break into tasks"}
                      <ArrowRight />
                    </Button>
                  )}
                </>
              ) : (
                <>
                  <button
                    disabled={disable || updatePlan}
                    onClick={() => ask("tasks")}
                  >
                    {p.steps.length ? "Revise tasks" : "Break into tasks"}
                  </button>
                  {updatePlan ? (
                    <button onClick={() => visit("plan")}>
                      Review plan first
                    </button>
                  ) : updateTasks && !!p.steps.length ? (
                    <Button
                      disabled={disable}
                      onClick={() => command("confirmTasks")}
                    >
                      Confirm tasks for this plan
                    </Button>
                  ) : (
                    <Button
                      disabled={disable || !!issue}
                      onClick={() => visit("batch")}
                    >
                      {multi ? "Review projects" : "Connect project"}
                      <ArrowRight />
                    </Button>
                  )}
                </>
              )}
            </div>
          )}
        </section>
      </div>
    </Modal>
  );
}
