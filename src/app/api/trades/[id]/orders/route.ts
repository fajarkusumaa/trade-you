import type { NextRequest } from "next/server";
import type { ModifyResult, ModifyTradeRequest } from "@/lib/types";
import { getBroker } from "@/lib/server/broker";
import { errorResponse, json, jsonError } from "@/lib/server/http";

function parseModify(body: unknown): ModifyTradeRequest | string {
  if (!body || typeof body !== "object") return "Invalid JSON body";
  const b = body as Record<string, unknown>;
  const out: ModifyTradeRequest = {};
  for (const key of ["stopLoss", "takeProfit"] as const) {
    if (!(key in b)) continue;
    const v = b[key];
    if (v === null) out[key] = null;
    else if (typeof v === "number" && Number.isFinite(v) && v > 0) out[key] = v;
    else return `${key} must be a positive number or null`;
  }
  if (!("stopLoss" in out) && !("takeProfit" in out)) return "Nothing to change";
  return out;
}

/** Change (number), remove (null) or keep (omitted) a trade's stop loss and take profit. */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,20}$/.test(id)) return jsonError("Invalid trade id", 400, { ok: false });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON body", 400, { ok: false });
  }
  const req = parseModify(body);
  if (typeof req === "string") return jsonError(req, 400, { ok: false });

  const broker = await getBroker();
  if (broker instanceof Response) return broker;
  try {
    return json<ModifyResult>(await broker.modifyTrade(id, req));
  } catch (e) {
    return errorResponse(e, true);
  }
}
