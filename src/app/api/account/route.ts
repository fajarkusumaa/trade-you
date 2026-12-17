import { connection } from "next/server";
import type { AccountResponse } from "@/lib/types";
import { isMockMode } from "@/lib/server/credentials";
import { getAccountSummary, getOpenTrades } from "@/lib/server/oanda";
import { mockAccount } from "@/lib/server/mock";
import { errorResponse, json, requireCredentials } from "@/lib/server/http";

export async function GET() {
  await connection();
  if (isMockMode()) return json<AccountResponse>(mockAccount());
  const creds = await requireCredentials();
  if (creds instanceof Response) return creds;
  try {
    const [account, trades] = await Promise.all([getAccountSummary(creds), getOpenTrades(creds)]);
    return json<AccountResponse>({ account, trades });
  } catch (e) {
    return errorResponse(e);
  }
}
