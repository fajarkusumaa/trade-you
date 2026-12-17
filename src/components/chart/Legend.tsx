"use client";

import { EyeIcon, EyeOffIcon, XIcon } from "./icons";
import type { LegendItem } from "./store";

interface Props {
  items: LegendItem[];
  onToggle: (id: string) => void;
  onRemove: (id: string) => void;
  /** "main": the price-pane list (positioned by the parent). "panes": absolutely positioned lower-pane legends. */
  part: "main" | "panes";
}

/**
 * Price-pane legend (overlays, plus hidden oscillators so they can be shown
 * again) and one compact legend at the top-left of each lower pane.
 */
export default function Legend({ items, onToggle, onRemove, part }: Props) {
  const main = part === "main" ? items.filter((i) => !i.lower || !i.visible) : [];
  const panes = part === "panes" ? items.filter((i) => i.lower && i.visible && i.top !== null) : [];
  return (
    <>
      {main.length > 0 && (
        <ul
          aria-label="Indicator legend"
          className="pointer-events-auto flex flex-col gap-0.5 rounded-control bg-bg/90 px-2 py-1.5"
        >
          {main.map((item) => (
            <Row key={item.id} item={item} onToggle={onToggle} onRemove={onRemove} />
          ))}
        </ul>
      )}
      {panes.map((item) => (
        <ul
          key={item.id}
          aria-label={`${item.label} legend`}
          className="pointer-events-auto absolute left-3 z-10 rounded-md bg-bg/90 px-2"
          style={{ top: (item.top ?? 0) + 6 }}
        >
          <Row item={item} onToggle={onToggle} onRemove={onRemove} />
        </ul>
      ))}
    </>
  );
}

function Row({ item, onToggle, onRemove }: { item: LegendItem; onToggle: (id: string) => void; onRemove: (id: string) => void }) {
  return (
    <li className={`group flex h-[22px] items-center gap-2 ${item.visible ? "" : "opacity-55"}`}>
      {!item.lower && <span className="h-[3px] w-2.5 shrink-0 rounded-sm" style={{ background: item.color }} aria-hidden="true" />}
      <span className="whitespace-nowrap text-xs text-muted">{item.label}</span>
      {item.visible &&
        item.values.map((v, i) => (
          <span key={i} className="num whitespace-nowrap text-xs font-medium" style={{ color: item.lower && i === 0 && item.values.length === 1 ? "var(--text)" : v.color }}>
            {v.text}
          </span>
        ))}
      <span className="flex gap-0.5 pl-1">
        <button
          type="button"
          onClick={() => onToggle(item.id)}
          aria-label={item.visible ? `Hide ${item.label}` : `Show ${item.label}`}
          title={item.visible ? "Hide" : "Show"}
          className="flex size-5 items-center justify-center rounded text-faint hover:bg-surface-2 hover:text-text"
        >
          {item.visible ? <EyeIcon size={12} /> : <EyeOffIcon size={12} />}
        </button>
        <button
          type="button"
          onClick={() => onRemove(item.id)}
          aria-label={`Remove ${item.label}`}
          title="Remove"
          className="flex size-5 items-center justify-center rounded text-faint hover:bg-surface-2 hover:text-text"
        >
          <XIcon size={12} />
        </button>
      </span>
    </li>
  );
}
