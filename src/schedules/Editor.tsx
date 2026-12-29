import { useState, useContext } from "react";
import { CalendarClock, ShieldCheck } from "lucide-react";
import { Button, Note } from "../design/Controls";
import { MemoryPicker, useGuidance, useLibrary } from "../memory/view";
import {
  AgentContext,
  AgentPicker,
  useAgentChoice,
} from "../tasks/AgentPicker";
import { agentLabel, type Task, type TaskBridge } from "../tasks/types";
import type { Project } from "../projects/model";
import { message } from "../issues/components";
import { calendar, when, type Calendar } from "./time";
import type { Recipe, Routine, Sample } from "./model";

const weekdays = [1, 2, 3, 4, 5],
  daily = [...weekdays, 6, 0];
const labels = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
const lines = (text: string) =>
  text
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
function Dates({ value }: { value: Calendar }) {
  try {
    const next = calendar(value);
    let date = Date.now();
    return (
      <div className="s-dates">
        <CalendarClock />
        <div>
          <strong>Next three starts</strong>
          {[1, 2, 3].map((i) => {
            const n = next(date);
            date = n.at;
            return (
              <div key={i}>
                {n.skipped
                  ? new Date(n.at).toLocaleDateString(undefined, {
                      timeZone: value.zone,
                    }) +
                    " · " +
                    value.time +
                    " skipped by clock change"
                  : when({ ...n, zone: value.zone })}
              </div>
            );
          })}
        </div>
      </div>
    );
  } catch {
    return <small>Choose a valid time zone, time and at least one day.</small>;
  }
}
function Timing({
  value,
  change,
}: {
  value: Calendar;
  change: (c: Calendar) => void;
}) {
  const [mode, pick] = useState(
    value.days.length === 7
      ? "Daily"
      : value.days.length === 5 && weekdays.every((d) => value.days.includes(d))
        ? "Weekdays"
        : "Weekly",
  );
  const [zones] = useState(() => [
    ...new Set([value.zone, "UTC", ...Intl.supportedValuesOf("timeZone")]),
  ]);
  return (
    <>
      <div className="s-row">
        <label>
          Repeat
          <select
            value={mode}
            onChange={(e) => {
              pick(e.target.value);
              change({
                ...value,
                days:
                  e.target.value === "Daily"
                    ? daily
                    : e.target.value === "Weekdays"
                      ? weekdays
                      : [value.days[0] ?? 1],
              });
            }}
          >
            {["Daily", "Weekdays", "Weekly"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <label>
          Time
          <input
            type="time"
            value={value.time}
            onChange={(e) => change({ ...value, time: e.target.value })}
          />
        </label>
      </div>
      {mode === "Weekly" && (
        <div className="s-days" role="group" aria-label="Days of the week">
          {daily.map((d) => {
            const on = value.days.includes(d);
            return (
              <button
                key={d}
                aria-label={labels[d]}
                aria-pressed={on}
                onClick={() =>
                  change({
                    ...value,
                    days: on
                      ? value.days.filter((n) => n !== d)
                      : [...value.days, d],
                  })
                }
              >
                {labels[d].slice(0, 3)}
              </button>
            );
          })}
        </div>
      )}
      <label>
        Time zone
        <select
          value={value.zone}
          onChange={(e) => change({ ...value, zone: e.target.value })}
        >
          {zones.map((z) => (
            <option key={z}>{z}</option>
          ))}
        </select>
      </label>
      <Dates value={value} />
    </>
  );
}
export function Editor({
  project,
  seed,
  prior,
  model,
  act,
  back,
}: {
  project: Project;
  seed?: Task;
  prior?: Routine;
  model: string;
  act: TaskBridge["act"];
  back: () => void;
}) {
  const { owner } = useLibrary(),
    initial = prior?.recipe,
    plan = initial?.plan ?? seed?.plan;
  const choice = useAgentChoice(
    initial?.executor ?? seed ?? { ...owner, model },
  );
  const [title, name] = useState(initial?.title ?? seed?.issue.title ?? ""),
    [body, write] = useState(plan?.body ?? ""),
    [files, paths] = useState(plan?.files.join("\n") ?? ""),
    [checks, commands] = useState(plan?.checks.join("\n") ?? ""),
    [repairs, limit] = useState<Recipe["repairs"]>(initial?.repairs ?? 0),
    [timing, setTiming] = useState<Calendar>(() => ({
      days: initial?.days ?? weekdays,
      time: initial?.time ?? "09:00",
      zone: initial?.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    })),
    [sample, preview] = useState<Sample>(),
    [busy, wait] = useState(false),
    [error, warn] = useState("");
  const memory = useGuidance(
    owner,
    project,
    title + " " + body,
    lines(files),
    "routine",
    prior ? (initial?.memory?.refs ?? []) : undefined,
  );
  const account = useContext(AgentContext)
    .providers.find((p) => p.id === sample?.recipe.executor.provider)
    ?.accounts.find((a) => a.id === sample?.recipe.executor.account);
  const recipe: Recipe = {
    ...timing,
    project: project.id,
    version: project.version,
    title,
    plan: { body, files: lines(files), checks: lines(checks) },
    executor: choice.selected!,
    repairs,
    memory: memory.selection,
  };
  const changed =
    sample &&
    JSON.stringify(sample.recipe.memory?.refs ?? []) !==
      JSON.stringify(memory.selection?.refs ?? []);
  async function submit() {
    wait(true);
    warn("");
    try {
      const result = await act({
        type: "routine",
        owner,
        request: sample
          ? {
              op: "enable",
              recipe: sample.recipe,
              stamp: sample.stamp,
              edit: prior && { id: prior.id, token: prior.token },
            }
          : { op: "preview", recipe },
      });
      if (sample) back();
      else preview(result.sample);
    } catch (e) {
      warn(message(e));
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <div className="i-scroll s-body" key={sample ? "review" : "edit"}>
        <div className="s-heading">
          <strong>{project.name}</strong>
          <code>{project.branch}</code>
        </div>
        {sample ? (
          <>
            <h2>{sample.recipe.title}</h2>
            <Dates value={sample.recipe} />
            <p>
              Each run starts from the latest local commit on{" "}
              <strong>{sample.branch}</strong>. Today’s sample uses{" "}
              <code>{sample.sha.slice(0, 10)}</code>. No agent has been
              contacted.
            </p>
            <h3>
              Send to {agentLabel(sample.recipe.executor)} ·{" "}
              {account?.label ?? sample.recipe.executor.account}
            </h3>
            <p className="s-copy">{sample.recipe.plan.body}</p>
            <small>
              The agent gets the task, plan, file list, editable file contents
              and selected guidance. It can request other readable project files
              and see failed check output during repairs.
            </small>
            {memory.items.map((m) => (
              <p key={m.reference}>
                {m.path} · {m.text}
              </p>
            ))}
            {changed && (
              <Note>Selected guidance changed. Go back and preview again.</Note>
            )}
            {prior &&
              JSON.stringify(initial?.memory?.refs ?? []) !==
                JSON.stringify(sample.recipe.memory?.refs ?? []) && (
                <Note>
                  The project memory selection has changed since the last
                  approval.
                </Note>
              )}
            <h3>Editable files only</h3>
            <pre>{sample.recipe.plan.files.join("\n")}</pre>
            <h3>Offline setup and checks</h3>
            <pre>
              {[...sample.setup, ...sample.checks].join("\n") || "No checks"}
            </pre>
            <p>
              {sample.recipe.repairs === 0
                ? "No automatic repairs."
                : sample.recipe.repairs === 1
                  ? "One automatic repair allowed."
                  : "Up to two automatic repairs."}{" "}
              Changes stay in a separate local worktree for review. No
              publishing or automatic downloads.
            </p>
            {prior && (
              <Note>
                Enabling replaces the previous schedule and clears missed
                starts. Existing tasks are kept.
              </Note>
            )}
          </>
        ) : (
          <>
            <label>
              Routine name
              <input
                autoFocus
                maxLength={256}
                placeholder="Check CSV regression coverage"
                value={title}
                onChange={(e) => name(e.target.value)}
              />
            </label>
            <label>
              Agent instruction
              <textarea
                rows={3}
                placeholder="Check for missing parser cases. Only add tests if coverage is missing."
                value={body}
                onChange={(e) => write(e.target.value)}
              />
            </label>
            <Timing value={timing} change={setTiming} />
            <AgentPicker value={choice} />
            <MemoryPicker
              choice={memory}
              agent={choice.selected && agentLabel(choice.selected)}
            />
            <label>
              Editable files
              <textarea
                className="s-code"
                rows={2}
                placeholder="tests/csv.test.ts"
                value={files}
                onChange={(e) => paths(e.target.value)}
              />
            </label>
            <label>
              Additional checks
              <textarea
                className="s-code"
                rows={2}
                placeholder="node --test tests/csv.test.ts"
                value={checks}
                onChange={(e) => commands(e.target.value)}
              />
            </label>
            <small>
              One path or command per line. Saved project checks and offline
              setup appear in the preview.
            </small>
            <label>
              Automatic repairs
              <select
                value={repairs}
                onChange={(e) =>
                  limit(Number(e.target.value) as Recipe["repairs"])
                }
              >
                <option value="0">None</option>
                <option value="1">One</option>
                <option value="2">Two</option>
              </select>
            </label>
          </>
        )}
      </div>
      {error && <Note tone="danger">{error}</Note>}
      <div className="i-line i-bottom">
        <Button
          kind="quiet"
          disabled={busy}
          onClick={() => {
            warn("");
            if (sample) preview(undefined);
            else back();
          }}
        >
          Back
        </Button>
        <div className="spacer" />
        <Button
          busy={busy}
          disabled={
            !choice.ready ||
            memory.blocked ||
            changed ||
            !title.trim() ||
            !body.trim() ||
            !files.trim() ||
            !timing.days.length ||
            !timing.time
          }
          onClick={submit}
        >
          {sample ? (
            <>
              <ShieldCheck />
              Approve & enable
            </>
          ) : (
            "Preview routine"
          )}
        </Button>
      </div>
    </>
  );
}
