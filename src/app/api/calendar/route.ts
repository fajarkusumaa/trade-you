import { connection } from "next/server";
import type { CalendarResponse } from "@/lib/types";
import { computeBias } from "@/lib/calendar";
import { getBroker } from "@/lib/server/broker";
import { errorResponse, json, jsonError } from "@/lib/server/http";

/** Economic calendar plus a per-instrument lean derived from recent releases. */
export async function GET() {
  await connection();
  const broker = await getBroker();
  if (broker instanceof Response) return broker;
  if (!broker.getCalendar) return jsonError("The economic calendar is only available with MT5", 501);
  try {
    const events = await broker.getCalendar();
    const now = Date.now() / 1000;
    return json<CalendarResponse>({ events, bias: computeBias(events, now), generatedAt: Math.floor(now) });
  } catch (e) {
    return errorResponse(e);
  }
}
