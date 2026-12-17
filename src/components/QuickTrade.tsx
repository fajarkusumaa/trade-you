"use client";

import { useState } from "react";
import { formatLots, formatPrice, getInstrument, lotsToUnits, marginUSD, toPoints } from "@/lib/instruments";
import type { InstrumentName, OrderResult, Tick } from "@/lib/types";
import { errorMessage, postJSON } from "@/hooks/api";
import { MinusIcon, PlusIcon } from "./icons";
import type { FillInfo, Side } from "./OrderPanel";

const LOT_KEY = "tradeyou.quickLot";
const MIN_LOT = 0.01;
const MAX_LOT = 100;
const round2 = (n: number) => Math.round(n * 100) / 100;

function readLot(): number {
  try {
    const v = Number(window.localStorage.getItem(LOT_KEY));
    if (Number.isFinite(v) && v >= MIN_LOT && v <= MAX_LOT) return round2(v);
  } catch {
    // storage unavailable
  }
  return 0.1;
}

function storeLot(lot: number) {
  try {
    window.localStorage.setItem(LOT_KEY, String(lot));
  } catch {
    // ignore
  }
}

interface QuickTradeProps {
  instrument: InstrumentName;
  tick: Tick | undefined;
  marginRate: number | null;
  freeMargin: number | null;
  onFilled: (info: FillInfo) => void;
  onFailed: (message: string, side: Side, lots: number) => void;
}

/**
 * One-click trading, like MetaTrader's chart panel: Sell / lot / Buy.
 * A click sends a market order immediately — no confirmation, no SL/TP.
 */
export function QuickTrade({ instrument, tick, marginRate, freeMargin, onFilled, onFailed }: QuickTradeProps) {
  const inst = getInstrument(instrument);
  const [lot, setLot] = useState<number>(readLot);
  const [lotText, setLotText] = useState<string>(() => formatLots(readLot()));
  const [pending, setPending] = useState<Side | null>(null);

  const commitLot = (n: number) => {
    const v = Math.min(MAX_LOT, Math.max(MIN_LOT, round2(n)));
    setLot(v);
    setLotText(formatLots(v));
    storeLot(v);
  };

  const live = !!tick && tick.tradeable;
  const spread = tick ? toPoints(inst, tick.ask - tick.bid) : null;

  const send = async (side: Side) => {
    if (!tick || !live || pending) return;
    const entry = side === "buy" ? tick.ask : tick.bid;
    const units = lotsToUnits(inst, lot);
    if (marginRate !== null && freeMargin !== null && marginUSD(inst, units, entry, marginRate) > freeMargin) {
      onFailed("Insufficient margin — reduce the lot size", side, lot);
      return;
    }
    setPending(side);
    try {
      const res = await postJSON<OrderResult>("/api/orders", {
        instrument,
        units: side === "buy" ? units : -units,
      });
      if (res.ok) onFilled({ instrument, side, lots: lot, price: res.price, expectedPrice: entry, tradeId: res.tradeId });
      else onFailed(res.error, side, lot);
    } catch (e) {
      onFailed(errorMessage(e), side, lot);
    } finally {
      setPending(null);
    }
  };

  const sideButton = (side: Side) => {
    const isBuy = side === "buy";
    const price = tick ? (isBuy ? tick.ask : tick.bid) : null;
    return (
      <button
        type="button"
        onClick={() => void send(side)}
        disabled={!live || pending !== null}
        aria-label={`${isBuy ? "Buy" : "Sell"} ${formatLots(lot)} ${inst.display} at market`}
        className={`flex h-11 w-[108px] flex-col justify-center rounded-md px-2.5 text-left transition-colors disabled:opacity-50 ${
          isBuy
            ? "items-end bg-buy/15 text-buy hover:bg-buy/25 active:bg-buy/35"
            : "items-start bg-sell/15 text-sell hover:bg-sell/25 active:bg-sell/35"
        }`}
      >
        <span className="text-[11px] font-semibold uppercase tracking-wide">
          {pending === side ? "Sending…" : isBuy ? "Buy" : "Sell"}
        </span>
        <span className="num text-[15px] font-medium text-text">{price !== null ? formatPrice(inst, price) : "—"}</span>
      </button>
    );
  };

  return (
    <div
      role="group"
      aria-label="One-click trading"
      className="pointer-events-auto flex items-center gap-1 rounded-control border border-border bg-bg/90 p-1 shadow-[0_4px_16px_rgba(0,0,0,0.3)] backdrop-blur"
    >
      {sideButton("sell")}
      <div className="flex w-[84px] flex-col items-center gap-0.5">
        <div className="flex h-7 w-full items-center rounded-md border border-border bg-surface-2">
          <button
            type="button"
            onClick={() => commitLot(lot - 0.01)}
            aria-label="Decrease lot"
            className="flex h-full w-6 items-center justify-center text-muted hover:text-text"
          >
            <MinusIcon size={12} />
          </button>
          <input
            value={lotText}
            onChange={(e) => setLotText(e.target.value)}
            onBlur={() => {
              const n = Number(lotText.replace(",", "."));
              if (Number.isFinite(n) && n > 0) commitLot(n);
              else setLotText(formatLots(lot));
            }}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            inputMode="decimal"
            aria-label="Quick trade lot size"
            className="num w-0 min-w-0 flex-1 bg-transparent text-center text-[13px] text-text outline-none"
          />
          <button
            type="button"
            onClick={() => commitLot(lot + 0.01)}
            aria-label="Increase lot"
            className="flex h-full w-6 items-center justify-center text-muted hover:text-text"
          >
            <PlusIcon size={12} />
          </button>
        </div>
        <span className="num text-[10px] text-faint">{!live ? "closed" : spread !== null ? `spread ${spread}` : ""}</span>
      </div>
      {sideButton("buy")}
    </div>
  );
}
