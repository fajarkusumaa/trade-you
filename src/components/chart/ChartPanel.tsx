"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Granularity, IndicatorConfig, InstrumentName, Tick, Trade } from "@/lib/types";
import { getInstrument } from "@/lib/instruments";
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
}

export default function ChartPanel({ instrument, tick, prevDailyClose, trades, overlay, headerActions }: ChartPanelProps) {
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
        {headerActions}
      </ChartHeader>

      <div className="relative min-h-0 flex-1">
        <div ref={containerRef} className="absolute inset-0" />
        <div className="pointer-events-none absolute left-3 top-2.5 z-10 flex flex-col items-start gap-2">
          {overlay}
          <Legend items={legend} onToggle={toggle} onRemove={remove} part="main" />
        </div>
        <Legend items={legend} onToggle={toggle} onRemove={remove} part="panes" />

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
