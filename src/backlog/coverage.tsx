import { useState } from "react";
import type { Coverage, Proposal, Source } from "./model";
import type { Breakdown, Feature } from "../features/model";
import { parents } from "../features/model";
import type { Link, ShareRequest } from "../features/share-model";
import { sourceText } from "./model";
import { Check, ArrowRight } from "lucide-react";

const labels = {
  full: "Full coverage",
  partial: "Partially covered",
  context: "Context only",
  deferred: "Deferred",
  review: "Needs a decision",
};
export function Mapping({
  source,
  plan,
  c,
  set,
}: {
  source: Source;
  plan: Breakdown;
  c: Coverage;
  set: (c: Coverage) => void;
}) {
  const evidence = sourceText(source);
  return (
    <div className="bl-map">
      <label>
        Coverage
        <select
          value={c.kind}
          onChange={(e) => {
            const kind = e.target.value as Coverage["kind"];
            set({
              ...c,
              kind,
              steps: ["deferred", "context"].includes(kind) ? [] : c.steps,
            });
          }}
        >
          {Object.entries(labels).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
      <div className="bl-tasks">
        {plan.steps.map((s) => {
          const checked = c.steps.includes(s.key);
          return (
            <label key={s.key}>
              <input
                type="checkbox"
                checked={checked}
                onChange={() => {
                  const steps = checked
                    ? c.steps.filter((k) => k !== s.key)
                    : [...c.steps, s.key];
                  set({
                    ...c,
                    steps,
                    kind:
                      checked || !steps.length
                        ? "review"
                        : ["context", "deferred"].includes(c.kind)
                          ? "review"
                          : c.kind,
                  });
                }}
              />
              {s.title}
            </label>
          );
        })}
      </div>
      <label>
        Source excerpt
        <textarea
          rows={2}
          maxLength={2000}
          value={c.excerpt}
          onChange={(e) => set({ ...c, excerpt: e.target.value })}
        />
      </label>
      {(!c.excerpt.trim() || !evidence.some((t) => t.includes(c.excerpt))) && (
        <small className="bl-warn">
          Select an exact quote from this issue or an included comment.
        </small>
      )}
      <label>
        Coverage notes
        <textarea
          rows={2}
          maxLength={2000}
          value={c.note}
          onChange={(e) => set({ ...c, note: e.target.value })}
        />
      </label>
    </div>
  );
}
export function CoverageView({
  sources,
  proposal,
  update,
}: {
  sources: Source[];
  proposal: Proposal;
  update: (p: Proposal) => void;
}) {
  const [id, pick] = useState(sources[0].issue.id),
    [byTask, flip] = useState(false);
  const { plan, coverage } = proposal;
  const selected = sources.find((s) => s.issue.id === id) ?? sources[0];
  const c = coverage.find((x) => x.id === selected.issue.id)!;
  const step = plan.steps.find((s) => s.key === id) ?? plan.steps[0];
  const related = coverage.filter((x) => x.steps.includes(step.key));
  function toggle() {
    flip(!byTask);
    pick(byTask ? sources[0].issue.id : plan.steps[0].key);
  }
  return (
    <div className="bl-split">
      <div className="bl-rail">
        <button className="bl-tab" onClick={toggle}>
          View by {byTask ? "issue" : "task"}
          <ArrowRight />
        </button>
        {byTask
          ? plan.steps.map((s) => {
              const n = coverage.filter((x) => x.steps.includes(s.key)).length;
              return (
                <button
                  key={s.key}
                  aria-pressed={step === s}
                  onClick={() => pick(s.key)}
                >
                  {s.title}
                  <small>{n ? n + " linked" : "Local only"}</small>
                </button>
              );
            })
          : sources.map((s) => {
              const x = coverage.find((x) => x.id === s.issue.id)!;
              return (
                <button
                  key={s.issue.id}
                  aria-pressed={selected === s}
                  onClick={() => pick(s.issue.id)}
                >
                  <b>{s.issue.display}</b>
                  {s.issue.title}
                  <small className={x.kind === "review" ? "bl-warn" : ""}>
                    {labels[x.kind]} · {x.steps.length}{" "}
                    {x.steps.length === 1 ? "task" : "tasks"}
                  </small>
                </button>
              );
            })}
      </div>
      <div className="bl-page" key={id}>
        {byTask ? (
          <>
            <h2>{step.title}</h2>
            <p>{step.goal}</p>
            <h3>Acceptance criteria</h3>
            <p>{step.criteria}</p>
            <h3>Source issues</h3>
            {!related.length && (
              <p>
                Local only. This task stays in the feature without creating a
                tracker issue.
              </p>
            )}
            {related.map((x) => {
              const s = sources.find((s) => s.issue.id === x.id)!;
              return (
                <div className="bl-item" key={x.id}>
                  <button
                    onClick={() => {
                      pick(x.id);
                      flip(false);
                    }}
                  >
                    {s.issue.display} · {s.issue.title}
                    <ArrowRight />
                  </button>
                  <blockquote>{x.excerpt}</blockquote>
                  <p>{x.note}</p>
                </div>
              );
            })}
          </>
        ) : (
          <>
            <h2>
              {selected.issue.display} · {selected.issue.title}
            </h2>
            <details>
              <summary>Read issue and selected comments</summary>
              {sourceText(selected)
                .slice(1)
                .map((t, i) => (
                  <p key={i}>{t}</p>
                ))}
            </details>
            <Mapping
              source={selected}
              plan={plan}
              c={c}
              set={(value) =>
                update({
                  ...proposal,
                  coverage: coverage.map((x) => (x === c ? value : x)),
                })
              }
            />
          </>
        )}
      </div>
    </div>
  );
}
export function SavedCoverage({
  followUp,
  link: l,
  f,
  run,
  required,
}: {
  followUp: (draft: { title: string; body: string }) => void;
  link: Link;
  f: Feature;
  run: (req: ShareRequest) => void;
  required: boolean;
}) {
  const original = l.coverage!;
  const [value, set] = useState<Coverage>(() => ({
    ...original,
    kind: original.steps.some((k) => !f.steps.some((s) => s.key === k))
      ? "review"
      : original.kind,
    steps: original.steps.filter((k) => f.steps.some((s) => s.key === k)),
  }));
  const affected = f.steps.filter(
    (s) =>
      original.steps.includes(s.key) ||
      parents(f, s).some((p) => original.steps.includes(p.key)),
  );
  return (
    <details className="bl-saved">
      <summary>
        {l.issue.display} · {labels[original.kind]}
        {required ? " · Review scope" : ""}
      </summary>
      <p>
        {original.steps
          .map((k) => f.steps.find((s) => s.key === k)?.title ?? "Removed task")
          .join(" · ") || "No tasks linked"}
      </p>
      {required && (
        <>
          <strong>Reviewed source · {l.shared.title}</strong>
          <pre>{l.shared.body}</pre>
          <p>
            Affected plans ·{" "}
            {affected.map((s) => s.title).join(", ") || "No remaining tasks"}
          </p>
        </>
      )}
      <b>Current issue · {l.issue.title}</b>
      <pre>{l.issue.body}</pre>
      {l.commentsChanged && (
        <p className="bl-warn">
          A selected comment changed or disappeared. Confirming coverage will
          remove unavailable comments from the evidence.
        </p>
      )}
      {l.comments?.map((c, i) => (
        <blockquote key={i}>
          {c.author} · {c.text}
        </blockquote>
      ))}
      <Mapping
        source={{
          issue: l.issue,
          comments: l.verifiedComments ?? l.comments ?? [],
        }}
        plan={f}
        c={value}
        set={set}
      />
      <p>
        Confirm what the current tasks cover. Use Edit feature to change the
        work before delivery, or start a separate local follow-up.
      </p>
      <button
        onClick={() =>
          run({
            type: "coverage",
            version: f.version,
            coverage: value,
            before: l.issue,
            comments: l.verifiedComments,
          })
        }
      >
        <Check />
        Confirm local coverage
      </button>
      <button
        onClick={() =>
          followUp({
            title: ("Follow up · " + l.issue.title).slice(0, 256),
            body: [
              "Review the updated scope of " +
                l.issue.display +
                " for " +
                f.title +
                ".",
              l.issue.url,
              "Affected tasks · " +
                (affected.map((s) => s.title).join(", ") || "None"),
            ].join("\n\n"),
          })
        }
      >
        Plan local follow-up
      </button>
    </details>
  );
}
