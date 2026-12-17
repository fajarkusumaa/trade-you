"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AccountResponse } from "@/lib/types";
import { errorMessage, fetchJSON } from "./api";

const POLL_MS = 2000;

/** Polls /api/account every 2s while the tab is visible. */
export function useAccount() {
  const [data, setData] = useState<AccountResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const refresh = useCallback(async () => {
    const id = ++seq.current;
    try {
      const res = await fetchJSON<AccountResponse>("/api/account");
      if (id !== seq.current) return; // a newer request superseded this one
      setData(res);
      setError(null);
    } catch (e) {
      if (id !== seq.current) return;
      setError(errorMessage(e));
    }
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    const loop = async () => {
      if (!document.hidden) await refresh();
      if (!stopped) timer = setTimeout(loop, POLL_MS);
    };
    const onVisibility = () => {
      if (!document.hidden) {
        clearTimeout(timer);
        void loop();
      }
    };

    void loop();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [refresh]);

  return { data, error, refresh };
}
