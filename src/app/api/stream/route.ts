import type { NextRequest } from "next/server";
import type { InstrumentName } from "@/lib/types";
import { INSTRUMENT_NAMES, isInstrumentName } from "@/lib/instruments";
import { getBroker } from "@/lib/server/broker";
import { errorResponse, jsonError } from "@/lib/server/http";
import { SSE_HEADERS } from "@/lib/server/sse";

function parseInstruments(raw: string | null): InstrumentName[] | null {
  if (!raw) return [...INSTRUMENT_NAMES];
  const list = [...new Set(raw.split(",").map((s) => s.trim()).filter(Boolean))];
  if (list.length === 0 || !list.every(isInstrumentName)) return null;
  return list as InstrumentName[];
}

export async function GET(request: NextRequest) {
  const instruments = parseInstruments(request.nextUrl.searchParams.get("instruments"));
  if (!instruments) return jsonError("Invalid instruments", 400);

  const broker = await getBroker();
  if (broker instanceof Response) return broker;
  try {
    return new Response(await broker.streamTicks(instruments, request.signal), { headers: SSE_HEADERS });
  } catch (e) {
    return errorResponse(e);
  }
}
