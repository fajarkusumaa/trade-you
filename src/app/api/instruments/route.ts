import { connection } from "next/server";
import { isMockMode } from "@/lib/server/credentials";
import { getInstrumentMeta } from "@/lib/server/oanda";
import { mockInstrumentMeta } from "@/lib/server/mock";
import { errorResponse, json, requireCredentials } from "@/lib/server/http";

export async function GET() {
  await connection();
  if (isMockMode()) return json(mockInstrumentMeta());
  const creds = await requireCredentials();
  if (creds instanceof Response) return creds;
  try {
    return json(await getInstrumentMeta(creds));
  } catch (e) {
    return errorResponse(e);
  }
}
