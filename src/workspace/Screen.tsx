import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ArrowLeft } from "lucide-react";

// Each destination keeps its own React state and scroll position while a
// deeper view is active. Only the front screen participates in focus order.
type Entry = { element: HTMLElement; back?: () => void; hold: boolean };
function screenStack() {
  const entries: Entry[] = [];
  function sync() {
    for (const entry of entries)
      entry.element.hidden = entry !== entries.at(-1);
  }
  function back() {
    const current = entries.at(-1);
    current?.back?.();
    return !!current;
  }
  function leave() {
    const held = entries.findLast((e) => !e.back || e.hold);
    if (held) {
      entries
        .at(-1)
        ?.element.querySelector<HTMLElement>(".screen-title button")
        ?.focus();
      return false;
    }
    entries[0]?.back?.();
    return true;
  }
  function mount(entry: Entry) {
    const previous = document.activeElement;
    entries.push(entry);
    sync();
    entry.element.querySelector<HTMLElement>(".screen-title button")?.focus();
    return () => {
      const top = entries.at(-1) === entry;
      entries.splice(entries.indexOf(entry), 1);
      sync();
      if (top && previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
  }
  return { mount, leave, back, active: () => entries.length > 0 };
}
export const ScreenContext = createContext<{
  stack: ReturnType<typeof screenStack>;
  host: HTMLDivElement | null;
} | null>(null);
export function useScreens() {
  const [stack] = useState(screenStack);
  const [host, ref] = useState<HTMLDivElement | null>(null);
  return { stack, host, ref };
}
export function Screen({
  title,
  close,
  children,
  hold = false,
}: {
  title: string;
  close?: () => void;
  children: ReactNode;
  hold?: boolean;
}) {
  const outlet = useContext(ScreenContext);
  const element = useRef<HTMLElement>(null);
  const entry = useRef<Entry | undefined>(undefined);
  const [ready, setReady] = useState(false);
  const stack = outlet?.stack,
    host = outlet?.host;
  useLayoutEffect(() => {
    if (!host || !stack) return;
    const next = (entry.current = {
      element: element.current!,
      back: close,
      hold,
    });
    setReady(true);
    return stack.mount(next);
  }, [host, stack]);
  useLayoutEffect(() => {
    if (entry.current) {
      entry.current.back = close;
      entry.current.hold = hold;
    }
  });
  if (!host) return null;
  return createPortal(
    <section
      ref={element}
      aria-label={title}
      className="ds-surface workspace-screen"
    >
      <div className="screen-title">
        <button
          aria-label="Close panel"
          title="Back"
          disabled={!close}
          onClick={close}
        >
          <ArrowLeft />
        </button>
        <strong>{title}</strong>
        {hold && <small>Save or go back before switching views</small>}
      </div>
      {ready && children}
    </section>,
    host,
  );
}
