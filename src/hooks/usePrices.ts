"use client";

import { useEffect, useState } from "react";
import type { InstrumentName, Tick } from "@/lib/types";

export type ConnectionStatus = "connecting" | "live" | "down";
export type TickMap = Partial<Record<InstrumentName, Tick>>;

/** Failed attempts in a row before the status is reported as "down". */
const DOWN_AFTER = 3;
const MAX_BACKOFF_MS = 30_000;

/**
 * One EventSource on /api/stream for all given instruments. Returns the latest
 * tick per instrument (batched per animation frame) and the connection status.
 * Reconnects with exponential backoff.
 */
export function usePrices(instruments: InstrumentName[]): { ticks: TickMap; status: ConnectionStatus } {
  const key = instruments.join(",");
  const [ticks, setTicks] = useState<TickMap>({});
  const [status, setStatus] = useState<ConnectionStatus>("connecting");

  useEffect(() => {
    if (!key) return;
    let es: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let scheduled = false;
    let frame = 0;
    let flushTimer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let disposed = false;
    let pending: TickMap = {};

    const flush = () => {
      scheduled = false;
      const batch = pending;
      pending = {};
      setTicks((prev) => ({ ...prev, ...batch }));
    };

    const connect = () => {
      es = new EventSource(`/api/stream?instruments=${encodeURIComponent(key)}`);
      es.onopen = () => {
        failures = 0;
        setStatus("live");
      };
      es.onmessage = (ev) => {
        let tick: Tick;
        try {
          tick = JSON.parse(ev.data) as Tick;
        } catch {
          return;
        }
        if (!tick || typeof tick.bid !== "number") return;
        pending[tick.instrument] = tick;
        // Hidden tabs pause rAF; fall back to a timer so state stays fresh.
        if (!scheduled) {
          scheduled = true;
          if (document.hidden) flushTimer = setTimeout(flush, 250);
          else frame = requestAnimationFrame(flush);
        }
      };
      es.onerror = () => {
        es?.close();
        es = null;
        if (disposed) return;
        failures += 1;
        setStatus(failures >= DOWN_AFTER ? "down" : "connecting");
        const delay = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** (failures - 1));
        retryTimer = setTimeout(connect, delay);
      };
    };

    connect();
    return () => {
      disposed = true;
      es?.close();
      clearTimeout(retryTimer);
      cancelAnimationFrame(frame);
      clearTimeout(flushTimer);
    };
  }, [key]);

  return { ticks, status };
}
