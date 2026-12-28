import { useLayoutEffect, useRef, useState } from "react";

export function boundedSize(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, Math.round(value)));
}

// Remember only device layout preferences. No project identifiers or work data.
export function Resize({
  pane,
  label,
  min,
  max,
  initial,
  right = false,
}: {
  pane: "navigator" | "inspector" | "issues" | "plan";
  label: string;
  min: number;
  max: number;
  initial: number;
  right?: boolean;
}) {
  const handle = useRef<HTMLDivElement>(null);
  const setting = "layout:" + pane;
  const [width, set] = useState(() =>
    boundedSize(Number(localStorage.getItem(setting)) || initial, min, max),
  );
  const start = useRef<{ x: number; width: number }>(undefined);
  useLayoutEffect(() => {
    const parent = handle.current!.parentElement!;
    parent.style.setProperty("--" + pane + "-width", width + "px");
    if (!start.current) localStorage.setItem(setting, String(width));
    return () => {
      parent.style.removeProperty("--" + pane + "-width");
    };
  }, [width, setting, pane]);
  return (
    <div
      className={"ds-resize ds-resize-" + pane}
      role="separator"
      aria-orientation="vertical"
      tabIndex={0}
      aria-label={label}
      ref={handle}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      aria-valuetext={width + " pixels"}
      title={label + " · Drag or use arrow keys · Double-click to reset"}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        const sibling = right
          ? e.currentTarget.nextElementSibling
          : e.currentTarget.previousElementSibling;
        start.current = {
          x: e.clientX,
          width: sibling?.getBoundingClientRect().width || width,
        };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (start.current && e.currentTarget.hasPointerCapture(e.pointerId))
          set(
            boundedSize(
              start.current.width +
                (right ? -1 : 1) * (e.clientX - start.current.x),
              min,
              max,
            ),
          );
      }}
      onLostPointerCapture={() => {
        start.current = undefined;
        localStorage.setItem(setting, String(width));
      }}
      onDoubleClick={() => set(initial)}
      onKeyDown={(e) => {
        if (e.key === "Home") set(min);
        else if (e.key === "End") set(max);
        else if (e.key === "Enter") set(initial);
        else if (e.key === "ArrowLeft" || e.key === "ArrowRight")
          set(
            boundedSize(
              width +
                (e.key === "ArrowLeft" ? -1 : 1) *
                  (right ? -1 : 1) *
                  (e.shiftKey ? 40 : 12),
              min,
              max,
            ),
          );
        else return;
        e.preventDefault();
      }}
    />
  );
}
