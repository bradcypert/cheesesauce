import { useState } from "react";
import {
  Check,
  ChevronDown,
  FolderGit2,
  Layers,
  Sparkles,
  X,
} from "lucide-react";
import { Button, Modal, Note } from "../design/Controls";
import { ProjectMark } from "../workspace/Horizon";
import { ProjectsButton } from "../projects/view";
import type { Project } from "../projects/model";
import type { Idea } from "./model";

type Selection = NonNullable<Idea["scope"]>;
export function scopeLabel(scope: Selection) {
  return !scope.length
    ? "No project"
    : scope.length === 1
      ? scope[0].name
      : scope.length + " projects";
}
export function ProjectScope({
  projects,
  value,
  apply,
  busy,
  current,
  planned = false,
}: {
  projects: Project[];
  value: Selection;
  apply: (ids: string[]) => void;
  busy: boolean;
  current?: string;
  planned?: boolean;
}) {
  const [selection, choose] = useState(value.map((p) => p.id));
  const [filter, search] = useState("");
  const missing = selection.filter((id) => !projects.some((p) => p.id === id));
  const candidates = projects
    .filter((p) => p.name.toLowerCase().includes(filter.trim().toLowerCase()))
    .sort((a, b) => Number(b.id === current) - Number(a.id === current));
  return (
    <div className="nw-picker">
      <p>
        Choose any projects involved, or leave this work independent. You can
        change this later.
      </p>
      {projects.length > 6 && (
        <input
          aria-label="Filter projects"
          placeholder="Find a project"
          value={filter}
          onChange={(e) => search(e.target.value)}
        />
      )}
      <div className="nw-options">
        <button
          aria-pressed={!selection.length}
          disabled={busy}
          onClick={() => choose([])}
        >
          <Layers />
          No project
          <span className="spacer" />
          {!selection.length && <Check />}
        </button>
        {missing.map((id) => (
          <button
            key={id}
            onClick={() => choose(selection.filter((x) => x !== id))}
          >
            {value.find((x) => x.id === id)?.name} · Unavailable · Remove <X />
          </button>
        ))}
        {candidates.map((p) => {
          const on = selection.includes(p.id);
          return (
            <button
              key={p.id}
              aria-pressed={on}
              title={p.root}
              disabled={busy || (!on && selection.length >= 12)}
              onClick={() =>
                choose(
                  on
                    ? selection.filter((id) => id !== p.id)
                    : [...selection, p.id],
                )
              }
            >
              <ProjectMark id={p.id} />
              <strong>{p.name}</strong>
              <small>{p.branch}</small>
              <span className="spacer" />
              {p.id === current && <small>Current</small>}
              {on && <Check />}
            </button>
          );
        })}
      </div>
      {planned && (
        <Note>
          Changing projects keeps your text and tasks. Review the plan again
          before implementation.
        </Note>
      )}
      <div className="id-line">
        <ProjectsButton label="Manage projects" />
        <span className="spacer" />
        <Button
          disabled={busy || !!missing.length}
          onClick={() => apply(selection)}
        >
          {selection.length
            ? "Use " +
              selection.length +
              " project" +
              (selection.length === 1 ? "" : "s")
            : "Use no project"}
        </Button>
      </div>
    </div>
  );
}

export function ScopeButton({
  value,
  projects,
  current,
  busy,
  apply,
  planned,
}: {
  value: Selection;
  projects: Project[];
  current?: string;
  busy: boolean;
  apply: (ids: string[]) => Promise<void> | void;
  planned?: boolean;
}) {
  const [open, show] = useState(false);
  return (
    <>
      <button
        className="nw-choose"
        aria-label={"Choose projects · " + scopeLabel(value)}
        title={value.map((p) => p.name).join(", ") || "Choose projects"}
        disabled={busy}
        onClick={() => show(true)}
      >
        {value.length ? <ProjectMark id={value[0].id} /> : <FolderGit2 />}
        <span>{scopeLabel(value)}</span>
        <ChevronDown />
      </button>
      {open && (
        <Modal
          title="Choose projects"
          className="id-library"
          narrow
          close={busy ? undefined : () => show(false)}
        >
          <ProjectScope
            {...{ projects, value, current, busy, planned }}
            apply={async (ids) => {
              await apply(ids);
              show(false);
            }}
          />
        </Modal>
      )}
    </>
  );
}

export function NewWork({
  projects,
  current,
  busy,
  model,
  submit,
  seed,
  write,
}: {
  projects: Project[];
  current?: string;
  busy: boolean;
  model: string;
  submit: (ask: boolean, ids: string[]) => void;
  seed: string;
  write: (text: string) => void;
}) {
  const [ids, set] = useState<string[]>([]);
  const selected = ids.map(
    (id) => projects.find((p) => p.id === id) ?? { id, name: "Unavailable" },
  );
  const disabled =
    busy ||
    !seed.trim() ||
    ids.some((id) => !projects.some((p) => p.id === id));
  const suggested = projects.find(
    (p) => p.id === current && !ids.includes(p.id),
  );
  return (
    <div className="id-starter nw-start">
      <h2>What would you like to accomplish?</h2>
      <p>Ask a question, explore an idea, or describe a change.</p>
      <div className="nw-composer">
        <textarea
          autoFocus
          maxLength={4000}
          disabled={busy}
          aria-label="Work goal"
          placeholder="I want to…"
          value={seed}
          onChange={(e) => write(e.target.value)}
          onKeyDown={(e) => {
            if (
              !e.nativeEvent.isComposing &&
              (e.ctrlKey || e.metaKey) &&
              e.key === "Enter" &&
              !disabled
            ) {
              e.preventDefault();
              submit(true, ids);
            }
          }}
        />
        <div className="nw-projects">
          <ScopeButton
            value={selected}
            projects={projects}
            busy={busy}
            current={current}
            apply={set}
          />
          {ids.length > 1 &&
            selected.map((p) => (
              <button
                key={p.id}
                disabled={busy}
                aria-label={"Remove " + p.name}
                onClick={() => set(ids.filter((id) => id !== p.id))}
              >
                <ProjectMark id={p.id} />
                {p.name}
                <X />
              </button>
            ))}
          {!ids.length && suggested && (
            <button
              disabled={busy}
              className="nw-suggest"
              onClick={() => set([suggested.id])}
            >
              <ProjectMark id={suggested.id} />
              Include {suggested.name}
            </button>
          )}
        </div>
      </div>
      <p className="nw-disclosure">
        {ids.length
          ? "Only your goal and selected project names go to "
          : "Only your goal goes to "}
        {model} when you start the discussion. No files are shared.
      </p>
      <div className="id-line">
        <button disabled={disabled} onClick={() => submit(false, ids)}>
          Save for later
        </button>
        <span className="spacer" />
        <Button disabled={disabled} onClick={() => submit(true, ids)}>
          <Sparkles />
          Talk it through
        </Button>
      </div>
    </div>
  );
}

export function AcrossProjects({
  record,
  projects,
  busy,
  save,
  back,
}: {
  record: Idea;
  projects: Project[];
  busy: boolean;
  save: (p: Project[], batch: boolean) => void;
  back: () => void;
}) {
  const scope = record.scope!;
  const resolved = scope.flatMap((x) =>
    projects.filter((p) => p.id === x.id && p.name === x.name),
  );
  const steps = record.paper.steps;
  const incomplete =
    steps.some((s) => !s.target) ||
    scope.some((_, i) => !steps.some((s) => s.target === i + 1));
  return (
    <div className="id-batch">
      <h2>Review projects and tasks</h2>
      <p>
        Save one feature across these local branches. The first project anchors
        the feature. You can adjust merge order in the feature editor.
      </p>
      {scope.map(({ id, name }, i) => (
        <div key={id} className="nw-group">
          <strong>
            <ProjectMark id={id} />
            {name}
          </strong>
          <small>
            {resolved.find((p) => p.id === id)?.branch ??
              "Update project selection"}
          </small>
          {steps
            .filter((s) => s.target === i + 1)
            .map((s) => (
              <div key={s.key}>{s.title}</div>
            ))}
        </div>
      ))}
      {incomplete && (
        <Note>
          Assign every task to a project and include work for each selected
          project.
        </Note>
      )}
      <button disabled={busy} onClick={back}>
        Review assignments
      </button>
      <p>
        Saving pins the current commits. Inspection and implementation each wait
        for your decision.
      </p>
      <div className="id-line">
        {[false, true].map((batch) => (
          <Button
            key={String(batch)}
            kind={batch ? "primary" : "secondary"}
            disabled={busy || incomplete || resolved.length !== scope.length}
            onClick={() => save(resolved, batch)}
          >
            {batch ? "Plan remaining tasks" : "Save as feature"}
          </Button>
        ))}
      </div>
    </div>
  );
}
