import type { NextRequest } from "next/server";
import type { CloseResult } from "@/lib/types";
import { getBroker } from "@/lib/server/broker";
import { errorResponse, json, jsonError } from "@/lib/server/http";

export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,20}$/.test(id)) return jsonError("Invalid trade id", 400, { ok: false });

  const broker = await getBroker();
  if (broker instanceof Response) return broker;
  try {
    return json<CloseResult>(await broker.closeTrade(id));
  } catch (e) {
    return errorResponse(e, true);
  }
}
