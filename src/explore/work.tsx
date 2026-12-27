import { useState } from "react";
import {
  Check,
  ArrowUpRight,
  LoaderCircle,
  FolderGit2,
  ListPlus,
} from "lucide-react";
import { Modal, Note, ProjectPicker, message } from "../issues/components";
import type { DeskState, Scope } from "../issues/types";
import type { Session } from "../shared";
import type { Owner, Work } from "./types";

type Entry = Work & { selected: boolean; scope?: Scope; error?: string };
export function WorkPanel({
  planFeature,
  owner,
  session,
  close,
  refresh,
  openTask,
  openDraft,
}: {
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
  const [edits, set] = useState<Entry[]>([]);
  const [selected, pick] = useState(() =>
    messages
      .map((m, i) => (m.role === "notice" ? -1 : i))
      .filter((i) => i !== -1)
      .slice(-2),
  );
  const [instruction, write] = useState("");
  const [busy, wait] = useState(""),
    [error, warn] = useState("");
  const [picker, choose] = useState<{ state: DeskState; item: Entry }>();
  const items: Entry[] =
    batch?.items.map((item) => {
      const changed = edits.find((x) => x.id === item.id);
      return item.saved
        ? { ...item, selected: false }
        : (changed ?? { ...item, selected: false });
    }) ?? [];
  const chosen = items.filter((x) => x.selected && !x.saved);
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
      const indices = [...selected].sort((a, b) => a - b);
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
        messages: [...selected].sort((a, b) => a - b),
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
  async function save() {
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
    } catch (e) {
      warn(message(e));
    } finally {
      wait("");
    }
  }
  return (
    <Modal title="Turn into work" close={busy ? undefined : close}>
      <div className="i-scroll i-pad x-body">
        {!preview ? (
          <>
            <h2>Choose the discussion</h2>
            <p>
              Only the messages you check and your instructions go into this
              request. Choose up to 12.
            </p>
            {messages.map(
              (m, i) =>
                m.role !== "notice" && (
                  <label className="x-msg" key={i}>
                    <input
                      type="checkbox"
                      disabled={!!busy}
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
                ),
            )}
            <h3>How should we split this up?</h3>
            <textarea
              disabled={!!busy}
              aria-label="Breakdown instructions"
              value={instruction}
              onChange={(e) => write(e.target.value)}
              placeholder="A local task for the fix and a GitHub issue for the follow-up…"
              maxLength={2000}
            />
            {batch && (
              <p>
                A new preview replaces the previous proposals. Saved tasks and
                drafts stay linked to this conversation.
              </p>
            )}
          </>
        ) : (
          <>
            <p>
              Choose what to keep. Saving is local. Planning and publishing are
              separate actions.
            </p>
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
          </>
        )}
        {error && <Note>{error}</Note>}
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
        {!preview && (
          <button
            disabled={!!busy || !selected.length || selected.length > 12}
            onClick={feature}
          >
            Plan a feature
          </button>
        )}
        <button
          className="i-primary"
          disabled={
            !!busy ||
            (preview
              ? !chosen.length
              : !selected.length || selected.length > 12)
          }
          onClick={preview ? save : generate}
        >
          {busy ? <LoaderCircle className="spin" /> : <ListPlus />}
          {busy ||
            (preview
              ? "Save selected (" + chosen.length + ")"
              : "Preview work")}
        </button>
      </div>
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
