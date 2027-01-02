import { AgentText } from "../design/Agent";
import { Button, Modal, Note } from "../design/Controls";
import { Screen } from "../workspace/Screen";
import { ProjectSelect } from "../projects/view";
import { Discovery } from "./discovery";
import { BreakdownReview, ContextPreview } from "./plan";
import { useEffect, useState, useRef } from "react";
import {
  ArrowRight,
  Check,
  GitFork,
  Plus,
  Search,
  Sparkles,
  X,
  LoaderCircle,
} from "lucide-react";
import type { Owner } from "../explore/types";
import type { Scope, Issue, Comment } from "../issues/types";
import type { Task, Repository } from "../tasks/types";
import { message, Rich, shortTime } from "../issues/components";
import { Editor } from "../features/editor";
import { CoverageView } from "./coverage";
import {
  reconcile,
  validateProposal,
  type Draft,
  type Request,
  type Result,
  type Proposal,
} from "./model";

type Props = {
  owner: Owner;
  scope: Scope;
  selected: Issue[];
  tasks: Task[];
  open: (id: string, batch?: boolean) => Promise<void>;
  single: (issue: Issue) => void;
};
const reference = ({ id, key }: Issue) => ({ id, key });
export function BacklogButton(props: Props) {
  const { owner, scope, selected } = props;
  const [visible, show] = useState(false),
    [index, set] = useState<Result>();
  const id = selected.length === 1 ? selected[0].id : undefined;
  useEffect(() => {
    if (visible) return;
    let live = true;
    set(undefined);
    void window.desktop
      .backlog(owner, scope, { type: "index", issue: id })
      .then((r) => {
        if (live) set(r);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [
    visible,
    id,
    owner.account,
    owner.provider,
    scope.user.id,
    scope.project.id,
  ]);
  return (
    <>
      {index?.features?.map((id, i) => (
        <button key={id} onClick={() => props.open(id)}>
          Open feature{index.features!.length > 1 ? " " + (i + 1) : ""}
        </button>
      ))}
      <button
        disabled={!selected.length && !index?.count}
        onClick={() => show(true)}
      >
        <GitFork />
        {index?.count ? "Resume plan (" + index.count + ")" : "Plan a feature"}
      </button>
      {visible && <Planner {...props} close={() => show(false)} />}
    </>
  );
}
type Tab = "Sources" | "Plan" | "Coverage" | "Save";
function Planner({
  owner,
  scope,
  selected,
  tasks,
  open,
  close,
  single,
}: Props & { close: () => void }) {
  const [draft, set] = useState<Draft>(),
    [tab, go] = useState<Tab>("Sources"),
    [error, warn] = useState(""),
    [busy, wait] = useState(false);
  const [missing, block] = useState<Result["missing"]>();
  const [changed, changes] = useState<Issue[]>([]),
    [list, results] = useState<Result>(),
    [focus, pick] = useState("");
  const [discussion, comments] = useState<{
      id: string;
      items: Comment[];
      partial?: boolean;
    }>(),
    [repo, choose] = useState<Repository>(),
    [branch, base] = useState(0),
    [ack, confirm] = useState(false),
    [compatible, allow] = useState<string[]>([]);
  const [editKey, editStep] = useState<string>(),
    [edit, editor] = useState<Proposal>(),
    [preview, review] = useState(false),
    [discard, ask] = useState<Request>();
  const saved = useRef<Draft | undefined>(undefined);
  const saving = useRef<Promise<void> | undefined>(undefined);
  const d = draft,
    p = d?.proposal,
    b = repo?.branches[branch];
  const current = d?.sources.find((s) => s.issue.id === focus) ?? d?.sources[0];
  const dirty = d !== saved.current;
  const mismatch =
    scope.provider !== "github" ||
    repo?.remote?.toLowerCase() !== scope.project.name.toLowerCase();
  const refs = selected.filter(
    (i) => !d?.sources.some((s) => s.issue.id === i.id),
  );
  const bridge = (r: Request, prior?: Pick<Draft, "id" | "revision">) =>
    window.desktop.backlog(
      owner,
      scope,
      r,
      prior && { id: prior.id, revision: prior.revision },
    );
  function sync(value: Draft) {
    set(value);
    saved.current = value;
  }
  function hideSources() {
    set(undefined);
    saved.current = undefined;
    results(undefined);
    comments(undefined);
    review(false);
    editor(undefined);
    changes([]);
    ask(undefined);
    go("Sources");
  }
  // An action taken while a save is in flight must use its new revision.
  // Keep typing responsive and never replace a later edit with an older one.
  async function persist(value: Draft) {
    await saving.current;
    if (saved.current === value || !saved.current) return;
    const pending = bridge(
      {
        type: "edit",
        changes: { goal: value.goal, proposal: value.proposal },
      },
      saved.current,
    ).then((r) => {
      if (saved.current?.id !== value.id) return;
      const next = { ...value, revision: r.revision! };
      saved.current = next;
      set((current) => (current === value ? next : current));
    });
    saving.current = pending;
    try {
      await pending;
    } finally {
      if (saving.current === pending) saving.current = undefined;
    }
  }
  useEffect(() => {
    if (!d || !dirty || busy) return;
    const timer = setTimeout(() => {
      void persist(d).catch((e) => {
        warn(message(e));
        hideSources();
      });
    }, 450);
    return () => clearTimeout(timer);
  }, [d, dirty, busy]);
  async function run(req: Request | "close", force = false, batch = false) {
    if (busy) return;
    if (
      p &&
      req !== "close" &&
      ["add", "remove", "acceptSource", "discard"].includes(req.type) &&
      !force
    ) {
      ask(req);
      return;
    }
    wait(true);
    warn("");
    ask(undefined);
    try {
      if (d && dirty && (req === "close" || req.type !== "discard"))
        await persist(d);
      else await saving.current;
      const prior = saved.current;
      if (req === "close") {
        close();
        return true;
      }
      let value = await bridge(
        req,
        req.type === "omitMissing" ? missing : prior,
      );
      block(value.missing);
      if (value.missing) {
        hideSources();
        return;
      }
      if (req.type === "open" && value.created && selected.length) {
        sync(value.draft!);
        value = await bridge(
          { type: "add", items: selected.map(reference) },
          value.draft,
        );
      }
      if (req.type === "discard") {
        close();
        return;
      }
      if (value.saved) {
        await open(value.saved, batch);
        close();
        return;
      }
      if (value.draft) sync(value.draft);
      if (value.changed) changes(value.changed);
      if (req.type === "acceptSource" || req.type === "remove")
        changes(changed.filter((i) => i.id !== req.id));
      if (req.type === "comments" && !req.selected)
        comments({
          id: req.id,
          items: value.comments!,
          partial: value.partial,
        });
      if (value.candidates)
        results({ ...value, partial: value.partial ?? list?.partial });
      else if (req.type === "add" && list?.candidates) {
        const rest = list.candidates.filter(
          (c) => !req.items.some((i) => i.id === c.issue.id),
        );
        results(
          rest.length ? { candidates: rest, partial: list.partial } : undefined,
        );
      } else if (req.type !== "comments" || req.selected) results(undefined);
      if (req.type === "add") pick(req.items.at(-1)?.id ?? "");
      if (req.type === "apply" || req.type === "plan") {
        go("Plan");
        review(false);
      }
      if (req.type === "choose" && value.repo) {
        choose(value.repo);
        base(0);
        confirm(false);
        allow(value.compatible ?? []);
      }
    } catch (e) {
      warn(message(e));
      if (req !== "close" && req.type !== "open") {
        const latest = await bridge({ type: "open" }).catch(() => undefined);
        if (!latest || latest.missing) {
          block(latest?.missing);
          hideSources();
        } else if (latest.changed?.length) {
          changes(latest.changed);
          go("Sources");
          review(false);
        }
      }
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    void run({ type: "open" });
  }, []);
  useEffect(() => {
    if (!d || busy || dirty) return;
    let live = true;
    const check = async () => {
      if (document.hidden || saving.current) return;
      try {
        const r = await bridge({ type: "open" });
        if (live && r.missing) {
          block(r.missing);
          hideSources();
        } else if (live) changes(r.changed ?? []);
      } catch (e) {
        if (live) {
          warn(message(e));
          hideSources();
        }
      }
    };
    const timer = setInterval(check, 120000);
    document.addEventListener("visibilitychange", check);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [d, busy, dirty]);
  function modify(proposal: Proposal) {
    set({ ...d!, proposal });
  }
  const invalid = () => {
    try {
      validateProposal(p!, d!.sources);
      return "";
    } catch (e) {
      return message(e);
    }
  };
  return (
    <Screen
      title="Plan from backlog"
      hold={dirty}
      close={busy ? undefined : () => run("close")}
    >
      <div className="bl">
        <div className="bl-head i-line">
          <div>
            <strong>{scope.project.title ?? scope.project.name}</strong>
            <small>
              {scope.provider} · {scope.user.name} ·{" "}
              {scope.project.visibility ??
                (scope.project.private ? "Private" : "Public")}
            </small>
          </div>
          <div className="spacer" />
          {(["Sources", "Plan", "Coverage", "Save"] as Tab[]).map((t) => (
            <button
              key={t}
              disabled={
                busy || (t !== "Sources" && (!p || (!!d?.next && t !== "Plan")))
              }
              aria-pressed={tab === t}
              onClick={() => go(t)}
            >
              {t}
              {t === "Sources" && d ? " (" + d.sources.length + ")" : ""}
              {t === "Coverage" &&
                p?.coverage.some((c) => c.kind === "review") &&
                " · Review"}
            </button>
          ))}
        </div>
        {error && (
          <Note tone="danger" clear={() => warn("")}>
            {error}
          </Note>
        )}
        {changed.length > 0 && d && (
          <Note>
            Source changes need review. Open Sources and check{" "}
            {changed.map((i) => i.display).join(", ")}.
          </Note>
        )}
        {!d ? (
          <div className="bl-page">
            {busy ? (
              "Checking sources…"
            ) : (
              <>
                {missing && (
                  <>
                    <h2>Some sources are unavailable</h2>
                    <p>
                      The tracker could not find selection{" "}
                      {missing.positions.join(", ")}. An issue may have moved or
                      your access may have changed. Your draft stays private
                      until you reconnect or remove the missing sources.
                    </p>
                    <button
                      onClick={() =>
                        ask({
                          type: "omitMissing",
                          positions: missing.positions,
                        })
                      }
                    >
                      Remove unavailable sources
                    </button>
                  </>
                )}
                <button onClick={() => run({ type: "open" })}>
                  Recheck access
                </button>
              </>
            )}
          </div>
        ) : (
          <div className="bl-content" inert={busy}>
            {tab === "Sources" ? (
              <div className="bl-split">
                <div className="bl-rail">
                  <div className="i-line">
                    <strong>Included</strong>
                    <div className="spacer" />
                    <small>{d.sources.length} / 30</small>
                  </div>
                  {!!refs.length && (
                    <button
                      onClick={() =>
                        run({ type: "add", items: refs.map(reference) })
                      }
                    >
                      <Plus />
                      Include {refs.length} from inbox
                    </button>
                  )}
                  {d.sources.map((s) => (
                    <button
                      key={s.issue.id}
                      aria-pressed={s === current && !list}
                      onClick={() => {
                        pick(s.issue.id);
                        results(undefined);
                        comments(undefined);
                      }}
                    >
                      <b>{s.issue.display}</b>
                      {s.issue.title}
                      <small>
                        {changed.some((i) => i.id === s.issue.id)
                          ? "Review changes"
                          : s.comments.length
                            ? s.comments.length +
                              (s.comments.length === 1
                                ? " comment included"
                                : " comments included")
                            : (s.issue.statusName ?? s.issue.state)}
                      </small>
                    </button>
                  ))}
                  <button
                    className="bl-find"
                    aria-pressed={!!list}
                    onClick={() => results({})}
                  >
                    <Search />
                    Find related issues
                  </button>
                </div>
                <div
                  className="bl-page"
                  key={list ? "list" : current?.issue.id}
                >
                  {list ? (
                    <Discovery
                      project={scope.project.name}
                      list={list}
                      count={d.sources.length}
                      stale={!!changed.length}
                      run={run}
                      clear={() => results({})}
                    />
                  ) : current ? (
                    <>
                      <div className="i-line">
                        <b>{current.issue.display}</b>
                        <small>
                          {current.issue.statusName ?? current.issue.state} ·{" "}
                          <time title={current.issue.updated}>
                            Updated · {shortTime(current.issue.updated)}
                          </time>
                        </small>
                        <div className="spacer" />
                        <button
                          onClick={() =>
                            run({ type: "remove", id: current.issue.id })
                          }
                        >
                          <X />
                          Remove
                        </button>
                      </div>
                      <h2>{current.issue.title}</h2>
                      <Rich text={current.issue.body || "No description"} />
                      {changed
                        .filter((i) => i.id === current.issue.id)
                        .map((i) => (
                          <div key={i.id} className="bl-questions">
                            <strong>Latest source · {i.title}</strong>
                            <p>{i.body}</p>
                            <button
                              onClick={() =>
                                run({
                                  type: "acceptSource",
                                  id: i.id,
                                  before: i,
                                })
                              }
                            >
                              Use updated source and reselect comments
                            </button>
                          </div>
                        ))}
                      <h3>Discussion</h3>
                      <small>Only the comments you select are included.</small>
                      {!discussion || discussion.id !== current.issue.id ? (
                        <>
                          <button
                            onClick={() =>
                              run({ type: "comments", id: current.issue.id })
                            }
                          >
                            Review comments ({current.issue.comments}
                            {current.issue.moreComments ? "+" : ""})
                          </button>
                          {current.comments.map((c, i) => (
                            <blockquote key={i}>
                              {c.author} · {c.text}
                            </blockquote>
                          ))}
                        </>
                      ) : (
                        <>
                          {discussion.partial && (
                            <small>Only the first page is available.</small>
                          )}
                          {discussion.items.length === 0 && <p>No comments</p>}
                          {discussion.items.map((c, i) => {
                            const checked = current.comments.some(
                              (x) => JSON.stringify(x) === JSON.stringify(c),
                            );
                            return (
                              <label key={i} className="bl-comment">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => {
                                    const selected = checked
                                      ? current.comments.filter(
                                          (x) =>
                                            JSON.stringify(x) !==
                                            JSON.stringify(c),
                                        )
                                      : [...current.comments, c];
                                    const req: Request = {
                                      type: "comments",
                                      id: current.issue.id,
                                      selected,
                                    };
                                    if (p) ask(req);
                                    else void run(req);
                                  }}
                                />
                                <span>
                                  <strong>{c.author}</strong>
                                  <p>{c.text}</p>
                                </span>
                              </label>
                            );
                          })}
                        </>
                      )}
                      {d.sources.length === 1 && (
                        <button
                          disabled={!!changed.length}
                          onClick={async () => {
                            if (await run("close")) single(current.issue);
                          }}
                        >
                          Plan just this issue
                          <ArrowRight />
                        </button>
                      )}
                    </>
                  ) : (
                    <p>Find issues to include in this feature.</p>
                  )}
                </div>
              </div>
            ) : tab === "Coverage" && p ? (
              <CoverageView proposal={p} sources={d.sources} update={modify} />
            ) : tab === "Plan" && p ? (
              <BreakdownReview
                draft={d}
                edit={() => editor(p)}
                coverage={() => go("Coverage")}
                sourceIssue={(id) => {
                  pick(id);
                  results(undefined);
                  go("Sources");
                }}
              />
            ) : p ? (
              <div className="bl-page">
                <h2>{p.plan.title}</h2>
                <p>
                  {p.plan.steps.length} tasks ·{" "}
                  {p.coverage.filter((c) => c.kind === "full").length} fully
                  covered issues ·{" "}
                  {
                    p.plan.steps.filter(
                      (s) => !p.coverage.some((c) => c.steps.includes(s.key)),
                    ).length
                  }{" "}
                  local tasks
                </p>
                {invalid() && <Note>{invalid()}</Note>}
                <h3>Starting point</h3>
                <p>
                  Save the plan to a trusted checkout. Coding begins only after
                  you approve individual task plans.
                </p>
                <ProjectSelect
                  scope={scope}
                  selected={repo?.root}
                  choose={(p) =>
                    run({
                      type: "choose",
                      project: { id: p.id, version: p.version },
                    })
                  }
                />
                <button onClick={() => run({ type: "choose" })}>
                  Choose checkout
                </button>
                {repo && (
                  <>
                    <p>
                      {repo.root} · {repo.remote ?? "No GitHub origin"}
                    </p>
                    <select
                      aria-label="Starting branch"
                      value={branch}
                      onChange={(e) => {
                        base(Number(e.target.value));
                        confirm(false);
                      }}
                    >
                      {repo.branches.map((x, i) => (
                        <option key={x.name} value={i}>
                          {x.name} · {x.sha.slice(0, 10)}
                        </option>
                      ))}
                    </select>
                    {mismatch && (
                      <label className="bl-comment">
                        <input
                          type="checkbox"
                          checked={ack}
                          onChange={(e) => confirm(e.target.checked)}
                        />
                        {scope.provider === "github"
                          ? "The origin differs from " +
                            scope.project.name +
                            ". "
                          : ""}
                        Use this checkout for {scope.project.name}.
                      </label>
                    )}
                    {compatible.length > 0 && (
                      <button onClick={() => editor(p)}>
                        Review compatible existing tasks
                      </button>
                    )}
                  </>
                )}
                <p>
                  Saving keeps this feature on your desktop. It won’t create a
                  parent issue, post updates or start a run.
                </p>
              </div>
            ) : null}
          </div>
        )}
        {d && (
          <div className="bl-foot">
            {(tab === "Sources" || tab === "Plan") && !d.next && (
              <AgentText
                rows={2}
                aria-label="Feature guidance"
                disabled={busy}
                maxLength={8000}
                value={d.goal}
                onChange={(e) => {
                  set({ ...d, goal: e.target.value });
                  if (list?.ticket) results({});
                }}
                placeholder={
                  p
                    ? "Answer a question or describe a revision…"
                    : "What should these issues accomplish together?"
                }
              />
            )}
            <div className="i-line">
              {busy ? (
                <>
                  <LoaderCircle className="spin" />
                  Checking…
                </>
              ) : (
                <>
                  <button onClick={() => ask({ type: "discard" })}>
                    Discard draft
                  </button>
                  <button onClick={() => run("close")}>Save for later</button>
                  <small aria-live="polite">
                    {dirty ? "Saving…" : "Saved locally"}
                  </small>
                  <div className="spacer" />
                  {d.next ? (
                    <>
                      <button onClick={() => run({ type: "reject" })}>
                        Keep current
                      </button>
                      <Button onClick={() => run({ type: "apply" })}>
                        Use revision
                      </Button>
                    </>
                  ) : tab === "Save" ? (
                    <>
                      {[true, false].map((batch) => (
                        <Button
                          key={String(batch)}
                          kind={batch ? "secondary" : "primary"}
                          disabled={
                            !b ||
                            !!changed.length ||
                            !!invalid() ||
                            (mismatch && !ack)
                          }
                          onClick={() =>
                            run(
                              {
                                type: "save",
                                ticket: repo!.ticket,
                                branch: b!.name,
                                sha: b!.sha,
                                acknowledge: ack,
                              },
                              false,
                              batch,
                            )
                          }
                        >
                          {batch ? (
                            "Plan remaining tasks"
                          ) : (
                            <>
                              <Check />
                              Save feature
                            </>
                          )}
                        </Button>
                      ))}
                    </>
                  ) : tab === "Coverage" ? (
                    <Button onClick={() => go("Save")}>
                      Choose checkout
                      <ArrowRight />
                    </Button>
                  ) : (
                    <Button
                      disabled={!d.sources.length || !!changed.length}
                      onClick={() => review(true)}
                    >
                      <Sparkles />
                      {p ? "Preview revision" : "Preview agent context"}
                    </Button>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </div>
      {discard && (
        <Modal narrow title="Reset the breakdown?" close={() => ask(undefined)}>
          <div className="i-pad">
            <p>
              {discard.type === "discard"
                ? "Discard the saved selection, guidance and draft for this project?"
                : discard.type === "omitMissing"
                  ? "Remove the unavailable sources from your local selection and clear the breakdown? Your guidance and other issues will stay here."
                  : "Changing the source material clears the current breakdown and its revisions. Your guidance stays here."}
            </p>
            <div className="i-line">
              <button onClick={() => ask(undefined)}>Cancel</button>
              <Button
                kind={discard.type === "discard" ? "danger" : "primary"}
                onClick={() => run(discard, true)}
              >
                {discard.type === "discard" ? "Discard" : "Change sources"}
              </Button>
            </div>
          </div>
        </Modal>
      )}
      {preview && d && (
        <ContextPreview
          draft={d}
          model={owner.model}
          close={() => review(false)}
          submit={() => {
            review(false);
            void run({ type: "plan" });
          }}
        />
      )}
      {edit && d && (
        <Editor
          planning
          draft={{
            id: d.id,
            owner,
            version: "",
            message: 0,
            key: editKey,
            root: repo?.root,
            base: b ?? { name: "", sha: "" },
            name: repo?.root ?? "Local draft · Choose a checkout before saving",
            compatible,
            plan: edit.plan,
          }}
          tasks={tasks}
          close={() => editor(undefined)}
          update={(value) => {
            editStep(value.key);
            editor(reconcile(edit, value.plan));
          }}
          save={async (plan) => {
            modify(reconcile(edit, plan));
            editor(undefined);
          }}
        />
      )}
    </Screen>
  );
}
