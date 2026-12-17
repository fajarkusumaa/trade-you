import type { NextRequest } from "next/server";
import type { OrderRequest, OrderResult } from "@/lib/types";
import { isInstrumentName } from "@/lib/instruments";
import { isMockMode } from "@/lib/server/credentials";
import { placeMarketOrder } from "@/lib/server/oanda";
import { mockPlaceOrder } from "@/lib/server/mock";
import { errorResponse, json, jsonError, requireCredentials } from "@/lib/server/http";

const MAX_UNITS = 100_000_000;

function parseOrder(body: unknown): OrderRequest | string {
  if (!body || typeof body !== "object") return "Invalid JSON body";
  const b = body as Record<string, unknown>;
  if (typeof b.instrument !== "string" || !isInstrumentName(b.instrument)) return "Invalid instrument";
  if (typeof b.units !== "number" || !Number.isInteger(b.units) || b.units === 0 || Math.abs(b.units) > MAX_UNITS) {
    return "units must be a non-zero integer";
  }
  const order: OrderRequest = { instrument: b.instrument, units: b.units };
  for (const key of ["stopLoss", "takeProfit"] as const) {
    const v = b[key];
    if (v == null) continue;
    if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) return `${key} must be a positive number`;
    order[key] = v;
  }
  return order;
}

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON body", 400, { ok: false });
  }
  const order = parseOrder(body);
  if (typeof order === "string") return jsonError(order, 400, { ok: false });

  if (isMockMode()) return json<OrderResult>(mockPlaceOrder(order));
  const creds = await requireCredentials();
  if (creds instanceof Response) return creds;
  try {
    return json<OrderResult>(await placeMarketOrder(creds, order));
  } catch (e) {
    return errorResponse(e, true);
  }
}
