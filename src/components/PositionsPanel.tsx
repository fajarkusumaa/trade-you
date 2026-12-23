"use client";

import { useEffect, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { formatLots, formatPrice, formatUSD, getInstrument } from "@/lib/instruments";
import type { AccountSummary, CalendarResponse, ClosedTrade, InstrumentName, Trade } from "@/lib/types";
import { CalendarTable } from "./Calendar";
import { BulkActions } from "./BulkActions";
import type { TickMap } from "@/hooks/usePrices";
import { XIcon } from "./icons";
import { GLASS, currentExitPrice, liveTradePL, plColor, sideLabel, unitsToLots } from "./ui";

export type BottomTab = "positions" | "orders" | "history" | "calendar";

interface PositionsPanelProps {
  tab: BottomTab;
  onTab: (tab: BottomTab) => void;
  trades: Trade[] | null;
  ticks: TickMap;
  account: AccountSummary | null;
  totalPL: number | null;
  history: { data: ClosedTrade[] | null; loading: boolean; error: string | null };
  /** Returns an error message, or null on success. */
  onClose: (trade: Trade) => Promise<string | null>;
  onCloseMany: (trades: Trade[], label: string) => Promise<void>;
  symbol: InstrumentName; // instrument on the chart, for "Close all <symbol>"
  /** Economic calendar; the tab is hidden when the broker has none. */
  calendar: { data: CalendarResponse | null; error: string | null; unavailable: boolean };
}

const TABS: { id: BottomTab; label: (n: number) => string }[] = [
  { id: "positions", label: (n) => `Positions (${n})` },
  { id: "orders", label: () => "Orders" },
  { id: "history", label: () => "History" },
  { id: "calendar", label: () => "Calendar" },
];

export function PositionsPanel({
  tab,
  onTab,
  trades,
  ticks,
  account,
  totalPL,
  history,
  onClose,
  onCloseMany,
  symbol,
  calendar,
}: PositionsPanelProps) {
  const count = trades?.length ?? 0;
  const tabs = calendar.unavailable ? TABS.filter((t) => t.id !== "calendar") : TABS;

  const onTabKey = (e: ReactKeyboardEvent, i: number) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const next = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
    onTab(next.id);
    document.getElementById(`tab-${next.id}`)?.focus();
  };

  return (
    <section aria-label="Positions and history" className={`flex h-full flex-col border-t ${GLASS}`}>
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-border pr-6">
      <div role="tablist" aria-label="Account activity" className="flex h-11 items-end gap-6 px-6">
        {tabs.map((t, i) => {
          const active = t.id === tab;
          return (
            <button
              key={t.id}
              id={`tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`panel-${t.id}`}
              tabIndex={active ? 0 : -1}
              onClick={() => onTab(t.id)}
              onKeyDown={(e) => onTabKey(e, i)}
              className={`-mb-px flex h-11 items-center border-b-2 text-[13px] focus-visible:outline-offset-[-2px] ${
                active ? "border-accent font-semibold text-text" : "border-transparent font-medium text-muted hover:text-text"
              }`}
            >
              {t.label(count)}
            </button>
          );
        })}
      </div>
      {tab === "positions" && trades && trades.length > 0 && (
        <BulkActions trades={trades} ticks={ticks} symbol={symbol} onCloseMany={onCloseMany} />
      )}
      </div>

      <div id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`} className="min-h-0 flex-1 overflow-y-auto px-6 pt-1">
        {tab === "positions" && <PositionsTable trades={trades} ticks={ticks} onClose={onClose} />}
        {tab === "orders" && <Empty>No pending orders — v1 only places market orders</Empty>}
        {tab === "history" && <HistoryTable {...history} />}
        {tab === "calendar" && <CalendarTable data={calendar.data} error={calendar.error} symbol={symbol} />}
      </div>

      {tab === "positions" && (
        <div className="flex h-10 shrink-0 items-center justify-between px-6">
          <span className="text-xs text-faint">
            {account
              ? `Used margin ${formatUSD(account.marginUsed)} · Free margin ${formatUSD(account.marginAvailable)}`
              : ""}
          </span>
          <span className="flex items-center gap-3 pr-11">
            <span className="text-xs text-muted">Total P/L</span>
            <span className={`num text-sm font-semibold ${totalPL !== null ? plColor(totalPL) : "text-faint"}`}>
              {totalPL !== null ? formatUSD(totalPL, { sign: true }) : "—"}
            </span>
          </span>
        </div>
      )}
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <div className="flex h-full items-center justify-center text-[13px] text-faint">{children}</div>;
}

const TH = "sticky top-0 z-[1] h-8 border-b border-border bg-[#0b0c0e] text-xs font-normal text-faint";

function PositionsTable({
  trades,
  ticks,
  onClose,
}: {
  trades: Trade[] | null;
  ticks: TickMap;
  onClose: (trade: Trade) => Promise<string | null>;
}) {
  if (trades === null) return <Empty>Loading positions…</Empty>;
  if (trades.length === 0) return <Empty>No open positions</Empty>;
  return (
    <table className="w-full table-fixed border-collapse">
      <colgroup>
        <col className="w-[110px]" />
        <col className="w-16" />
        <col className="w-14" />
        <col className="w-[100px]" />
        <col className="w-24" />
        <col className="w-24" />
        <col className="w-[100px]" />
        <col />
        <col className="w-11" />
      </colgroup>
      <thead>
        <tr>
          <th className={`${TH} text-left`}>Instrument</th>
          <th className={`${TH} text-left`}>Side</th>
          <th className={`${TH} text-left`}>Lot</th>
          <th className={`${TH} text-right`}>Open price</th>
          <th className={`${TH} text-right`}>SL</th>
          <th className={`${TH} text-right`}>TP</th>
          <th className={`${TH} text-right`}>Current</th>
          <th className={`${TH} text-right`}>P/L</th>
          <th className={TH}>
            <span className="sr-only">Actions</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {trades.map((t) => (
          <PositionRow key={t.id} trade={t} ticks={ticks} onClose={onClose} />
        ))}
      </tbody>
    </table>
  );
}

const TD = "h-11 border-b border-border text-[13px] text-text";

function PositionRow({
  trade,
  ticks,
  onClose,
}: {
  trade: Trade;
  ticks: TickMap;
  onClose: (trade: Trade) => Promise<string | null>;
}) {
  const inst = getInstrument(trade.instrument);
  const tick = ticks[trade.instrument];
  const current = currentExitPrice(trade, tick);
  const pl = liveTradePL(trade, tick);
  const [mode, setMode] = useState<"idle" | "confirm" | "closing">("idle");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (mode !== "confirm") return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMode("idle");
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [mode]);

  const confirmClose = async () => {
    setMode("closing");
    const err = await onClose(trade);
    if (err) {
      setError(err);
      setMode("idle");
    }
  };

  const desc = `${sideLabel(trade.units)} ${formatLots(unitsToLots(inst, trade.units))} ${inst.display}`;

  return (
    <tr>
      <td className={`${TD} font-semibold`}>{inst.display}</td>
      <td className={TD}>
        <SidePill units={trade.units} />
      </td>
      <td className={`${TD} num`}>{formatLots(unitsToLots(inst, trade.units))}</td>
      <td className={`${TD} num text-right`}>{formatPrice(inst, trade.price)}</td>
      <td className={`${TD} num text-right`}>{trade.stopLoss !== undefined ? formatPrice(inst, trade.stopLoss) : "—"}</td>
      <td className={`${TD} num text-right`}>{trade.takeProfit !== undefined ? formatPrice(inst, trade.takeProfit) : "—"}</td>
      <td className={`${TD} num text-right`}>{current !== null ? formatPrice(inst, current) : "—"}</td>
      <td className={`${TD} text-right`}>
        {mode === "idle" ? (
          <span className="flex flex-col items-end">
            <span className={`num font-semibold ${plColor(pl)}`}>{formatUSD(pl, { sign: true })}</span>
            {error && (
              <span className="max-w-full truncate text-[11px] text-sell" role="alert" title={error}>
                {error}
              </span>
            )}
          </span>
        ) : (
          <span className="flex items-center justify-end gap-2">
            <span className="text-xs text-muted">Close at market?</span>
            <button
              type="button"
              onClick={() => setMode("idle")}
              disabled={mode === "closing"}
              className="h-7 rounded-md px-2 text-xs text-muted hover:bg-white/5 hover:text-text disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              autoFocus
              onClick={confirmClose}
              disabled={mode === "closing"}
              className="h-7 rounded-md bg-sell px-2.5 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-60"
            >
              {mode === "closing" ? "Closing…" : "Close"}
            </button>
          </span>
        )}
      </td>
      <td className={`${TD} text-right`}>
        {mode === "idle" && (
          <button
            type="button"
            aria-label={`Close position ${desc}`}
            onClick={() => {
              setError(null);
              setMode("confirm");
            }}
            className="ml-auto flex size-7 items-center justify-center rounded-md bg-white/5 text-muted hover:bg-white/10 hover:text-text"
          >
            <XIcon size={14} />
          </button>
        )}
      </td>
    </tr>
  );
}

function SidePill({ units }: { units: number }) {
  const buy = units > 0;
  return (
    <span
      className={`rounded px-2 py-0.5 text-xs font-semibold ${buy ? "bg-buy/[0.12] text-buy" : "bg-sell/[0.12] text-sell"}`}
    >
      {buy ? "Buy" : "Sell"}
    </span>
  );
}

const timeFmt = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function HistoryTable({ data, loading, error }: { data: ClosedTrade[] | null; loading: boolean; error: string | null }) {
  if (error && !data) return <Empty>Couldn’t load history: {error}</Empty>;
  if (!data) return <Empty>{loading ? "Loading history…" : "No closed trades yet"}</Empty>;
  if (data.length === 0) return <Empty>No closed trades yet</Empty>;
  return (
    <table className="w-full table-fixed border-collapse">
      <colgroup>
        <col className="w-[110px]" />
        <col className="w-16" />
        <col className="w-14" />
        <col className="w-[100px]" />
        <col className="w-[100px]" />
        <col className="w-[120px]" />
        <col className="w-[120px]" />
        <col />
      </colgroup>
      <thead>
        <tr>
          <th className={`${TH} text-left`}>Instrument</th>
          <th className={`${TH} text-left`}>Side</th>
          <th className={`${TH} text-left`}>Lot</th>
          <th className={`${TH} text-right`}>Open price</th>
          <th className={`${TH} text-right`}>Close price</th>
          <th className={`${TH} text-right`}>Opened</th>
          <th className={`${TH} text-right`}>Closed</th>
          <th className={`${TH} text-right`}>P/L</th>
        </tr>
      </thead>
      <tbody>
        {data.map((t) => {
          const inst = getInstrument(t.instrument);
          return (
            <tr key={t.id}>
              <td className={`${TD} font-semibold`}>{inst.display}</td>
              <td className={TD}>
                <SidePill units={t.units} />
              </td>
              <td className={`${TD} num`}>{formatLots(unitsToLots(inst, t.units))}</td>
              <td className={`${TD} num text-right`}>{formatPrice(inst, t.price)}</td>
              <td className={`${TD} num text-right`}>{formatPrice(inst, t.closePrice)}</td>
              <td className={`${TD} num text-right text-muted`}>{timeFmt.format(t.openTime * 1000)}</td>
              <td className={`${TD} num text-right text-muted`}>{timeFmt.format(t.closeTime * 1000)}</td>
              <td className={`${TD} num text-right font-semibold`}>
                <span className={plColor(t.realizedPL)}>{formatUSD(t.realizedPL, { sign: true })}</span>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
