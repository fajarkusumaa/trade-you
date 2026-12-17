"use client";

import { useEffect, useState } from "react";
import type { InstrumentMetaResponse } from "@/lib/types";
import { fetchJSON } from "./api";

/** Loads /api/instruments once (retries every 5s until it succeeds). */
export function useInstrumentMeta(): InstrumentMetaResponse | null {
  const [meta, setMeta] = useState<InstrumentMetaResponse | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const res = await fetchJSON<InstrumentMetaResponse>("/api/instruments");
        if (!cancelled) setMeta(res);
      } catch {
        if (!cancelled) timer = setTimeout(load, 5000);
      }
    };
    void load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  return meta;
}
