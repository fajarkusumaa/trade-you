import "server-only";
import type {
  AccountResponse,
  CalendarEvent,
  Candle,
  ClosedTrade,
  CloseResult,
  InstrumentMetaResponse,
  InstrumentName,
  ModifyResult,
  OrderResult,
  Tick,
} from "@/lib/types";
import type { Broker } from "./broker";
import { BrokerError } from "./errors";
import { HEARTBEAT, tickEvent } from "./sse";

// Talks to bridge/mt5_bridge.py, which runs next to the MT5 terminal and already answers in the
// app's own JSON shapes (src/lib/types.ts). Only the Next.js server calls it, never the browser.

const TIMEOUT_MS = 15_000;
const TICK_POLL_MS = 250;
const HEARTBEAT_MS = 5_000;
/** Consecutive failed polls (about 2.5 s) before the stream ends so EventSource reconnects. */
const MAX_POLL_FAILURES = 10;

export const BRIDGE_NOT_RUNNING = "The MT5 bridge is not running. Start it with: npm run bridge";

function bridgeBase(): string {
  const port = process.env.MT5_BRIDGE_PORT?.trim() || "8765";
  return `http://127.0.0.1:${port}`;
}

/** Calls the bridge; throws BrokerError for non-2xx and when the bridge is unreachable. */
async function bridge<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${bridgeBase()}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", "X-Trade-You": "1", ...(init.headers ?? {}) },
      cache: "no-store",
      signal: init.signal ?? AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    if (e instanceof Error && e.name === "TimeoutError") throw new BrokerError("The MT5 bridge timed out", 502);
    if (init.signal?.aborted) throw e;
    throw new BrokerError(BRIDGE_NOT_RUNNING, 503);
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    // non-JSON body
  }
  if (!res.ok) {
    const msg =
      body && typeof body === "object" && "error" in body && typeof body.error === "string"
        ? body.error
        : `MT5 bridge request failed (${res.status})`;
    throw new BrokerError(msg, res.status);
  }
  return body as T;
}

export interface Mt5Health {
  ok: boolean;
  error?: string;
  warning?: string;
  login?: string;
  server?: string;
  company?: string;
  currency?: string;
  demo?: boolean;
  connected?: boolean;
  tradeAllowed?: boolean;
}

/** Bridge + terminal status for /api/config. Never throws. */
export async function mt5Health(): Promise<Mt5Health> {
  try {
    return await bridge<Mt5Health>("/health", { signal: AbortSignal.timeout(5_000) });
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : BRIDGE_NOT_RUNNING };
  }
}

/** Order/close failures that the bridge reports as HTTP errors become `{ ok: false }` results. */
async function asResult<T extends { ok: boolean }>(call: Promise<T>): Promise<T | { ok: false; error: string }> {
  try {
    return await call;
  } catch (e) {
    if (e instanceof BrokerError && e.status >= 400 && e.status < 500) return { ok: false, error: e.message };
    throw e;
  }
}

/** Polls the bridge for quotes and emits SSE events for the ones that changed. */
function tickStream(instruments: InstrumentName[], signal: AbortSignal): ReadableStream<Uint8Array> {
  const path = `/ticks?instruments=${instruments.join(",")}`;
  const last = new Map<InstrumentName, string>();
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  return new ReadableStream<Uint8Array>({
    start(controller) {
      let failures = 0;
      let lastSent = Date.now();
      const stop = () => {
        if (stopped) return;
        stopped = true;
        clearTimeout(timer);
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };
      signal.addEventListener("abort", stop, { once: true });
      controller.enqueue(HEARTBEAT);

      const poll = async () => {
        if (stopped) return;
        try {
          const ticks = await bridge<Tick[]>(path, { signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]) });
          failures = 0;
          for (const t of ticks) {
            const key = `${t.bid}|${t.ask}|${t.tradeable}`;
            if (last.get(t.instrument) === key) continue;
            last.set(t.instrument, key);
            controller.enqueue(tickEvent(t));
            lastSent = Date.now();
          }
          if (Date.now() - lastSent >= HEARTBEAT_MS) {
            controller.enqueue(HEARTBEAT);
            lastSent = Date.now();
          }
        } catch {
          if (stopped) return;
          // Ending the stream makes the browser's EventSource show "reconnecting" and retry.
          if (++failures >= MAX_POLL_FAILURES) return stop();
        }
        if (!stopped) timer = setTimeout(poll, TICK_POLL_MS);
      };
      void poll();
    },
    cancel() {
      stopped = true;
      clearTimeout(timer);
    },
  });
}

export const mt5Broker: Broker = {
  getAccount: () => bridge<AccountResponse>("/account"),
  getCandles: (instrument, granularity, count) =>
    bridge<Candle[]>(`/candles?${new URLSearchParams({ instrument, granularity, count: String(count) })}`),
  getClosedTrades: () => bridge<ClosedTrade[]>("/history"),
  getCalendar: () => bridge<CalendarEvent[]>("/calendar"),
  getInstrumentMeta: () => bridge<InstrumentMetaResponse>("/instruments"),
  placeMarketOrder: (req) => asResult(bridge<OrderResult>("/orders", { method: "POST", body: JSON.stringify(req) })),
  closeTrade: (id) =>
    asResult(bridge<CloseResult>(`/trades/${encodeURIComponent(id)}/close`, { method: "POST" })),
  modifyTrade: (id, req) =>
    asResult(
      bridge<ModifyResult>(`/trades/${encodeURIComponent(id)}/sltp`, { method: "POST", body: JSON.stringify(req) }),
    ),
  streamTicks: async (instruments, signal) => {
    // Fail fast with a readable error if the bridge is down, instead of an empty stream.
    await bridge<Tick[]>(`/ticks?instruments=${instruments.join(",")}`, { signal: AbortSignal.timeout(5_000) });
    return tickStream(instruments, signal);
  },
};
