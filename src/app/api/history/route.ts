import { connection } from "next/server";
import { isMockMode } from "@/lib/server/credentials";
import { getClosedTrades } from "@/lib/server/oanda";
import { mockHistory } from "@/lib/server/mock";
import { errorResponse, json, requireCredentials } from "@/lib/server/http";

export async function GET() {
  await connection();
  if (isMockMode()) return json(mockHistory());
  const creds = await requireCredentials();
  if (creds instanceof Response) return creds;
  try {
    return json(await getClosedTrades(creds));
  } catch (e) {
    return errorResponse(e);
  }
}
