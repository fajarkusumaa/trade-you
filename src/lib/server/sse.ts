import "server-only";
import type { Tick } from "@/lib/types";

export const SSE_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  Connection: "keep-alive",
  "X-Accel-Buffering": "no",
};

const encoder = new TextEncoder();
export const tickEvent = (t: Tick) => encoder.encode(`data: ${JSON.stringify(t)}\n\n`);
export const HEARTBEAT = encoder.encode(": hb\n\n");
