import type { NextRequest } from "next/server";
import type { CloseResult } from "@/lib/types";
import { isMockMode } from "@/lib/server/credentials";
import { closeTrade } from "@/lib/server/oanda";
import { mockCloseTrade } from "@/lib/server/mock";
import { errorResponse, json, jsonError, requireCredentials } from "@/lib/server/http";

export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,20}$/.test(id)) return jsonError("Invalid trade id", 400, { ok: false });

  if (isMockMode()) return json<CloseResult>(mockCloseTrade(id));
  const creds = await requireCredentials();
  if (creds instanceof Response) return creds;
  try {
    return json<CloseResult>(await closeTrade(creds, id));
  } catch (e) {
    return errorResponse(e, true);
  }
}
