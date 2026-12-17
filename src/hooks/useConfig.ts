"use client";

import { useCallback, useEffect, useState } from "react";
import type { ConfigStatus } from "@/lib/types";
import { errorMessage, fetchJSON } from "./api";

/** Connection config from /api/config. */
export function useConfig() {
  const [config, setConfig] = useState<ConfigStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fetchConfig = useCallback(async () => {
    try {
      const res = await fetchJSON<ConfigStatus>("/api/config");
      setConfig(res);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchJSON<ConfigStatus>("/api/config")
      .then((res) => !cancelled && setConfig(res))
      .catch((e) => !cancelled && setError(errorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, []);

  return { config, error, reload: fetchConfig };
}
