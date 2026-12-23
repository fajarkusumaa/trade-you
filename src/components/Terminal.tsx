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
import type { CloseResult, ConfigStatus, InstrumentName, ModifyResult, Trade } from "@/lib/types";
import { errorMessage, postJSON, putJSON } from "@/hooks/api";
import { useAccount } from "@/hooks/useAccount";
import { useCalendar } from "@/hooks/useCalendar";
import { useHistory } from "@/hooks/useHistory";
import { useInstrumentMeta } from "@/hooks/useInstrumentMeta";
import { usePrices } from "@/hooks/usePrices";
import { OrderPanel, type FillInfo, type Side } from "./OrderPanel";
import { PositionsPanel, type BottomTab } from "./PositionsPanel";
import { QuickTrade } from "./QuickTrade";
import { BottomResizeHandle, LayoutToggles, useLayout } from "./Layout";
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

const QUICK_KEY = "tradeyou.quickTrade";

function readQuickOn(): boolean {
  try {
    return window.localStorage.getItem(QUICK_KEY) !== "0";
  } catch {
    return true;
  }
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
  const calendar = useCalendar();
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

  const closeMany = useCallback(
    async (list: Trade[], label: string) => {
      const results = await Promise.allSettled(
        list.map((t) => postJSON<CloseResult>(`/api/trades/${encodeURIComponent(t.id)}/close`)),
      );
      let closed = 0;
      let realized = 0;
      const errors: string[] = [];
      for (const r of results) {
        if (r.status === "fulfilled" && r.value.ok) {
          closed++;
          realized += r.value.realizedPL;
        } else {
          errors.push(r.status === "fulfilled" ? (r.value.ok ? "" : r.value.error) : errorMessage(r.reason));
        }
      }
      const plText = `Realized P/L ${formatUSD(realized, { sign: true })}`;
      if (errors.length === 0) {
        push({
          kind: "success",
          title: `Closed ${closed} position${closed === 1 ? "" : "s"}`,
          detail: label,
          meta: plText,
          action: { label: "View history", onClick: () => changeTab("history") },
        });
      } else {
        push({
          kind: "error",
          title: `Closed ${closed} of ${list.length} positions`,
          detail: errors[0],
          meta: closed > 0 ? plText : label,
        });
      }
      await refreshAccount();
      if (history.data) void loadHistory();
    },
    [push, refreshAccount, changeTab, history.data, loadHistory],
  );

  const applySltp = useCallback(
    async (list: Trade[], sl: number | null, tp: number | null) => {
      const results = await Promise.allSettled(
        list.map((t) =>
          putJSON<ModifyResult>(`/api/trades/${encodeURIComponent(t.id)}/orders`, { stopLoss: sl, takeProfit: tp }),
        ),
      );
      const errors = results
        .map((r) => (r.status === "rejected" ? errorMessage(r.reason) : r.value.ok ? null : r.value.error))
        .filter((e): e is string => e !== null);
      const done = list.length - errors.length;
      const inst = list[0] ? getInstrument(list[0].instrument) : null;
      const level = (label: string, v: number | null) =>
        `${label} ${v === null || !inst ? "removed" : formatPrice(inst, v)}`;
      const detail = `${level("SL", sl)} · ${level("TP", tp)}`;
      if (errors.length === 0) {
        push({
          kind: "success",
          title: `Updated ${done} position${done === 1 ? "" : "s"}`,
          detail,
          meta: inst?.display ?? "",
        });
      } else {
        push({ kind: "error", title: `Updated ${done} of ${list.length} positions`, detail: errors[0], meta: detail });
      }
      await refreshAccount();
      return errors.length === 0;
    },
    [push, refreshAccount],
  );

  const { layout, toggle: togglePanel, setBottomHeight } = useLayout();
  const [quickOn, setQuickOn] = useState<boolean>(readQuickOn);
  const toggleQuick = () =>
    setQuickOn((on) => {
      try {
        window.localStorage.setItem(QUICK_KEY, on ? "0" : "1");
      } catch {
        // ignore
      }
      return !on;
    });

  const tick = ticks[selected];

  return (
    <div className="flex h-full min-w-[1200px] flex-col overflow-hidden" style={{ background: APP_BACKGROUND }}>
      <TopBar
        config={config}
        account={account}
        totalPL={totalPL}
        status={status}
        layoutControls={<LayoutToggles layout={layout} onToggle={togglePanel} />}
      />
      <div className="flex min-h-0 flex-1">
        {layout.left && <Watchlist selected={selected} onSelect={select} ticks={ticks} meta={meta} calendar={calendar.data} />}
        <main className="flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1">
            <ChartPanel
              instrument={selected}
              tick={tick ?? null}
              prevDailyClose={meta?.[selected]?.prevDailyClose ?? null}
              trades={selectedTrades}
              onApplySltp={applySltp}
              overlay={
                quickOn ? (
                  <QuickTrade
                    key={selected}
                    instrument={selected}
                    tick={tick}
                    marginRate={meta?.[selected]?.marginRate ?? null}
                    freeMargin={account?.marginAvailable ?? null}
                    onFilled={onFilled}
                    onFailed={onFailed}
                  />
                ) : null
              }
              headerActions={
                <button
                  type="button"
                  onClick={toggleQuick}
                  aria-pressed={quickOn}
                  aria-label="One-click trading"
                  title={`One-click trading ${quickOn ? "on" : "off"} — orders are sent immediately, without confirmation`}
                  className={`flex size-[34px] shrink-0 items-center justify-center rounded-control border transition-colors ${
                    quickOn ? "border-accent/40 bg-accent/10" : "border-transparent bg-surface-2 hover:bg-border"
                  }`}
                >
                  <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={quickOn ? "text-accent" : "text-muted"} aria-hidden="true">
                    <path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z" />
                  </svg>
                </button>
              }
            />
          </div>
          {layout.bottom && (
            <div className="relative z-20 shrink-0" style={{ height: layout.bottomHeight }}>
              <BottomResizeHandle height={layout.bottomHeight} onResize={setBottomHeight} />
              <PositionsPanel
                tab={tab}
                onTab={changeTab}
                trades={trades}
                ticks={ticks}
                account={account}
                totalPL={totalPL}
                history={history}
                onClose={closeTrade}
                onCloseMany={closeMany}
                symbol={selected}
                calendar={calendar}
              />
            </div>
          )}
        </main>
        {layout.right && (
          <OrderPanel
            key={selected}
            instrument={selected}
            tick={tick}
            marginRate={meta?.[selected]?.marginRate ?? null}
            account={account}
            onFilled={onFilled}
            onFailed={onFailed}
          />
        )}
      </div>
      <Toasts
        toasts={toasts}
        onDismiss={dismiss}
        offset={{ right: (layout.right ? 300 : 0) + 16, bottom: (layout.bottom ? layout.bottomHeight : 0) + 16 }}
      />
    </div>
  );
}
