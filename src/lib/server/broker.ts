import "server-only";
import type {
  AccountResponse,
  CalendarEvent,
  Candle,
  ClosedTrade,
  CloseResult,
  Granularity,
  InstrumentMetaResponse,
  InstrumentName,
  ModifyResult,
  ModifyTradeRequest,
  OrderRequest,
  OrderResult,
} from "@/lib/types";
import { isMockMode } from "./credentials";
import { requireCredentials } from "./http";
import { mockBroker } from "./mock";
import { mt5Broker } from "./mt5";
import { oandaBroker } from "./oanda";

/** What every API route needs from a broker. Routes never talk to OANDA / MT5 directly. */
export interface Broker {
  getAccount(): Promise<AccountResponse>;
  getCandles(instrument: InstrumentName, granularity: Granularity, count: number): Promise<Candle[]>;
  getClosedTrades(): Promise<ClosedTrade[]>;
  getInstrumentMeta(): Promise<InstrumentMetaResponse>;
  placeMarketOrder(req: OrderRequest): Promise<OrderResult>;
  closeTrade(id: string): Promise<CloseResult>;
  modifyTrade(id: string, req: ModifyTradeRequest): Promise<ModifyResult>;
  /** Economic calendar (released and upcoming). Not every broker has one. */
  getCalendar?(): Promise<CalendarEvent[]>;
  /** Server-sent-events body (`data: <Tick>` events and `: hb` heartbeats). Ends when `signal` aborts. */
  streamTicks(instruments: InstrumentName[], signal: AbortSignal): Promise<ReadableStream<Uint8Array>>;
}

export type BrokerKind = "mock" | "oanda" | "mt5";

/** TRADEYOU_MOCK=1 wins; otherwise TRADEYOU_BROKER=mt5|oanda (default oanda). */
export function brokerKind(): BrokerKind {
  if (isMockMode()) return "mock";
  return process.env.TRADEYOU_BROKER?.trim().toLowerCase() === "mt5" ? "mt5" : "oanda";
}

/** The configured broker, or a 400 "Not configured" response when OANDA has no credentials yet. */
export async function getBroker(): Promise<Broker | Response> {
  switch (brokerKind()) {
    case "mock":
      return mockBroker;
    case "mt5":
      return mt5Broker;
    case "oanda": {
      const creds = await requireCredentials();
      return creds instanceof Response ? creds : oandaBroker(creds);
    }
  }
}
