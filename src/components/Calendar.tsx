"use client";

import { useState } from "react";
import { currenciesOf, formatCalendarValue } from "@/lib/calendar";
import { getInstrument } from "@/lib/instruments";
import type { CalendarEvent, CalendarResponse, InstrumentBias, InstrumentName } from "@/lib/types";

const timeFmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

const BIAS_TEXT = { up: "leans up", down: "leans down", neutral: "no clear lean" } as const;

/** Tooltip text: lean plus the releases behind it, and any big release coming up. */
export function biasTitle(name: InstrumentName, b: InstrumentBias, events: CalendarEvent[]): string {
  const byId = new Map(events.map((e) => [e.id, e]));
  const lines = [`${getInstrument(name).display} ${BIAS_TEXT[b.bias]} on recent news (score ${b.score})`];
  for (const id of b.reasons.slice(0, 3)) {
    const e = byId.get(id);
    if (!e) continue;
    lines.push(
      `${e.impact === "positive" ? "▲" : "▼"} ${e.currency} ${e.name}: ${formatCalendarValue(e, e.actual)} vs ${formatCalendarValue(e, e.forecast)} forecast`,
    );
  }
  const next = b.upcoming ? byId.get(b.upcoming) : undefined;
  if (next) lines.push(`⚡ ${next.currency} ${next.name} at ${timeFmt.format(next.time * 1000)} (high impact)`);
  lines.push("Context only, not a trading signal.");
  return lines.join("\n");
}

/** ▲ / ▼ lean and ⚡ upcoming high-impact release, for the watchlist. */
export function BiasBadge({ bias, title }: { bias: InstrumentBias; title: string }) {
  if (bias.bias === "neutral" && !bias.upcoming) return null;
  return (
    <span className="flex items-center gap-0.5 text-[11px] leading-none" title={title}>
      {bias.upcoming && (
        <span className="text-practice" aria-label="High-impact release within the hour">
          ⚡
        </span>
      )}
      {bias.bias === "up" && (
        <span className="text-buy" aria-label="News leans up">
          ▲
        </span>
      )}
      {bias.bias === "down" && (
        <span className="text-sell" aria-label="News leans down">
          ▼
        </span>
      )}
    </span>
  );
}

function Importance({ level }: { level: number }) {
  return (
    <span className="flex gap-0.5" aria-label={["", "Low", "Moderate", "High"][level] + " importance"}>
      {[1, 2, 3].map((i) => (
        <span
          key={i}
          className={`size-1.5 rounded-full ${i <= level ? (level === 3 ? "bg-sell" : level === 2 ? "bg-practice" : "bg-muted") : "bg-border"}`}
        />
      ))}
    </span>
  );
}

const TH = "sticky top-0 z-[1] h-8 border-b border-border bg-[#0b0c0e] text-xs font-normal text-faint";
const TD = "h-10 border-b border-border text-[13px] text-text";

interface CalendarTableProps {
  data: CalendarResponse | null;
  error: string | null;
  symbol: InstrumentName;
}

export function CalendarTable({ data, error, symbol }: CalendarTableProps) {
  const [onlySymbol, setOnlySymbol] = useState(true);
  const [minImportance, setMinImportance] = useState<1 | 2 | 3>(2);

  if (error && !data) return <p className="flex h-full items-center justify-center text-[13px] text-faint">{error}</p>;
  if (!data) return <p className="flex h-full items-center justify-center text-[13px] text-faint">Loading calendar…</p>;

  const { base, quote } = currenciesOf(symbol);
  const now = data.generatedAt; // refreshed every minute
  const events = data.events.filter(
    (e) => e.importance >= minImportance && (!onlySymbol || e.currency === base || e.currency === quote),
  );
  const nextIndex = events.findIndex((e) => e.time > now);

  const chip = (active: boolean) =>
    `h-6 rounded px-2 text-xs ${active ? "bg-white/10 text-text" : "text-muted hover:text-text"}`;

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-3 py-2">
        <div className="flex gap-1" role="group" aria-label="Currencies">
          <button type="button" aria-pressed={onlySymbol} onClick={() => setOnlySymbol(true)} className={chip(onlySymbol)}>
            {getInstrument(symbol).display}
          </button>
          <button type="button" aria-pressed={!onlySymbol} onClick={() => setOnlySymbol(false)} className={chip(!onlySymbol)}>
            All currencies
          </button>
        </div>
        <div className="flex gap-1" role="group" aria-label="Importance">
          {([3, 2, 1] as const).map((lvl) => (
            <button
              key={lvl}
              type="button"
              aria-pressed={minImportance === lvl}
              onClick={() => setMinImportance(lvl)}
              className={chip(minImportance === lvl)}
            >
              {lvl === 3 ? "High" : lvl === 2 ? "Moderate+" : "All"}
            </button>
          ))}
        </div>
        <span className="ml-auto text-xs text-faint">
          ▲/▼ = MT5&apos;s verdict for the currency (actual vs forecast). Context only, not a signal.
        </span>
      </div>

      {events.length === 0 ? (
        <p className="py-6 text-center text-[13px] text-faint">No events in the last and next 7 days for this filter</p>
      ) : (
        <table className="w-full table-fixed border-collapse">
          <colgroup>
            <col className="w-[110px]" />
            <col className="w-14" />
            <col className="w-[70px]" />
            <col />
            <col className="w-[90px]" />
            <col className="w-[90px]" />
            <col className="w-[90px]" />
            <col className="w-[70px]" />
          </colgroup>
          <thead>
            <tr>
              <th className={`${TH} text-left`}>Time</th>
              <th className={`${TH} text-left`}>Cur.</th>
              <th className={`${TH} text-left`}>Impact</th>
              <th className={`${TH} text-left`}>Event</th>
              <th className={`${TH} text-right`}>Actual</th>
              <th className={`${TH} text-right`}>Forecast</th>
              <th className={`${TH} text-right`}>Previous</th>
              <th className={`${TH} text-right`}>Effect</th>
            </tr>
          </thead>
          <tbody>
            {events.map((e, i) => {
              const released = e.actual !== null;
              return (
                <tr key={e.id} className={i === nextIndex ? "shadow-[inset_0_2px_0_0_var(--color-accent)]" : undefined}>
                  <td className={`${TD} num ${released ? "text-muted" : ""}`}>{timeFmt.format(e.time * 1000)}</td>
                  <td className={`${TD} font-semibold`}>{e.currency}</td>
                  <td className={TD}>
                    <Importance level={e.importance} />
                  </td>
                  <td className={`${TD} truncate pr-3`} title={`${e.country}: ${e.name}`}>
                    {e.name}
                  </td>
                  <td className={`${TD} num text-right font-semibold`}>{formatCalendarValue(e, e.actual)}</td>
                  <td className={`${TD} num text-right text-muted`}>{formatCalendarValue(e, e.forecast)}</td>
                  <td className={`${TD} num text-right text-muted`}>{formatCalendarValue(e, e.previous)}</td>
                  <td className={`${TD} text-right`}>
                    {e.impact === "positive" && <span className="text-buy">▲ {e.currency}</span>}
                    {e.impact === "negative" && <span className="text-sell">▼ {e.currency}</span>}
                    {e.impact === "none" && <span className="text-faint">{released ? "—" : ""}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
