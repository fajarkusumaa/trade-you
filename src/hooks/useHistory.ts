"use client";

import { useCallback, useRef, useState } from "react";
import type { ClosedTrade } from "@/lib/types";
import { errorMessage, fetchJSON } from "./api";

/** Closed trades from /api/history, loaded on demand via `load()`. */
export function useHistory() {
  const [data, setData] = useState<ClosedTrade[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const id = ++seq.current;
    setLoading(true);
    try {
      const res = await fetchJSON<ClosedTrade[]>("/api/history");
      if (id !== seq.current) return;
      setData(res);
      setError(null);
    } catch (e) {
      if (id !== seq.current) return;
      setError(errorMessage(e));
    } finally {
      if (id === seq.current) setLoading(false);
    }
  }, []);

  return { data, loading, error, load };
}
