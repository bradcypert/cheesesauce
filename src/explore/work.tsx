import { AgentPicker, useAgentChoice } from "../tasks/AgentPicker";
import { agentLabel, type Task, type TaskBridge } from "../tasks/types";
import { draftInstruction, PlanFromCommit } from "../tasks/PlanFromCommit";
import { MemoryPicker, useGuidance } from "../memory/view";
import { freshTask } from "./handoff";
import { AgentText } from "../design/Agent";
import { Button, Modal, Note } from "../design/Controls";
import { useState, useRef } from "react";
import { Check, ArrowUpRight, FolderGit2, ListPlus } from "lucide-react";
import { ProjectPicker, message } from "../issues/components";
import type { DeskState, Scope } from "../issues/types";
import type { Session } from "../shared";
import type { Owner, Work } from "./types";

export type Handoff = {
  act: TaskBridge["act"];
  project?: import("../projects/model").Project;
  brief: (picked: number[], seed: string) => void;
};
const modes = { task: "One task", feature: "Feature", mixed: "Tasks & drafts" };
type Entry = Work & { selected: boolean; scope?: Scope; error?: string };
export function WorkPanel({
  handoff,
  planFeature,
  owner,
  session,
  close,
  refresh,
  openTask,
  openDraft,
}: {
  handoff: Handoff;
  planFeature: import("../features/view").Begin;
  owner: Owner;
  session: Session;
  close: () => void;
  refresh: (drafts?: boolean) => Promise<void>;
  openTask: (id: string) => void;
  openDraft: (id: string) => Promise<void>;
}) {
  const { messages, context, batch } = session;
  const [preview, review] = useState(
    batch?.version === context?.version && !!batch,
  );
  const [mode, switchMode] = useState<keyof typeof modes>(
    batch && !batch.single ? "mixed" : "task",
  );
  const saving = useRef(false);
  const [pending, confirm] = useState<{
    task: Task;
    tip: string;
    start: () => Promise<void>;
  }>();
  const [edits, set] = useState<Entry[]>([]);
  const available = messages.flatMap((m, i) =>
    m.role === "notice" ? [] : [i],
  );
  const recent = available.slice(-2);
  const [selected, pick] = useState(() => recent);
  const [expanded, expand] = useState(false);
  const visible = expanded
    ? available
    : available.filter((i) => recent.includes(i) || selected.includes(i));
  const [instruction, write] = useState("");
  const [busy, wait] = useState(""),
    [error, warn] = useState("");
  const [picker, choose] = useState<{ state: DeskState; item: Entry }>();
  const items: Entry[] =
    batch?.items.map((item) => {
      const changed = edits.find((x) => x.id === item.id);
      return item.saved
        ? { ...item, selected: false }
        : (changed ?? { ...item, selected: !!batch.single });
    }) ?? [];
  const chosen = items.filter((x) => x.selected && !x.saved);
  const single =
    chosen.length === 1 && chosen[0].kind === "local" ? chosen[0] : undefined;
  const choice = useAgentChoice(owner);
  const memory = useGuidance(
    owner,
    preview && single ? handoff.project : undefined,
    (single?.title ?? "") + " " + draftInstruction,
    [],
    single?.id ?? "",
  );
  const indices = [...selected].sort((a, b) => a - b);
  const invalid = !indices.length || indices.length > 12;
  function brief() {
    const first = indices
      .map((i) => messages[i])
      .find((m) => m.role === "user");
    handoff.brief(
      indices,
      (instruction.trim() || first?.text || "").slice(0, 4000),
    );
    close();
  }
  function change(item: Entry, update: Partial<Entry>) {
    set((old) => [
      ...old.filter((x) => x.id !== item.id),
      { ...item, error: undefined, ...update },
    ]);
  }
  async function feature() {
    wait("Generating");
    warn("");
    try {
      const { plan, compatible, root } = await window.desktop.explore(owner, {
        type: "planFeature",
        messages: indices,
        instruction,
      });
      planFeature({
        compatible,
        root,
        id: crypto.randomUUID(),
        owner,
        version: context!.version,
        message: indices.at(-1)!,
        plan: plan!,
        base: context!.base,
        name: context!.name,
      });
      close();
    } catch (e) {
      warn(message(e));
    } finally {
      wait("");
    }
  }
  async function generate() {
    wait("Generating");
    warn("");
    try {
      await window.desktop.explore(owner, {
        type: "propose",
        messages: indices,
        single: mode === "task",
        instruction,
      });
      await refresh();
      set([]);
      review(true);
    } catch (e) {
      warn(message(e));
    } finally {
      wait("");
    }
  }
  async function destination(item: Entry) {
    wait("Loading");
    warn("");
    try {
      choose({ item, state: await window.desktop.issues("state", undefined) });
    } catch (e) {
      warn(message(e));
    } finally {
      wait("");
    }
  }
  async function plan(task: Task, confirmedBase?: string) {
    confirm(undefined);
    wait("Starting plan");
    try {
      await handoff.act({
        type: "discuss",
        id: task.id,
        version: task.version,
        plan: task.plan,
        executor: choice.selected,
        memory: memory.selection,
        instruction: draftInstruction,
        confirmedBase,
      });
      openTask(task.id);
      close();
    } catch (e) {
      warn("Task saved. " + message(e));
    } finally {
      wait("");
    }
  }
  async function save(andPlan = false) {
    if (saving.current) return;
    saving.current = true;
    wait("Saving");
    warn("");
    let failed = 0;
    try {
      for (const item of chosen) {
        try {
          if (item.kind !== "local" && !item.scope)
            throw Error("Choose a destination first.");
          await window.desktop.explore(owner, {
            type: "keep",
            item,
            scope: item.scope,
          });
          change(item, { saved: true, selected: false });
        } catch (e) {
          failed++;
          change(item, { error: message(e) });
        }
      }
      await refresh(chosen.some((item) => item.kind !== "local"));
      if (failed)
        warn(
          "Some items could not be saved. Review the highlighted items and retry.",
        );
      else if (andPlan && single) {
        const { tasks, tip } = await handoff.act({
          type: "checkBase",
          id: single.id,
        });
        const task = freshTask(tasks, owner, single, context!.base.sha);
        if (!tip)
          throw Error("Open the saved task to check its starting commit.");
        if (tip !== task.base.sha || task.sourceSession?.edits)
          confirm({ task, tip, start: () => plan(task, tip) });
        else await plan(task);
      }
    } catch (e) {
      warn(message(e));
    } finally {
      saving.current = false;
      wait("");
    }
  }
  return (
    <Modal title="Turn into work" close={busy ? undefined : close}>
      <div
        key={preview ? "preview" : "choose"}
        className="i-scroll i-pad x-body"
      >
        {!preview ? (
          <>
            <div className="x-modes" role="group" aria-label="Work type">
              {(Object.keys(modes) as (keyof typeof modes)[]).map((key) => (
                <button
                  key={key}
                  disabled={!!busy}
                  aria-pressed={key === mode}
                  onClick={() => switchMode(key)}
                >
                  {modes[key]}
                </button>
              ))}
            </div>
            <p>
              {mode === "task"
                ? "Preview one editable local task, then save it or ask for a plan."
                : mode === "mixed"
                  ? "Choose a mix of local tasks and private GitHub or Linear drafts. Nothing gets published."
                  : "Preview linked tasks, then approve the remaining work together or plan each task separately. Start with a brief if you want to explore the idea first."}
            </p>
            {mode !== "mixed" && (
              <div className="x-base">
                {context!.name} · {context!.base.sha.slice(0, 8)} · Committed
                code only
                {context!.edits.length
                  ? " · Local edits excluded (" + context!.edits.length + ")"
                  : ""}
              </div>
            )}
            <h3>
              Discussion <small>{selected.length}/12 selected</small>
            </h3>
            <p>
              Only checked messages and your instructions go into the request.
            </p>
            {available.length > 2 && (
              <button
                className="x-earlier"
                disabled={!!busy}
                aria-expanded={expanded}
                onClick={() => expand(!expanded)}
              >
                {expanded
                  ? "Show recent and selected only"
                  : "Show all " + available.length + " messages"}
              </button>
            )}
            {visible.map((i) => {
              const m = messages[i];
              return (
                <label className="x-msg" key={i}>
                  <input
                    type="checkbox"
                    disabled={
                      !!busy || (selected.length >= 12 && !selected.includes(i))
                    }
                    checked={selected.includes(i)}
                    onChange={() =>
                      pick((old) =>
                        old.includes(i)
                          ? old.filter((n) => n !== i)
                          : [...old, i],
                      )
                    }
                  />
                  <span>
                    <b>{m.role === "user" ? "You" : "Agent"}</b>
                    {m.text}
                  </span>
                </label>
              );
            })}
            <h3>
              {mode === "task"
                ? "What should this task cover?"
                : "How should we split this up?"}
            </h3>
            <AgentText
              disabled={!!busy}
              aria-label="Breakdown instructions"
              value={instruction}
              onChange={(e) => write(e.target.value)}
              placeholder={
                mode === "task"
                  ? "Focus on the smallest fix and a regression test…"
                  : mode === "feature"
                    ? "Start with the data model, then build the editor…"
                    : "A local task for the fix and a GitHub issue for the follow-up…"
              }
              maxLength={2000}
            />
            {batch && mode !== "feature" && (
              <p>
                A new preview replaces the previous proposals. Saved tasks and
                drafts stay linked to this conversation.
              </p>
            )}
          </>
        ) : (
          <>
            {!batch?.single && (
              <p>
                Choose what to keep. Tasks and issue drafts are saved locally.
              </p>
            )}
            {items.map((item) => (
              <div
                key={item.id}
                className={"x-item" + (item.selected ? " picked" : "")}
              >
                {item.saved ? (
                  <div className="i-line">
                    <Check />
                    <span>{item.title}</span>
                    <button
                      onClick={async () => {
                        try {
                          if (item.kind === "local") openTask(item.id);
                          else await openDraft(item.id);
                          close();
                        } catch (e) {
                          warn(message(e));
                        }
                      }}
                      disabled={!!busy}
                    >
                      Open {item.kind === "local" ? "task" : "draft"}
                      <ArrowUpRight />
                    </button>
                  </div>
                ) : (
                  <fieldset disabled={!!busy}>
                    {!batch?.single && (
                      <div className="i-line">
                        <label>
                          <input
                            type="checkbox"
                            aria-label={"Keep " + item.title}
                            checked={item.selected}
                            onChange={() =>
                              change(item, { selected: !item.selected })
                            }
                          />
                          Keep
                        </label>
                        <div className="spacer" />
                        <select
                          aria-label="Work type"
                          value={item.kind}
                          onChange={(e) =>
                            change(item, {
                              kind: e.target.value as Work["kind"],
                              scope: undefined,
                            })
                          }
                        >
                          <option value="local">Local task</option>
                          <option value="github">GitHub issue draft</option>
                          <option value="linear">Linear issue draft</option>
                        </select>
                      </div>
                    )}
                    <label>
                      Title
                      <input
                        maxLength={256}
                        value={item.title}
                        onChange={(e) =>
                          change(item, { title: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      Goal
                      <textarea
                        value={item.goal}
                        onChange={(e) => change(item, { goal: e.target.value })}
                      />
                    </label>
                    <label>
                      Acceptance criteria
                      <textarea
                        value={item.criteria}
                        onChange={(e) =>
                          change(item, { criteria: e.target.value })
                        }
                      />
                    </label>
                    {item.kind === "local" ? (
                      <small>
                        {context!.name} · {context!.base.sha.slice(0, 8)} ·
                        committed code only
                        {context!.edits.length
                          ? " · Local edits excluded (" +
                            context!.edits.length +
                            ")"
                          : ""}
                      </small>
                    ) : (
                      <button onClick={() => destination(item)}>
                        <FolderGit2 />
                        {item.scope
                          ? item.scope.project.name +
                            " · @" +
                            item.scope.user.name +
                            " · " +
                            (item.scope.project.visibility ??
                              (item.scope.project.private
                                ? "Private"
                                : "Public"))
                          : "Choose " +
                            (item.kind === "github" ? "repository" : "team")}
                      </button>
                    )}
                    {item.error && <Note>{item.error}</Note>}
                  </fieldset>
                )}
              </div>
            ))}
            {single && (
              <div className="x-planning">
                <AgentPicker
                  value={choice}
                  disabled={!!busy}
                  label="Plan and implement with"
                />
                <MemoryPicker
                  choice={memory}
                  agent={choice.selected && agentLabel(choice.selected)}
                />
                <p>
                  Drafting shares the task and relevant committed code with the
                  agent. You approve the plan before any edits.
                </p>
              </div>
            )}
          </>
        )}
        {error && <Note tone="danger">{error}</Note>}
      </div>
      <div className="x-footer">
        {busy === "Generating" ? (
          <button onClick={() => window.desktop.invoke({ type: "stop" })}>
            Stop
          </button>
        ) : preview ? (
          <button disabled={!!busy} onClick={() => review(false)}>
            Choose messages
          </button>
        ) : (
          <button onClick={close} disabled={!!busy}>
            Cancel
          </button>
        )}
        <div className="spacer" />
        {!preview && mode === "feature" && (
          <button disabled={!!busy || invalid} onClick={brief}>
            Start with a brief
          </button>
        )}
        {preview && single && (
          <button disabled={!!busy} onClick={() => save()}>
            Save for later
          </button>
        )}
        {(!preview || items.some((item) => !item.saved) || busy) && (
          <Button
            busy={!!busy}
            disabled={
              preview
                ? !chosen.length ||
                  (!!single && (!choice.ready || memory.blocked))
                : invalid
            }
            onClick={() =>
              preview
                ? save(!!single)
                : mode === "feature"
                  ? feature()
                  : generate()
            }
          >
            {!busy && <ListPlus />}
            {busy ||
              (preview
                ? single
                  ? "Save & draft plan"
                  : "Save selected (" + chosen.length + ")"
                : mode === "task"
                  ? "Preview task"
                  : mode === "feature"
                    ? "Plan a feature"
                    : "Preview work")}
          </Button>
        )}
      </div>
      {pending && (
        <PlanFromCommit
          task={pending.task}
          tip={pending.tip}
          start={pending.start}
          close={() => confirm(undefined)}
        />
      )}
      {picker && (
        <ProjectPicker
          providers={picker.state.providers.filter(
            (p) => p.id === picker.item.kind,
          )}
          close={() => choose(undefined)}
          configured={(state) => {
            choose({ ...picker, state });
            void refresh(true).catch((e) => warn(message(e)));
          }}
          connect={async (provider, project) => {
            const scope = await window.desktop.issues("destination", {
              provider,
              project,
            });
            change(picker.item, { scope });
            choose(undefined);
          }}
        />
      )}
    </Modal>
  );
}
