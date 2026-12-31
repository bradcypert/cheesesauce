import { Note } from "../design/Controls";
import { createContext, useContext, useState } from "react";
import type { ProviderInfo } from "../shared";
import { assigned, agentLabel, type Assignment } from "./types";

export const AgentContext = createContext<{
  providers: ProviderInfo[];
  settings: () => void;
}>({ providers: [], settings: () => {} });
export function useAgentChoice(defaultAgent?: Assignment) {
  const { providers } = useContext(AgentContext);
  const [choice, choose] = useState<Assignment>();
  const selected = choice ?? (defaultAgent && assigned(defaultAgent));
  const ready =
    !!selected &&
    providers.some(
      (p) =>
        p.id === selected.provider &&
        p.active === selected.account &&
        p.capabilities.readOnly &&
        p.models.some((m) => m.id === selected.model),
    );
  return { selected, choose, ready };
}

export function ConnectionWarning({ agent }: { agent: Assignment }) {
  const { settings } = useContext(AgentContext);
  const { ready } = useAgentChoice(agent);
  if (ready) return null;
  return (
    <Note>
      This task needs {agentLabel(agent)} for agent changes.
      <button type="button" onClick={settings}>
        Reconnect
      </button>
    </Note>
  );
}

export function AgentPicker({
  value,
  disabled,
  review = false,
  label = review ? "Review with" : "Implement with",
}: {
  value: ReturnType<typeof useAgentChoice>;
  disabled?: boolean;
  review?: boolean;
  label?: string;
}) {
  const { providers, settings } = useContext(AgentContext);
  const { selected, choose, ready } = value;
  const current = providers.find((p) => p.id === selected?.provider);
  const account = current?.accounts.find((a) => a.id === selected?.account);
  const options = providers.flatMap((p) =>
    p.active && p.capabilities.readOnly
      ? p.models.map((m) => ({
          provider: p.id,
          account: p.active!,
          model: m.id,
        }))
      : [],
  );
  return (
    <div className="agent-choice">
      <label>
        {label}
        <select
          aria-label={label}
          disabled={disabled}
          value={ready ? JSON.stringify(selected) : ""}
          onChange={(e) => choose(JSON.parse(e.target.value))}
        >
          {!ready && (
            <option value="" disabled>
              {selected
                ? agentLabel(selected) + " unavailable"
                : "Choose an agent"}
            </option>
          )}
          {options.map((o) => (
            <option key={JSON.stringify(o)} value={JSON.stringify(o)}>
              {agentLabel(o)}
            </option>
          ))}
        </select>
      </label>
      <div>
        <small>
          {ready
            ? [account?.label, current?.planLabel].filter(Boolean).join(" · ")
            : "Reconnect the original account or choose another agent."}
        </small>
        <button type="button" disabled={disabled} onClick={settings}>
          Connections
        </button>
      </div>
    </div>
  );
}
