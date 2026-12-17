import type { NextRequest } from "next/server";
import type { InstrumentName, Tick } from "@/lib/types";
import { INSTRUMENT_NAMES, isInstrumentName } from "@/lib/instruments";
import { isMockMode } from "@/lib/server/credentials";
import { openPriceStream, parseStreamLine } from "@/lib/server/oanda";
import { mockQuotes, mockSubscribe } from "@/lib/server/mock";
import { errorResponse, jsonError, requireCredentials } from "@/lib/server/http";

const SSE_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  Connection: "keep-alive",
  "X-Accel-Buffering": "no",
};

const encoder = new TextEncoder();
const tickEvent = (t: Tick) => encoder.encode(`data: ${JSON.stringify(t)}\n\n`);
const HEARTBEAT = encoder.encode(": hb\n\n");

function parseInstruments(raw: string | null): InstrumentName[] | null {
  if (!raw) return [...INSTRUMENT_NAMES];
  const list = [...new Set(raw.split(",").map((s) => s.trim()).filter(Boolean))];
  if (list.length === 0 || !list.every(isInstrumentName)) return null;
  return list as InstrumentName[];
}

export async function GET(request: NextRequest) {
  const instruments = parseInstruments(request.nextUrl.searchParams.get("instruments"));
  if (!instruments) return jsonError("Invalid instruments", 400);
  const signal = request.signal;

  if (isMockMode()) return new Response(mockStream(instruments, signal), { headers: SSE_HEADERS });

  const creds = await requireCredentials();
  if (creds instanceof Response) return creds;

  const upstreamAbort = new AbortController();
  const onClientAbort = () => upstreamAbort.abort();
  signal.addEventListener("abort", onClientAbort, { once: true });

  let upstream: ReadableStream<Uint8Array>;
  try {
    upstream = await openPriceStream(creds, instruments, upstreamAbort.signal);
  } catch (e) {
    signal.removeEventListener("abort", onClientAbort);
    return errorResponse(e);
  }

  const reader = upstream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(HEARTBEAT);
    },
    async pull(controller) {
      try {
        // Read until at least one event is produced so pull() resolves with data.
        for (;;) {
          const { done, value } = await reader.read();
          if (done) {
            controller.close();
            return;
          }
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          let emitted = false;
          for (const line of lines) {
            const parsed = parseStreamLine(line);
            if (parsed === "heartbeat") controller.enqueue(HEARTBEAT);
            else if (parsed) controller.enqueue(tickEvent(parsed));
            else continue;
            emitted = true;
          }
          if (emitted) return;
        }
      } catch {
        // Upstream aborted or failed; ending the stream lets EventSource reconnect.
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
    cancel() {
      upstreamAbort.abort();
      signal.removeEventListener("abort", onClientAbort);
    },
  });

  return new Response(body, { headers: SSE_HEADERS });
}

function mockStream(instruments: InstrumentName[], signal: AbortSignal): ReadableStream<Uint8Array> {
  const wanted = new Set(instruments);
  let cleanup = () => {};
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const safeEnqueue = (chunk: Uint8Array) => {
        try {
          controller.enqueue(chunk);
        } catch {
          cleanup();
        }
      };
      for (const t of mockQuotes(instruments)) safeEnqueue(tickEvent({ ...t, time: Date.now() / 1000 }));
      const unsubscribe = mockSubscribe((tick) => {
        if (wanted.has(tick.instrument)) safeEnqueue(tickEvent(tick));
      });
      const hb = setInterval(() => safeEnqueue(HEARTBEAT), 5000);
      let done = false;
      cleanup = () => {
        if (done) return;
        done = true;
        unsubscribe();
        clearInterval(hb);
        signal.removeEventListener("abort", onAbort);
      };
      const onAbort = () => {
        cleanup();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };
      signal.addEventListener("abort", onAbort, { once: true });
    },
    cancel() {
      cleanup();
    },
  });
}
