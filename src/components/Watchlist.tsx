"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { INSTRUMENTS, formatPercent, formatPrice } from "@/lib/instruments";
import type { CalendarResponse, InstrumentMetaResponse, InstrumentName } from "@/lib/types";
import { BiasBadge, biasTitle } from "./Calendar";
import type { TickMap } from "@/hooks/usePrices";
import { SearchIcon } from "./icons";
import { GLASS } from "./ui";

interface WatchlistProps {
  selected: InstrumentName;
  onSelect: (name: InstrumentName) => void;
  ticks: TickMap;
  meta: InstrumentMetaResponse | null;
  /** News lean per instrument (MT5 economic calendar); null hides the badges. */
  calendar?: CalendarResponse | null;
}

export function Watchlist({ selected, onSelect, ticks, meta, calendar }: WatchlistProps) {
  const [query, setQuery] = useState("");
  const listRef = useRef<HTMLUListElement>(null);

  const q = query.trim().toLowerCase().replace(/[\s/_]/g, "");
  const visible = q
    ? INSTRUMENTS.filter((i) =>
        [i.name, i.label, i.nickname].some((s) => s.toLowerCase().replace(/[\s/_]/g, "").includes(q)),
      )
    : INSTRUMENTS;

  // Arrow keys move between rows and select, like a list box.
  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const buttons = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>("button[data-name]") ?? []);
    if (!buttons.length) return;
    e.preventDefault();
    const current = buttons.findIndex((b) => b === document.activeElement);
    let next = current;
    if (e.key === "ArrowDown") next = current < 0 ? 0 : Math.min(buttons.length - 1, current + 1);
    if (e.key === "ArrowUp") next = current < 0 ? 0 : Math.max(0, current - 1);
    if (e.key === "Home") next = 0;
    if (e.key === "End") next = buttons.length - 1;
    const btn = buttons[next];
    btn.focus();
    onSelect(btn.dataset.name as InstrumentName);
  };

  return (
    <nav aria-label="Watchlist" className={`flex w-60 shrink-0 flex-col gap-3 border-r px-3 py-4 ${GLASS}`}>
      <label className="flex h-9 shrink-0 items-center gap-2 rounded-lg bg-white/5 px-3 text-faint focus-within:outline-2 focus-within:outline-accent">
        <SearchIcon size={15} />
        <span className="sr-only">Search instruments</span>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search instruments"
          className="min-w-0 flex-1 bg-transparent text-[13px] text-text outline-none placeholder:text-faint focus-visible:outline-none"
        />
      </label>

      <div className="flex justify-between px-2 text-xs text-faint" aria-hidden="true">
        <span>Instrument</span>
        <span>Bid / Today</span>
      </div>

      <ul ref={listRef} onKeyDown={onKeyDown} className="-mx-1 flex min-h-0 flex-col gap-0.5 overflow-y-auto px-1">
        {visible.map((inst) => {
          const tick = ticks[inst.name];
          const prev = meta?.[inst.name]?.prevDailyClose ?? null;
          const mid = tick ? (tick.bid + tick.ask) / 2 : null;
          const change = mid !== null && prev ? ((mid - prev) / prev) * 100 : null;
          const isSel = inst.name === selected;
          return (
            <li key={inst.name}>
              <button
                type="button"
                data-name={inst.name}
                aria-current={isSel ? "true" : undefined}
                onClick={() => onSelect(inst.name)}
                className={`relative flex h-12 w-full items-center justify-between rounded-lg px-2 text-left transition-colors focus-visible:outline-offset-0 ${
                  isSel ? "bg-white/5" : "hover:bg-white/[0.03]"
                }`}
              >
                {isSel && <span className="absolute top-3 left-0 h-6 w-[3px] rounded-sm bg-accent" aria-hidden="true" />}
                <span className="flex flex-col gap-0.5">
                  <span className="flex items-center gap-1.5">
                    <span className={`text-[13px] leading-4 text-text ${isSel ? "font-semibold" : "font-medium"}`}>
                      {inst.display}
                    </span>
                    {calendar && (
                      <BiasBadge
                        bias={calendar.bias[inst.name]}
                        title={biasTitle(inst.name, calendar.bias[inst.name], calendar.events)}
                      />
                    )}
                  </span>
                  <span className="text-[11px] leading-[13px] text-faint">{inst.nickname}</span>
                </span>
                <span className="flex flex-col items-end gap-0.5">
                  <span className="num text-[13px] leading-[17px] text-text">{tick ? formatPrice(inst, tick.bid) : "—"}</span>
                  <span
                    className={`num text-[11px] leading-[15px] ${
                      change === null ? "text-faint" : change > 0 ? "text-buy" : change < 0 ? "text-sell" : "text-muted"
                    }`}
                  >
                    {change === null ? "—" : formatPercent(change)}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
        {visible.length === 0 && <li className="px-2 py-3 text-xs text-faint">No instruments match “{query}”</li>}
      </ul>
    </nav>
  );
}
