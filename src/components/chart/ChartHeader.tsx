"use client";

import type { ReactNode } from "react";
import { formatPercent, formatPrice, type Instrument } from "@/lib/instruments";

interface Props {
  inst: Instrument;
  price: number | null;
  prevDailyClose: number | null;
  children: ReactNode; // right-side controls
}

export default function ChartHeader({ inst, price, prevDailyClose, children }: Props) {
  const change = price !== null && prevDailyClose ? price - prevDailyClose : null;
  const pct = change !== null && prevDailyClose ? (change / prevDailyClose) * 100 : null;
  const tone = change === null || change === 0 ? "text-muted" : change > 0 ? "text-buy" : "text-sell";
  const sign = change === null || change === 0 ? "" : change > 0 ? "+" : "−";

  return (
    <header className="flex h-[76px] shrink-0 items-center gap-4 border-b border-border px-6">
      <div className="flex min-w-0 flex-col gap-0.5">
        <h2 className="text-xl font-semibold leading-6 text-text">{inst.display}</h2>
        <p className="truncate text-xs text-muted">{inst.label}</p>
      </div>
      <div className="h-9 w-px shrink-0 bg-border" aria-hidden="true" />
      <div className="flex min-w-0 items-end gap-3">
        <span className="num text-[28px] font-medium leading-[37px] tracking-[-0.5px] text-text" aria-label="Bid price">
          {price !== null ? formatPrice(inst, price) : "—"}
        </span>
        {change !== null && pct !== null && (
          <span className={`num whitespace-nowrap pb-[5px] text-sm ${tone}`} aria-label="Change since previous daily close">
            {sign}
            {formatPrice(inst, Math.abs(change))} ({formatPercent(pct)})
          </span>
        )}
      </div>
      <div className="flex-1" />
      {children}
    </header>
  );
}
