"use client";

import { useEffect, useRef, useState } from "react";
import { formatUSD, getInstrument } from "@/lib/instruments";
import type { InstrumentName, Trade } from "@/lib/types";
import type { TickMap } from "@/hooks/usePrices";
import { liveTradePL, plColor } from "./ui";

type BulkKind = "all" | "profit" | "loss" | "buy" | "sell" | "symbol";

interface BulkDef {
  kind: BulkKind;
  label: string;
  match: (t: Trade, pl: number) => boolean;
}

function defs(symbol: InstrumentName): BulkDef[] {
  const display = getInstrument(symbol).display;
  return [
    { kind: "all", label: "Close all positions", match: () => true },
    { kind: "profit", label: "Close profitable", match: (_t, pl) => pl > 0 },
    { kind: "loss", label: "Close losing", match: (_t, pl) => pl < 0 },
    { kind: "buy", label: "Close all Buy", match: (t) => t.units > 0 },
    { kind: "sell", label: "Close all Sell", match: (t) => t.units < 0 },
    { kind: "symbol", label: `Close all ${display}`, match: (t) => t.instrument === symbol },
  ];
}

function select(trades: Trade[], ticks: TickMap, def: BulkDef) {
  const picked: Trade[] = [];
  let pl = 0;
  for (const t of trades) {
    const v = liveTradePL(t, ticks[t.instrument]);
    if (def.match(t, v)) {
      picked.push(t);
      pl += v;
    }
  }
  return { picked, pl };
}

interface BulkActionsProps {
  trades: Trade[];
  ticks: TickMap;
  symbol: InstrumentName; // instrument currently on the chart
  /** Closes the given trades; resolves when every request has finished. */
  onCloseMany: (trades: Trade[], label: string) => Promise<void>;
}

export function BulkActions({ trades, ticks, symbol, onCloseMany }: BulkActionsProps) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState<BulkDef | null>(null);
  const [busy, setBusy] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const close = () => {
    if (busy) return;
    setOpen(false);
    setConfirm(null);
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node) && !busy) {
        setOpen(false);
        setConfirm(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || busy) return;
      setOpen(false);
      setConfirm(null);
      buttonRef.current?.focus();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, busy]);

  const run = async (def: BulkDef) => {
    // Re-evaluate at confirm time: "profitable" is whatever is profitable right now.
    const { picked } = select(trades, ticks, def);
    if (picked.length === 0) return;
    setBusy(true);
    try {
      await onCloseMany(picked, def.label);
    } finally {
      setBusy(false);
      setOpen(false);
      setConfirm(null);
    }
  };

  const items = defs(symbol).map((d) => ({ def: d, ...select(trades, ticks, d) }));
  const current = confirm ? items.find((i) => i.def.kind === confirm.kind) : null;

  return (
    <div ref={wrapRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => (open ? close() : setOpen(true))}
        disabled={trades.length === 0}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors disabled:opacity-40 ${
          open ? "border-accent/40 bg-accent/10 text-text" : "border-border bg-surface-2 text-muted hover:text-text"
        }`}
      >
        Close positions
        <svg width={12} height={12} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {open && (
        <div className="absolute bottom-[calc(100%+6px)] right-0 z-40 w-72 rounded-panel border border-border bg-surface p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.45)]">
          {!current ? (
            <ul role="menu" aria-label="Bulk close">
              {items.map(({ def, picked, pl }, i) => (
                <li key={def.kind} role="none">
                  {i === 3 || i === 5 ? <div className="my-1 h-px bg-border" /> : null}
                  <button
                    type="button"
                    role="menuitem"
                    disabled={picked.length === 0}
                    onClick={() => setConfirm(def)}
                    className="flex h-9 w-full items-center justify-between gap-3 rounded-md px-2.5 text-left text-[13px] text-text hover:bg-surface-2 disabled:text-faint disabled:hover:bg-transparent"
                  >
                    <span className="truncate">{def.label}</span>
                    <span className="flex shrink-0 items-center gap-2">
                      {picked.length > 0 && (
                        <span className={`num text-xs ${plColor(pl)}`}>{formatUSD(pl, { sign: true })}</span>
                      )}
                      <span className="num flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-border px-1 text-[11px] text-muted">
                        {picked.length}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div role="alertdialog" aria-label={`Confirm ${current.def.label}`} className="flex flex-col gap-3 p-2">
              <div>
                <p className="text-[13px] font-semibold text-text">
                  {current.def.label}?
                </p>
                <p className="mt-1 text-xs text-muted">
                  {current.picked.length} position{current.picked.length === 1 ? "" : "s"} will be closed at market.
                </p>
              </div>
              <div className="flex items-center justify-between rounded-md bg-surface-2 px-2.5 py-2">
                <span className="text-xs text-muted">Estimated P/L</span>
                <span className={`num text-[13px] font-semibold ${plColor(current.pl)}`}>
                  {formatUSD(current.pl, { sign: true })}
                </span>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setConfirm(null)}
                  disabled={busy}
                  className="h-9 flex-1 rounded-control border border-border bg-surface-2 text-[13px] font-medium text-text hover:bg-border"
                >
                  Back
                </button>
                <button
                  type="button"
                  onClick={() => void run(current.def)}
                  disabled={busy || current.picked.length === 0}
                  autoFocus
                  className="h-9 flex-1 rounded-control bg-sell text-[13px] font-semibold text-white hover:bg-sell/90 disabled:opacity-60"
                >
                  {busy ? "Closing…" : `Close ${current.picked.length}`}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
