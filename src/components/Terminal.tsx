"use client";

import dynamic from "next/dynamic";
import { useCallback, useMemo, useRef, useState } from "react";
import {
  DEFAULT_INSTRUMENT,
  INSTRUMENT_NAMES,
  formatLots,
  formatPrice,
  formatUSD,
  getInstrument,
  isInstrumentName,
} from "@/lib/instruments";
import type { CloseResult, ConfigStatus, InstrumentName, Trade } from "@/lib/types";
import { errorMessage, postJSON } from "@/hooks/api";
import { useAccount } from "@/hooks/useAccount";
import { useHistory } from "@/hooks/useHistory";
import { useInstrumentMeta } from "@/hooks/useInstrumentMeta";
import { usePrices } from "@/hooks/usePrices";
import { OrderPanel, type FillInfo, type Side } from "./OrderPanel";
import { PositionsPanel, type BottomTab } from "./PositionsPanel";
import { Toasts, type ToastItem } from "./Toasts";
import { TopBar } from "./TopBar";
import { Watchlist } from "./Watchlist";
import { APP_BACKGROUND, liveTradePL, sideLabel, signed, unitsToLots } from "./ui";

const ChartPanel = dynamic(() => import("@/components/chart/ChartPanel"), { ssr: false });

const STORAGE_KEY = "tradeyou.selectedInstrument";

function readStoredInstrument(): InstrumentName {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    if (v && isInstrumentName(v)) return v;
  } catch {
    // storage unavailable
  }
  return DEFAULT_INSTRUMENT;
}

export function Terminal({ config }: { config: ConfigStatus }) {
  const [selected, setSelected] = useState<InstrumentName>(readStoredInstrument);
  const [tab, setTab] = useState<BottomTab>("positions");
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastSeq = useRef(0);

  const { ticks, status } = usePrices(INSTRUMENT_NAMES);
  const { data: accountData, refresh: refreshAccount } = useAccount();
  const meta = useInstrumentMeta();
  const history = useHistory();
  const { load: loadHistory } = history;

  const account = accountData?.account ?? null;
  const trades = accountData?.trades ?? null;

  const totalPL = useMemo(() => {
    if (!trades) return null;
    return trades.reduce((sum, t) => sum + liveTradePL(t, ticks[t.instrument]), 0);
  }, [trades, ticks]);

  const selectedTrades = useMemo(() => (trades ?? []).filter((t) => t.instrument === selected), [trades, selected]);

  const select = useCallback((name: InstrumentName) => {
    setSelected(name);
    try {
      window.localStorage.setItem(STORAGE_KEY, name);
    } catch {
      // ignore
    }
  }, []);

  const changeTab = useCallback(
    (t: BottomTab) => {
      setTab(t);
      if (t === "history") void loadHistory();
    },
    [loadHistory],
  );

  const dismiss = useCallback((id: number) => setToasts((ts) => ts.filter((t) => t.id !== id)), []);
  const push = useCallback((t: Omit<ToastItem, "id">) => {
    const id = ++toastSeq.current;
    setToasts((ts) => [...ts.slice(-2), { ...t, id }]);
  }, []);

  const onFilled = useCallback(
    (f: FillInfo) => {
      const inst = getInstrument(f.instrument);
      const word = f.side === "buy" ? "Buy" : "Sell";
      let meta = `Trade ID #${f.tradeId}`;
      if (f.expectedPrice !== null) {
        const slip = (f.price - f.expectedPrice) * (f.side === "buy" ? 1 : -1);
        const decimals = inst.name === "XAU_USD" ? 2 : inst.precision;
        if (Math.abs(slip) >= Math.pow(10, -decimals) / 2) meta += ` · slippage ${signed(slip, decimals)}`;
      }
      push({
        kind: "success",
        title: "Order filled",
        detail: `${word} ${formatLots(f.lots)} ${inst.display} @ ${formatPrice(inst, f.price)}`,
        meta,
        action: { label: "View position", onClick: () => changeTab("positions") },
      });
      void refreshAccount();
    },
    [push, refreshAccount, changeTab],
  );

  const onFailed = useCallback(
    (message: string, side: Side, lots: number) => {
      push({
        kind: "error",
        title: "Order not filled",
        detail: message,
        meta: `${side === "buy" ? "Buy" : "Sell"} ${formatLots(lots)} ${getInstrument(selected).display}`,
      });
      void refreshAccount();
    },
    [push, refreshAccount, selected],
  );

  const closeTrade = useCallback(
    async (trade: Trade): Promise<string | null> => {
      const inst = getInstrument(trade.instrument);
      const desc = `${sideLabel(trade.units)} ${formatLots(unitsToLots(inst, trade.units))} ${inst.display}`;
      try {
        const res = await postJSON<CloseResult>(`/api/trades/${encodeURIComponent(trade.id)}/close`);
        if (!res.ok) {
          push({ kind: "error", title: "Position not closed", detail: res.error, meta: desc });
          return res.error;
        }
        push({
          kind: "success",
          title: "Position closed",
          detail: `${desc} @ ${formatPrice(inst, res.price)}`,
          meta: `Realized P/L ${formatUSD(res.realizedPL, { sign: true })}`,
          action: { label: "View history", onClick: () => changeTab("history") },
        });
        await refreshAccount();
        if (history.data) void loadHistory();
        return null;
      } catch (e) {
        const msg = errorMessage(e);
        push({ kind: "error", title: "Position not closed", detail: msg, meta: desc });
        return msg;
      }
    },
    [push, refreshAccount, changeTab, history.data, loadHistory],
  );

  const tick = ticks[selected];

  return (
    <div className="flex h-full min-w-[1200px] flex-col overflow-hidden" style={{ background: APP_BACKGROUND }}>
      <TopBar config={config} account={account} totalPL={totalPL} status={status} />
      <div className="flex min-h-0 flex-1">
        <Watchlist selected={selected} onSelect={select} ticks={ticks} meta={meta} />
        <main className="flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1">
            <ChartPanel
              instrument={selected}
              tick={tick ?? null}
              prevDailyClose={meta?.[selected]?.prevDailyClose ?? null}
              trades={selectedTrades}
            />
          </div>
          <PositionsPanel
            tab={tab}
            onTab={changeTab}
            trades={trades}
            ticks={ticks}
            account={account}
            totalPL={totalPL}
            history={history}
            onClose={closeTrade}
          />
        </main>
        <OrderPanel
          key={selected}
          instrument={selected}
          tick={tick}
          marginRate={meta?.[selected]?.marginRate ?? null}
          account={account}
          onFilled={onFilled}
          onFailed={onFailed}
        />
      </div>
      <Toasts toasts={toasts} onDismiss={dismiss} />
    </div>
  );
}
