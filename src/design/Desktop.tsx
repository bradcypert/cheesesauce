import { StorageButton } from "../archive/Storage";
import {
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type KeyboardEvent,
} from "react";
import { Keyboard, SlidersHorizontal } from "lucide-react";
import { Modal } from "./Controls";

const shortcuts = [
  ["Find work", "Mod K"],
  ["Switch projects", "Mod Shift P"],
  ["Home", "Mod Shift H"],
  ["Task activity", "Mod Shift A"],
  ["Start new work", "Mod Shift N"],
  ["New conversation", "Mod N"],
  ["Draft an issue", "Mod I"],
  ["Issue inbox", "Mod Shift I"],
  ["Filter work", "/"],
  ["Preview a focused row", "Space"],
  ["Open row actions", "Shift F10"],
  ["Focus on the diff", "F"],
  ["Find in diff", "Mod F"],
  ["Next unread change", "J"],
  ["Comment on change", "C"],
  ["Close or go back", "Esc"],
  ["Keyboard shortcuts", "?"],
];
export type DesktopPanel = "Keyboard shortcuts" | "Appearance";
export function useDisplay() {
  const [compact, setCompact] = useState(
    () => localStorage.getItem("display:density") === "compact",
  );
  const [ambient, setAmbient] = useState(
    () => localStorage.getItem("display:ambient") !== "off",
  );
  useLayoutEffect(() => {
    document.documentElement.dataset.density = compact
      ? "compact"
      : "comfortable";
    document.documentElement.dataset.ambient = ambient ? "on" : "off";
    localStorage.setItem(
      "display:density",
      document.documentElement.dataset.density,
    );
    localStorage.setItem(
      "display:ambient",
      document.documentElement.dataset.ambient,
    );
  }, [ambient, compact]);
  return { compact, setCompact, ambient, setAmbient };
}
export function DesktopSettings({
  tab,
  show,
  display,
}: {
  tab: DesktopPanel;
  show: (p?: DesktopPanel) => void;
  display: ReturnType<typeof useDisplay>;
}) {
  const mod = navigator.platform.includes("Mac") ? "⌘" : "Ctrl";
  return (
    <Modal narrow title={tab} close={() => show()} className="desk-settings">
      <nav aria-label="Workspace preferences">
        <button
          aria-pressed={tab === "Keyboard shortcuts"}
          onClick={() => show("Keyboard shortcuts")}
        >
          <Keyboard />
          Shortcuts
        </button>
        <button
          aria-pressed={tab === "Appearance"}
          onClick={() => show("Appearance")}
        >
          <SlidersHorizontal />
          Appearance
        </button>
        <StorageButton close={() => show()} />
      </nav>
      <div className="i-scroll" key={tab}>
        {tab === "Keyboard shortcuts" ? (
          <dl>
            {shortcuts.map(([name, keys]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>
                  {keys.split(" ").map((key) => (
                    <kbd key={key}>{key === "Mod" ? mod : key}</kbd>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <>
            <fieldset>
              <legend>Workspace density</legend>
              {["Comfortable", "Compact"].map((name, i) => (
                <label key={name}>
                  <input
                    type="radio"
                    name="density"
                    checked={display.compact === !!i}
                    onChange={() => display.setCompact(!!i)}
                  />
                  {name}
                </label>
              ))}
            </fieldset>
            <label>
              <input
                type="checkbox"
                checked={display.ambient}
                onChange={(e) => display.setAmbient(e.target.checked)}
              />
              Ambient motion
            </label>
            <p>
              Animate landscapes and the mascot. Your system’s reduced motion
              setting takes priority.
            </p>
            <small>Saved on this desktop.</small>
          </>
        )}
      </div>
    </Modal>
  );
}
type Action = { name: string; run: () => void; disabled?: boolean };
type Placement = {
  x: number;
  y: number;
  target: HTMLElement;
  actions: Action[];
};
export function useRowMenu() {
  const [at, place] = useState<Placement>();
  function handlers(actions: Action[]) {
    function open(e: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>) {
      if (e.defaultPrevented) return;
      e.preventDefault();
      e.stopPropagation();
      const target = e.currentTarget.matches("button,summary")
        ? e.currentTarget
        : (e.currentTarget.querySelector<HTMLElement>(
            "button:not(:disabled)",
          ) ?? e.currentTarget);
      const rect = target.getBoundingClientRect();
      place({
        target,
        actions,
        x: "clientX" in e && e.clientX ? e.clientX : rect.left + 18,
        y: "clientY" in e && e.clientY ? e.clientY : rect.bottom,
      });
    }
    return {
      onContextMenu: open,
      onKeyDownCapture: (e: KeyboardEvent<HTMLElement>) => {
        if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) open(e);
      },
    };
  }
  return {
    handlers,
    menu: at && <RowMenu at={at} close={() => place(undefined)} />,
  };
}
function RowMenu({ at, close }: { at: Placement; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    at.target.focus({ preventScroll: true });
    el.showModal();
    function layout() {
      el.style.left =
        Math.max(6, Math.min(at.x, innerWidth - el.offsetWidth - 6)) + "px";
      el.style.top =
        Math.max(6, Math.min(at.y, innerHeight - el.offsetHeight - 6)) + "px";
    }
    layout();
    window.addEventListener("resize", layout);
    return () => {
      window.removeEventListener("resize", layout);
      el.close();
    };
  }, [at]);
  function finish(action?: Action) {
    ref.current?.close();
    close();
    action?.run();
  }
  return (
    <dialog
      role="menu"
      aria-label="Row actions"
      className="row-menu"
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        finish();
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) finish();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        const rows = Array.from(
          e.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"),
        );
        const i = rows.indexOf(document.activeElement as HTMLButtonElement);
        if (e.key === "Tab") {
          e.preventDefault();
          finish();
          return;
        }
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
        e.preventDefault();
        rows[
          e.key === "Home"
            ? 0
            : e.key === "End"
              ? rows.length - 1
              : (i + (e.key === "ArrowDown" ? 1 : -1) + rows.length) %
                rows.length
        ]?.focus();
      }}
    >
      {at.actions.map((a) => (
        <button
          type="button"
          key={a.name}
          role="menuitem"
          disabled={a.disabled}
          onClick={() => finish(a)}
        >
          {a.name}
        </button>
      ))}
    </dialog>
  );
}

export function Skeleton({ label }: { label: string }) {
  return (
    <div className="loading-rows" role="status">
      <span>{label}</span>
      {[0, 1, 2].map((i) => (
        <div key={i} aria-hidden="true">
          <b />
          <i />
        </div>
      ))}
    </div>
  );
}
