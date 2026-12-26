import { ArrowRight } from "lucide-react";
import { Modal } from "../issues/components";
import type { Draft, Proposal } from "./model";

function PlanText({ value }: { value: Proposal }) {
  const p = value.plan;
  return (
    <>
      <h2>{p.title}</h2>
      <p>{p.outcome}</p>
      {value.questions.length > 0 && (
        <div className="bl-questions">
          <strong>Questions to settle</strong>
          {value.questions.map((q, i) => (
            <p key={i}>{q}</p>
          ))}
        </div>
      )}
      {p.steps.map((step, i) => {
        const coverage = value.coverage.filter((c) =>
          c.steps.includes(step.key),
        );
        return (
          <div className="bl-item" key={step.key}>
            <strong>
              {i + 1}. {step.title}
            </strong>
            <small>
              {!coverage.length ? "Local only · " : ""}
              {step.needs.length
                ? "Needs " +
                  step.needs
                    .map((n) => p.steps.find((s) => s.key === n.key)?.title)
                    .join(", ")
                : "Independent"}
            </small>
            <p>{step.goal}</p>
            <small>Acceptance criteria</small>
            <p>{step.criteria}</p>
            {step.needs.map((n) => (
              <p key={n.key}>
                Requires {p.steps.find((s) => s.key === n.key)?.title} ·{" "}
                {n.reason}
              </p>
            ))}
          </div>
        );
      })}
      <h3>{p.mode === "one" ? "One combined PR" : "Separate PRs"}</h3>
      {p.checks.map((check, i) => (
        <code key={i}>{check}</code>
      ))}
    </>
  );
}
export function BreakdownReview({
  draft: d,
  edit,
  coverage,
  sourceIssue,
}: {
  draft: Draft;
  edit: () => void;
  coverage: () => void;
  sourceIssue: (id: string) => void;
}) {
  const p = d.proposal!;
  return (
    <div className={"bl-page" + (d.next ? " bl-compare" : "")}>
      <div>
        {d.next ? (
          <h3>Your current draft</h3>
        ) : (
          <div className="i-line">
            <button onClick={edit}>Edit breakdown</button>
            <button onClick={coverage}>
              Review coverage
              <ArrowRight />
            </button>
          </div>
        )}
        <PlanText value={p} />
        {!d.next && (
          <details>
            <summary>Source evidence and decisions</summary>
            {p.coverage.map((c) => {
              const source = d.sources.find((s) => s.issue.id === c.id)!;
              return (
                <div key={c.id} className="bl-item">
                  <button
                    onClick={() => {
                      sourceIssue(c.id);
                    }}
                  >
                    {source.issue.display} · {source.issue.title} <ArrowRight />
                  </button>
                  <blockquote>{c.excerpt}</blockquote>
                  <p>{c.note}</p>
                </div>
              );
            })}
          </details>
        )}
      </div>
      {d.next && (
        <div>
          <h3>Suggested revision</h3>
          <PlanText value={d.next} />
        </div>
      )}
      {d.next &&
        [p, d.next].map((v, i) => (
          <div key={i}>
            <h3>Coverage</h3>
            {v.coverage.map((c) => (
              <p key={c.id}>
                {d.sources.find((s) => s.issue.id === c.id)?.issue.display} ·{" "}
                {c.kind} · {c.steps.join(", ")}
                <br />“{c.excerpt}”
                <br />
                {c.note}
              </p>
            ))}
          </div>
        ))}
    </div>
  );
}
export function ContextPreview({
  draft: d,
  model,
  submit,
  close,
}: {
  draft: Draft;
  model: string;
  submit: () => void;
  close: () => void;
}) {
  const p = d.proposal;
  return (
    <Modal title="Review agent context" close={close}>
      <div className="i-pad i-scroll bl-page">
        <p>
          Send these sources and your guidance to {model}. Issue content is
          treated as evidence. No tracker updates.
        </p>
        <p>{d.goal}</p>
        {d.sources.map(({ issue: i, comments }) => (
          <details key={i.id}>
            <summary>
              {i.display} · {i.title} · {comments.length} comments
            </summary>
            <small>
              {i.statusName ?? i.state} · Version {i.version}
            </small>
            <p>{i.body}</p>
            {comments.map((c, n) => (
              <blockquote key={n}>
                {c.author} · {c.text}
              </blockquote>
            ))}
          </details>
        ))}
        {p && (
          <details>
            <summary>Current draft and coverage</summary>
            <PlanText value={p} />
            {p.coverage.map((c) => (
              <p key={c.id}>
                {d.sources.find((s) => s.issue.id === c.id)?.issue.display} ·{" "}
                {c.kind} · {c.steps.join(", ")} · {c.excerpt} · {c.note}
              </p>
            ))}
          </details>
        )}
        <button className="i-primary" onClick={submit}>
          {p ? "Suggest revision" : "Draft feature"}
        </button>
      </div>
    </Modal>
  );
}
