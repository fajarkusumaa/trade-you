import { connection } from "next/server";
import type { AccountResponse } from "@/lib/types";
import { getBroker } from "@/lib/server/broker";
import { errorResponse, json } from "@/lib/server/http";

export async function GET() {
  await connection();
  const broker = await getBroker();
  if (broker instanceof Response) return broker;
  try {
    return json<AccountResponse>(await broker.getAccount());
  } catch (e) {
    return errorResponse(e);
  }
}
