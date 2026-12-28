import {
  useLayoutEffect,
  useRef,
  type ReactNode,
  type ComponentPropsWithRef,
} from "react";
import {
  Check,
  CheckCircle2,
  CircleAlert,
  CircleDashed,
  Clock3,
  Info,
  LoaderCircle,
  Sparkles,
  X,
} from "lucide-react";

export type Tone =
  "info" | "success" | "attention" | "danger" | "agent" | "muted";
const icons = {
  info: Info,
  success: CheckCircle2,
  attention: Clock3,
  danger: CircleAlert,
  agent: Sparkles,
  muted: CircleDashed,
};

export function Button({
  kind = "primary",
  busy = false,
  disabled,
  children,
  className = "",
  ...props
}: ComponentPropsWithRef<"button"> & {
  kind?: "primary" | "secondary" | "quiet" | "danger" | "agent";
  busy?: boolean;
}) {
  return (
    <button
      {...props}
      disabled={busy || disabled}
      aria-busy={busy || undefined}
      className={("ds-button " + className).trim()}
      data-kind={kind}
    >
      {busy && <LoaderCircle aria-hidden="true" className="spin" />}
      {children}
    </button>
  );
}
export function IconButton({
  label,
  title = label,
  children,
  ...props
}: ComponentPropsWithRef<"button"> & { label: string }) {
  return (
    <button type="button" {...props} aria-label={label} title={title}>
      {children}
    </button>
  );
}
export function Status({
  tone,
  children,
  busy = false,
}: {
  tone: Tone;
  children: ReactNode;
  busy?: boolean;
}) {
  const Icon = busy ? LoaderCircle : icons[tone];
  return (
    <span className="ds-status" data-tone={tone}>
      <Icon aria-hidden="true" className={busy ? "spin" : undefined} />
      {children}
    </span>
  );
}
export function Note({
  children,
  clear,
  clearLabel = "Dismiss notice",
  tone = "attention",
}: {
  children: ReactNode;
  clearLabel?: string;
  clear?: () => void;
  tone?: Tone;
}) {
  const Icon = icons[tone];
  return (
    <div
      className="ds-note"
      role={tone === "attention" || tone === "danger" ? "alert" : "status"}
      data-tone={tone}
    >
      <Icon aria-hidden="true" />
      <div>{children}</div>
      {clear && (
        <IconButton label={clearLabel} onClick={clear}>
          <X />
        </IconButton>
      )}
    </div>
  );
}
export function Toast({
  children,
  action,
  clear,
  tone = "success",
}: {
  children: ReactNode;
  action?: ReactNode;
  clear: () => void;
  tone?: Tone;
}) {
  const Icon = tone === "success" ? Check : icons[tone];
  return (
    <div className="ds-toast" data-tone={tone} role="status">
      <Icon aria-hidden="true" />
      <span>{children}</span>
      {action}
      <IconButton label="Dismiss notification" onClick={clear}>
        <X />
      </IconButton>
    </div>
  );
}
export function Modal({
  children,
  title,
  close,
  narrow = false,
  className = "",
}: {
  children: ReactNode;
  title: string;
  close?: () => void;
  narrow?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={(
        "ds-surface ds-dialog " +
        (narrow ? "center" : "side") +
        " " +
        className
      ).trim()}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        close?.();
      }}
    >
      <div className="ds-title">
        <strong>{title}</strong>
        <div className="spacer" />
        {close && (
          <IconButton label="Close panel" onClick={close}>
            <X />
          </IconButton>
        )}
      </div>
      {children}
    </dialog>
  );
}
export function Progress({
  value,
  total,
  label,
}: {
  value: number;
  total: number;
  label: string;
}) {
  return (
    <progress
      className="ds-progress"
      aria-label={label}
      value={Math.max(0, Math.min(value, total))}
      max={Math.max(1, total)}
    />
  );
}
export type Step = {
  key: string;
  title: string;
  status: string;
  done: boolean;
};
export function StepTrack({
  steps,
  selected,
  select,
}: {
  steps: Step[];
  selected: string;
  select: (key: string) => void;
}) {
  return (
    <div className="ds-track" role="group" aria-label="Feature tasks">
      {steps.map((s) => (
        <button
          type="button"
          key={s.key}
          title={s.title + " · " + s.status}
          aria-label={s.title + " · " + s.status}
          aria-current={s.key === selected ? "step" : undefined}
          data-done={s.done}
          onClick={() => select(s.key)}
        >
          <span />
        </button>
      ))}
    </div>
  );
}
export function Steps({
  labels,
  current,
}: {
  labels: string[];
  current: number;
}) {
  return (
    <ol className="ds-steps" aria-label="Steps">
      {labels.map((name, i) => (
        <li key={name} aria-current={current === i ? "step" : undefined}>
          <b>{i < current ? <Check aria-label="Completed" /> : i + 1}</b>
          {name}
        </li>
      ))}
    </ol>
  );
}
