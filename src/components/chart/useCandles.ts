"use client";

import { useCallback, useEffect, useState } from "react";
import type { Candle, Granularity, InstrumentName } from "@/lib/types";

interface Result {
  key: string;
  candles: Candle[] | null;
  error: string | null;
}

export interface CandlesState {
  candles: Candle[] | null;
  loading: boolean;
  error: string | null;
  retry: () => void;
}

/** Loads the last 500 candles; stale requests are aborted on change. */
export function useCandles(instrument: InstrumentName, granularity: Granularity): CandlesState {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const key = `${instrument}:${granularity}:${attempt}`;

  useEffect(() => {
    const ac = new AbortController();
    const url = `/api/candles?instrument=${instrument}&granularity=${granularity}&count=500`;
    fetch(url, { signal: ac.signal, cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error || `Couldn't load candles (${res.status})`);
        }
        return (await res.json()) as Candle[];
      })
      .then((candles) => {
        if (!ac.signal.aborted) setResult({ key, candles, error: null });
      })
      .catch((err: unknown) => {
        if (ac.signal.aborted) return;
        const message = err instanceof Error ? err.message : "Couldn't load candles";
        setResult({ key, candles: null, error: message });
      });
    return () => ac.abort();
  }, [instrument, granularity, key]);

  const retry = useCallback(() => setAttempt((a) => a + 1), []);
  const current = result?.key === key ? result : null;
  return {
    candles: current?.candles ?? null,
    loading: current === null,
    error: current?.error ?? null,
    retry,
  };
}
