"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

// ---------- persisted layout state ----------

export interface LayoutState {
  left: boolean; // watchlist visible
  right: boolean; // order panel visible
  bottom: boolean; // positions panel visible
  bottomHeight: number; // px
}

const KEY = "tradeyou.layout.v1";
export const BOTTOM_DEFAULT = 212;
export const BOTTOM_MIN = 120;
const bottomMax = () => (typeof window === "undefined" ? 600 : Math.max(BOTTOM_MIN, Math.round(window.innerHeight * 0.6)));
const clampBottom = (h: number) => Math.min(bottomMax(), Math.max(BOTTOM_MIN, Math.round(h)));

const DEFAULT: LayoutState = { left: true, right: true, bottom: true, bottomHeight: BOTTOM_DEFAULT };

function read(): LayoutState {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return DEFAULT;
    const v = JSON.parse(raw) as Partial<LayoutState>;
    return {
      left: v.left !== false,
      right: v.right !== false,
      bottom: v.bottom !== false,
      bottomHeight: typeof v.bottomHeight === "number" ? clampBottom(v.bottomHeight) : BOTTOM_DEFAULT,
    };
  } catch {
    return DEFAULT;
  }
}

export function useLayout() {
  const [layout, setLayout] = useState<LayoutState>(read);

  useEffect(() => {
    try {
      window.localStorage.setItem(KEY, JSON.stringify(layout));
    } catch {
      // storage unavailable
    }
  }, [layout]);

  const toggle = useCallback((part: "left" | "right" | "bottom") => setLayout((l) => ({ ...l, [part]: !l[part] })), []);
  const setBottomHeight = useCallback((h: number) => setLayout((l) => ({ ...l, bottomHeight: clampBottom(h) })), []);

  return { layout, toggle, setBottomHeight };
}

// ---------- drag handle for the bottom panel ----------

export function BottomResizeHandle({ height, onResize }: { height: number; onResize: (h: number) => void }) {
  const drag = useRef<{ startY: number; startH: number } | null>(null);
  const [active, setActive] = useState(false);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { startY: e.clientY, startH: height };
    setActive(true);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    onResize(drag.current.startH + (drag.current.startY - e.clientY));
  };
  const end = () => {
    drag.current = null;
    setActive(false);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 48 : 16;
    if (e.key === "ArrowUp") onResize(height + step);
    else if (e.key === "ArrowDown") onResize(height - step);
    else return;
    e.preventDefault();
  };

  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize positions panel"
      aria-valuenow={height}
      aria-valuemin={BOTTOM_MIN}
      aria-valuemax={bottomMax()}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => onResize(BOTTOM_DEFAULT)}
      onKeyDown={onKeyDown}
      className="group absolute inset-x-0 -top-[3px] z-30 flex h-[7px] cursor-row-resize items-center justify-center focus-visible:outline-none"
    >
      <span
        className={`h-[2px] w-full transition-colors ${
          active ? "bg-accent" : "bg-transparent group-hover:bg-accent/60 group-focus-visible:bg-accent"
        }`}
      />
    </div>
  );
}

// ---------- top-bar toggles (left / bottom / right panels) ----------

function PanelIcon({ part, on }: { part: "left" | "right" | "bottom"; on: boolean }) {
  const fill = on ? "currentColor" : "none";
  return (
    <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      {part === "left" && <rect x="3" y="4" width="6" height="16" rx="2.5" fill={fill} fillOpacity={0.35} />}
      {part === "right" && <rect x="15" y="4" width="6" height="16" rx="2.5" fill={fill} fillOpacity={0.35} />}
      {part === "bottom" && <rect x="3" y="14" width="18" height="6" rx="2.5" fill={fill} fillOpacity={0.35} />}
      {part === "left" && <path d="M9 4v16" />}
      {part === "right" && <path d="M15 4v16" />}
      {part === "bottom" && <path d="M3 14h18" />}
    </svg>
  );
}

const LABELS = { left: "watchlist", bottom: "positions panel", right: "order panel" } as const;

export function LayoutToggles({ layout, onToggle }: { layout: LayoutState; onToggle: (p: "left" | "right" | "bottom") => void }) {
  return (
    <div role="group" aria-label="Panels" className="flex items-center gap-0.5 rounded-lg bg-white/5 p-0.5">
      {(["left", "bottom", "right"] as const).map((p) => (
        <button
          key={p}
          type="button"
          onClick={() => onToggle(p)}
          aria-pressed={layout[p]}
          aria-label={`${layout[p] ? "Hide" : "Show"} ${LABELS[p]}`}
          title={`${layout[p] ? "Hide" : "Show"} ${LABELS[p]}`}
          className={`flex size-7 items-center justify-center rounded-md transition-colors hover:bg-white/5 ${
            layout[p] ? "text-text" : "text-faint"
          }`}
        >
          <PanelIcon part={p} on={layout[p]} />
        </button>
      ))}
    </div>
  );
}
