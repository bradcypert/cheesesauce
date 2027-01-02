import type { Plan } from "../tasks/types";
import { lines } from "../ideas/model";
import { projectChecks, type Snapshot } from "../projects/model";
import type { Choice } from "./approval";

export function cleanScope<T extends Choice>(scope: T): T {
  const { plan } = scope;
  return {
    ...scope,
    plan: {
      body: plan.body,
      files: lines(plan.files.join("\n")),
      checks: lines(plan.checks.join("\n")),
    },
  };
}
export function ScopeFields({
  plan,
  project,
  edit,
}: {
  plan: Plan;
  project: Snapshot;
  edit: (patch: Partial<Plan>) => void;
}) {
  const required = projectChecks(project);
  return (
    <>
      <label>
        Implementation
        <textarea
          aria-label="Implementation"
          rows={4}
          maxLength={32000}
          value={plan.body}
          onChange={(e) => edit({ body: e.target.value })}
        />
      </label>
      <label>
        Editable paths · one per line
        <textarea
          spellCheck={false}
          className="id-code"
          value={plan.files.join("\n")}
          onChange={(e) => edit({ files: e.target.value.split("\n") })}
        />
      </label>
      {required.length > 0 && (
        <div className="fb-required">
          Required project checks
          {required.map((c) => (
            <code key={c}>{c}</code>
          ))}
        </div>
      )}
      <label>
        {required.length ? "Additional offline checks" : "Offline checks"} · one
        per line
        <textarea
          spellCheck={false}
          className="id-code"
          placeholder="No checks configured"
          value={plan.checks.slice(required.length).join("\n")}
          onChange={(e) =>
            edit({ checks: [...required, ...e.target.value.split("\n")] })
          }
        />
      </label>
    </>
  );
}
