"use client";

import { useEffect, useState } from "react";
import type { CalendarResponse } from "@/lib/types";
import { ApiError, errorMessage, fetchJSON } from "./api";

const POLL_MS = 60_000;

/**
 * Economic calendar + per-instrument lean from /api/calendar, refreshed every minute.
 * `unavailable` is true when the broker has no calendar (OANDA), so the UI can hide it.
 */
export function useCalendar() {
  const [data, setData] = useState<CalendarResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const res = await fetchJSON<CalendarResponse>("/api/calendar");
        if (cancelled) return;
        setData(res);
        setError(null);
      } catch (e) {
        if (cancelled) return;
        if (e instanceof ApiError && e.status === 501) {
          setUnavailable(true);
          return; // no calendar for this broker: stop polling
        }
        setError(errorMessage(e));
      }
      if (!cancelled) timer = setTimeout(load, POLL_MS);
    };
    void load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  return { data, error, unavailable };
}
