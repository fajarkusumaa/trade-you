import { connection } from "next/server";
import { getBroker } from "@/lib/server/broker";
import { errorResponse, json } from "@/lib/server/http";

export async function GET() {
  await connection();
  const broker = await getBroker();
  if (broker instanceof Response) return broker;
  try {
    return json(await broker.getInstrumentMeta());
  } catch (e) {
    return errorResponse(e);
  }
}
