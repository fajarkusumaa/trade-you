import type { NextRequest } from "next/server";
import type { Granularity } from "@/lib/types";
import { isInstrumentName } from "@/lib/instruments";
import { isMockMode } from "@/lib/server/credentials";
import { getCandles } from "@/lib/server/oanda";
import { mockCandles, GRANULARITY_SECONDS } from "@/lib/server/mock";
import { errorResponse, json, jsonError, requireCredentials } from "@/lib/server/http";

const isGranularity = (v: string): v is Granularity => Object.hasOwn(GRANULARITY_SECONDS, v);

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const instrument = sp.get("instrument") ?? "";
  const granularity = sp.get("granularity") ?? "H1";
  const countRaw = sp.get("count") ?? "500";
  if (!isInstrumentName(instrument)) return jsonError("Invalid instrument", 400);
  if (!isGranularity(granularity)) return jsonError("Invalid granularity", 400);
  if (!/^\d+$/.test(countRaw)) return jsonError("count must be an integer between 1 and 5000", 400);
  const count = Number(countRaw);
  if (count < 1 || count > 5000) return jsonError("count must be an integer between 1 and 5000", 400);

  if (isMockMode()) return json(mockCandles(instrument, granularity, count));
  const creds = await requireCredentials();
  if (creds instanceof Response) return creds;
  try {
    return json(await getCandles(creds, instrument, granularity, count));
  } catch (e) {
    return errorResponse(e);
  }
}
