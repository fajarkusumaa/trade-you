"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Granularity, IndicatorConfig, InstrumentName, Tick, Trade } from "@/lib/types";
import { formatUSD, getInstrument } from "@/lib/instruments";
import { BulkSltpBar, groupPLAt, initialEdit, sideOf, type BulkEdit } from "./BulkSltpBar";
import ChartHeader from "./ChartHeader";
import IndicatorMenu from "./IndicatorMenu";
import Legend from "./Legend";
import TimeframeControl from "./TimeframeControl";
import { ChartController } from "./controller";
import { loadPrefs, savePrefs, type ChartPrefs } from "./model";
import { createStore, type LegendItem } from "./store";
import { useCandles } from "./useCandles";

export interface ChartPanelProps {
  instrument: InstrumentName;
  tick: Tick | null; // latest tick for this instrument
  prevDailyClose: number | null; // for header change / %
  trades: Trade[]; // open trades of this instrument (entry/SL/TP lines)
  overlay?: ReactNode; // shown at the chart's top-left, above the legend (one-click trading)
  headerActions?: ReactNode; // extra controls at the end of the chart header
  /** Set (number), remove (null) SL/TP on the given trades. Resolves true when every trade was updated. */
  onApplySltp?: (trades: Trade[], sl: number | null, tp: number | null) => Promise<boolean>;
}

export default function ChartPanel({
  instrument,
  tick,
  prevDailyClose,
  trades,
  overlay,
  headerActions,
  onApplySltp,
}: ChartPanelProps) {
  const inst = getInstrument(instrument);
  const [prefs, setPrefs] = useState<ChartPrefs>(loadPrefs);
  const { timeframe, indicators } = prefs;
  const { candles, loading, error, retry } = useCandles(instrument, timeframe);

  const containerRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<ChartController | null>(null);
  const [legendStore] = useState(() => createStore<LegendItem[]>([]));
  const legend = useSyncExternalStore(legendStore.subscribe, legendStore.get, legendStore.get);

  useEffect(() => savePrefs(prefs), [prefs]);

  // Create the chart once; everything else is pushed in by the effects below.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const controller = new ChartController(el, legendStore);
    controllerRef.current = controller;
    return () => {
      controller.destroy();
      controllerRef.current = null;
    };
  }, [legendStore]);

  useEffect(() => {
    controllerRef.current?.setInstrument(getInstrument(instrument));
  }, [instrument]);

  useEffect(() => {
    controllerRef.current?.setCandles(candles, timeframe);
  }, [candles, timeframe]);

  useEffect(() => {
    controllerRef.current?.setIndicators(indicators);
  }, [indicators]);

  useEffect(() => {
    controllerRef.current?.setTrades(trades);
  }, [trades]);

  useEffect(() => {
    if (tick) controllerRef.current?.applyTick(tick);
  }, [tick]);

  // ---------- SL/TP for all positions of this instrument ----------
  const [bulk, setBulk] = useState<BulkEdit | null>(null);
  const [bulkFor, setBulkFor] = useState(instrument);
  const [applying, setApplying] = useState(false);
  const liveTick = tick && tick.instrument === instrument ? tick : null;
  const bulkGroup = bulk ? trades.filter((t) => sideOf(t) === bulk.side) : [];

  // Leave edit mode when the instrument changes or the group's positions are all closed.
  if (bulk && (bulkFor !== instrument || bulkGroup.length === 0)) setBulk(null);
  if (bulkFor !== instrument) setBulkFor(instrument);

  const startBulk = () => {
    const buyUnits = trades.filter((t) => t.units > 0).reduce((s, t) => s + t.units, 0);
    const sellUnits = trades.filter((t) => t.units < 0).reduce((s, t) => s - t.units, 0);
    setBulk(initialEdit(inst, trades, buyUnits >= sellUnits ? "buy" : "sell", liveTick));
  };

  useEffect(() => {
    const c = controllerRef.current;
    if (!c) return;
    if (!bulk) {
      c.setBulkLines(null);
      return;
    }
    const group = trades.filter((t) => sideOf(t) === bulk.side);
    const title = (label: string, level: number | null) =>
      level === null ? "" : `${label} ${formatUSD(groupPLAt(inst, group, level), { sign: true })}`;
    c.setBulkLines({ sl: bulk.sl, tp: bulk.tp, slTitle: title("SL", bulk.sl), tpTitle: title("TP", bulk.tp) });
  }, [bulk, trades, inst]);

  useEffect(() => {
    const c = controllerRef.current;
    if (!c) return;
    c.onBulkDrag = (kind, price) => setBulk((b) => (b ? { ...b, [kind]: price } : b));
    return () => {
      c.onBulkDrag = null;
    };
  }, []);

  const applyBulk = async () => {
    if (!bulk || !onApplySltp || applying) return;
    setApplying(true);
    try {
      if (await onApplySltp(bulkGroup, bulk.sl, bulk.tp)) setBulk(null);
    } finally {
      setApplying(false);
    }
  };

  const setTimeframe = (g: Granularity) => setPrefs((p) => ({ ...p, timeframe: g }));
  const setIndicators = (next: IndicatorConfig[]) => setPrefs((p) => ({ ...p, indicators: next }));
  const toggle = (id: string) =>
    setIndicators(indicators.map((c) => (c.id === id ? { ...c, visible: !c.visible } : c)));
  const remove = (id: string) => setIndicators(indicators.filter((c) => c.id !== id));

  const price =
    tick && tick.instrument === instrument ? tick.bid : (candles?.[candles.length - 1]?.close ?? null);

  return (
    <section className="flex h-full min-h-0 flex-col bg-bg" aria-label={`${inst.display} chart`}>
      <ChartHeader inst={inst} price={price} prevDailyClose={prevDailyClose}>
        <TimeframeControl value={timeframe} onChange={setTimeframe} />
        <IndicatorMenu indicators={indicators} onChange={setIndicators} />
        {onApplySltp && trades.length > 0 && (
          <button
            type="button"
            onClick={() => (bulk ? setBulk(null) : startBulk())}
            aria-pressed={bulk !== null}
            title={`Set one SL/TP for all open ${inst.display} positions`}
            className={`h-[34px] shrink-0 rounded-control border px-3 text-[13px] font-medium transition-colors ${
              bulk ? "border-accent/40 bg-accent/10 text-accent" : "border-transparent bg-surface-2 text-text hover:bg-border"
            }`}
          >
            SL/TP all
          </button>
        )}
        {headerActions}
      </ChartHeader>

      <div className="relative min-h-0 flex-1">
        <div ref={containerRef} className="absolute inset-0" />
        <div className="pointer-events-none absolute left-3 top-2.5 z-10 flex flex-col items-start gap-2">
          {overlay}
          <Legend items={legend} onToggle={toggle} onRemove={remove} part="main" />
        </div>
        <Legend items={legend} onToggle={toggle} onRemove={remove} part="panes" />

        {bulk && (
          <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center px-3">
            <BulkSltpBar
              inst={inst}
              trades={trades}
              tick={liveTick}
              edit={bulk}
              onChange={setBulk}
              onCancel={() => setBulk(null)}
              onApply={() => void applyBulk()}
              busy={applying}
            />
          </div>
        )}

        {loading && !error && (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center" role="status">
            <span className="rounded-control bg-surface/90 px-3 py-1.5 text-xs text-muted">
              Loading {inst.display} · {timeframe}…
            </span>
          </div>
        )}

        {error && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-bg/60" role="alert">
            <div className="flex max-w-xs flex-col items-center gap-3 rounded-panel border border-border bg-surface px-5 py-4 text-center">
              <p className="text-[13px] font-medium text-text">Couldn&apos;t load the chart</p>
              <p className="text-xs text-muted">{error}</p>
              <button
                type="button"
                onClick={retry}
                className="h-8 rounded-control bg-surface-2 px-3 text-[13px] font-medium text-text hover:bg-border"
              >
                Try again
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
