import type { ComponentPropsWithRef, ReactNode, Ref } from "react";
import { ArrowUp, Sparkles } from "lucide-react";
import { Button, Status } from "./Controls";

export function AgentIdentity({ children }: { children: ReactNode }) {
  return (
    <span className="ds-identity">
      <Sparkles aria-hidden="true" />
      {children}
    </span>
  );
}

// A missing submit callback leaves Enter available for multiline instructions.
export function AgentText({
  submit,
  className = "",
  ...props
}: Omit<ComponentPropsWithRef<"textarea">, "onKeyDown"> & {
  submit?: () => void;
}) {
  return (
    <textarea
      {...props}
      className={("ds-agent-text " + className).trim()}
      onKeyDown={(e) => {
        if (
          submit &&
          e.key === "Enter" &&
          !e.shiftKey &&
          !e.nativeEvent.isComposing
        ) {
          e.preventDefault();
          if (!e.repeat) submit();
        }
      }}
    />
  );
}

export function AgentComposer({
  context,
  ref,
  label,
  placeholder,
  sendLabel,
  value,
  change,
  send,
  disabled,
  alternative,
  multiline = false,
  maxLength,
  className = "",
}: {
  context?: ReactNode;
  ref?: Ref<HTMLTextAreaElement>;
  label: string;
  placeholder: string;
  sendLabel: string;
  value: string;
  change: (text: string) => void;
  send: (text: string) => void;
  disabled?: boolean;
  alternative?: ReactNode;
  multiline?: boolean;
  maxLength?: number;
  className?: string;
}) {
  const text = value.trim();
  const ready = !!text && !disabled && !alternative;
  function submit() {
    if (ready) send(text);
  }
  return (
    <form
      className={("ds-composer " + className).trim()}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <AgentText
        ref={ref}
        rows={multiline ? 2 : 1}
        aria-label={label}
        value={value}
        maxLength={maxLength}
        onChange={(e) => change(e.target.value)}
        placeholder={placeholder}
        submit={multiline ? undefined : submit}
      />
      {context}
      {alternative ?? (
        <Button
          type="submit"
          aria-label={sendLabel}
          title={multiline ? sendLabel : sendLabel + " (Enter)"}
          kind="agent"
          disabled={!ready}
        >
          <ArrowUp />
        </Button>
      )}
    </form>
  );
}

// Agent events are unstructured messages. Only structured checks can assert a pass.
export function AgentTimeline({
  events,
  running = false,
}: {
  events: readonly string[];
  running?: boolean;
}) {
  if (!events.length && !running) return <p>No activity yet.</p>;
  return (
    <ol className="ds-timeline" aria-label="Agent activity">
      {events.map((event, index) => (
        <li key={index}>{event}</li>
      ))}
      {running && (
        <li aria-live="polite">
          <Status busy tone="agent">
            Working…
          </Status>
        </li>
      )}
    </ol>
  );
}
