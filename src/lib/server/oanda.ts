import "server-only";
import type {
  AccountSummary,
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
  Tick,
  Trade,
} from "@/lib/types";
import { getInstrument, INSTRUMENT_NAMES, isInstrumentName } from "@/lib/instruments";
import type { Broker } from "./broker";
import type { OandaCredentials } from "./credentials";
import { BrokerError } from "./errors";
import { HEARTBEAT, tickEvent } from "./sse";

export const OANDA_REST_BASE = "https://api-fxpractice.oanda.com";
export const OANDA_STREAM_BASE = "https://stream-fxpractice.oanda.com";

const REST_TIMEOUT_MS = 15_000;

export class OandaError extends BrokerError {
  constructor(message: string, status: number) {
    super(message, status);
    this.name = "OandaError";
  }
}

// ---------- raw OANDA shapes (only the fields we use) ----------

interface RawCandle {
  time: string;
  complete: boolean;
  mid?: { o: string; h: string; l: string; c: string };
}

interface RawPriceBucket {
  price: string;
}

interface RawPrice {
  type: "PRICE";
  instrument: string;
  time: string;
  tradeable?: boolean;
  bids?: RawPriceBucket[];
  asks?: RawPriceBucket[];
  closeoutBid?: string;
  closeoutAsk?: string;
}

interface RawTrade {
  id: string;
  instrument: string;
  price: string;
  openTime: string;
  state: string;
  initialUnits: string;
  currentUnits: string;
  realizedPL?: string;
  unrealizedPL?: string;
  averageClosePrice?: string;
  closeTime?: string;
  stopLossOrder?: { price?: string };
  takeProfitOrder?: { price?: string };
}

interface RawTradeReduce {
  tradeID: string;
  units: string;
  price?: string;
  realizedPL?: string;
}

interface RawOrderFill {
  price?: string;
  fullVWAP?: string;
  tradeOpened?: { tradeID: string; price?: string; units: string };
  tradesClosed?: RawTradeReduce[];
  tradeReduced?: RawTradeReduce;
}

interface RawOrderResponse {
  orderFillTransaction?: RawOrderFill;
  orderCancelTransaction?: { reason?: string };
  orderRejectTransaction?: { rejectReason?: string; reason?: string };
  errorMessage?: string;
  errorCode?: string;
}

// ---------- helpers ----------

const num = (v: string | undefined | null): number => (v == null ? NaN : parseFloat(v));
/** With `Accept-Datetime-Format: UNIX`, OANDA returns "1700000000.123456789". */
const unixSeconds = (v: string): number => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : Date.parse(v) / 1000;
};

export function formatOandaPrice(instrument: InstrumentName, price: number): string {
  return price.toFixed(getInstrument(instrument).precision);
}

const REASON_TEXT: Record<string, string> = {
  INSUFFICIENT_MARGIN: "Insufficient margin for this order",
  INSUFFICIENT_LIQUIDITY: "Not enough liquidity to fill this order",
  MARKET_HALTED: "The market is closed or halted",
  ACCOUNT_LOCKED: "The account is locked",
  ACCOUNT_NEW_POSITIONS_LOCKED: "The account cannot open new positions",
  ACCOUNT_ORDER_CREATION_LOCKED: "The account cannot create orders",
  ACCOUNT_ORDER_FILL_LOCKED: "The account cannot fill orders",
  ACCOUNT_NOT_ACTIVE: "The account is not active",
  INSTRUMENT_NOT_TRADEABLE: "This instrument is not tradeable right now",
  UNITS_INVALID: "Invalid order size",
  UNITS_PRECISION_EXCEEDED: "Order size has too many decimals",
  UNITS_LIMIT_EXCEEDED: "Order size exceeds the maximum allowed",
  UNITS_MINIMUM_NOT_MET: "Order size is below the minimum",
  POSITION_SIZE_EXCEEDED: "Position size would exceed the maximum allowed",
  OPEN_TRADES_ALLOWED_EXCEEDED: "Too many open trades",
  PENDING_ORDERS_ALLOWED_EXCEEDED: "Too many pending orders",
  TAKE_PROFIT_ON_FILL_LOSS: "Take profit would close at a loss",
  STOP_LOSS_ON_FILL_LOSS: "Stop loss is on the wrong side of the entry price",
  STOP_LOSS_ON_FILL_PRICE_INVALID: "Invalid stop loss price",
  TAKE_PROFIT_ON_FILL_PRICE_INVALID: "Invalid take profit price",
  STOP_LOSS_ON_FILL_PRICE_PRECISION_EXCEEDED: "Stop loss price has too many decimals",
  TAKE_PROFIT_ON_FILL_PRICE_PRECISION_EXCEEDED: "Take profit price has too many decimals",
  STOP_LOSS_ON_FILL_REQUIRED_FOR_PENDING_ORDER: "A stop loss is required",
  LOSING_TAKE_PROFIT: "Take profit would close at a loss",
  FIFO_VIOLATION_SAFEGUARD_VIOLATION: "Order would violate FIFO rules",
  CLIENT_TRADE_ID_ALREADY_EXISTS: "Duplicate trade ID",
  TRADE_DOESNT_EXIST: "Trade not found",
  CLOSEOUT_POSITION_DOESNT_EXIST: "Position not found",
  MARKET_ORDER_POSITION_CLOSEOUT_FAILED: "Could not close the position",
  INTERNAL_SERVER_ERROR: "OANDA internal error",
  ACCOUNT_NOT_TRADEABLE: "The account is not tradeable",
  TIME_IN_FORCE_INVALID: "Invalid time in force",
};

export function reasonText(code: string | undefined): string {
  if (!code) return "Order was rejected";
  if (REASON_TEXT[code]) return REASON_TEXT[code];
  const words = code.toLowerCase().replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function authHeaders(creds: OandaCredentials): HeadersInit {
  return {
    Authorization: `Bearer ${creds.token}`,
    "Content-Type": "application/json",
    "Accept-Datetime-Format": "UNIX",
  };
}

async function readJson(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { errorMessage: text.slice(0, 200) };
  }
}

function errorFor(status: number, body: unknown): OandaError {
  if (status === 401) return new OandaError("Invalid or expired token (401)", 401);
  const msg =
    body && typeof body === "object" && "errorMessage" in body && typeof body.errorMessage === "string"
      ? body.errorMessage
      : `OANDA request failed (${status})`;
  return new OandaError(`${msg} (${status})`, status);
}

/** REST call; throws OandaError for non-2xx and network failures. */
async function rest<T>(creds: OandaCredentials, path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${OANDA_REST_BASE}${path}`, {
      ...init,
      headers: { ...authHeaders(creds), ...(init.headers ?? {}) },
      cache: "no-store",
      signal: init.signal ?? AbortSignal.timeout(REST_TIMEOUT_MS),
    });
  } catch (e) {
    const reason = e instanceof Error && e.name === "TimeoutError" ? "timed out" : "unreachable";
    throw new OandaError(`OANDA is ${reason}`, 502);
  }
  const body = await readJson(res);
  if (!res.ok) throw errorFor(res.status, body);
  return body as T;
}

const acct = (creds: OandaCredentials) => `/v3/accounts/${encodeURIComponent(creds.accountId)}`;

// ---------- parsers ----------

function parseCandle(c: RawCandle): Candle | null {
  if (!c.mid) return null;
  return {
    time: Math.floor(unixSeconds(c.time)),
    open: num(c.mid.o),
    high: num(c.mid.h),
    low: num(c.mid.l),
    close: num(c.mid.c),
    complete: c.complete,
  };
}

function parseOpenTrade(t: RawTrade): Trade | null {
  if (!isInstrumentName(t.instrument)) return null;
  const sl = num(t.stopLossOrder?.price);
  const tp = num(t.takeProfitOrder?.price);
  return {
    id: t.id,
    instrument: t.instrument,
    units: num(t.currentUnits),
    price: num(t.price),
    openTime: unixSeconds(t.openTime),
    unrealizedPL: num(t.unrealizedPL ?? "0"),
    ...(Number.isFinite(sl) ? { stopLoss: sl } : {}),
    ...(Number.isFinite(tp) ? { takeProfit: tp } : {}),
  };
}

function parseClosedTrade(t: RawTrade): ClosedTrade | null {
  if (!isInstrumentName(t.instrument)) return null;
  return {
    id: t.id,
    instrument: t.instrument,
    units: num(t.initialUnits),
    price: num(t.price),
    closePrice: num(t.averageClosePrice),
    openTime: unixSeconds(t.openTime),
    closeTime: t.closeTime ? unixSeconds(t.closeTime) : 0,
    realizedPL: num(t.realizedPL ?? "0"),
  };
}

/** Converts one line of the OANDA pricing stream into a Tick (null for heartbeats / unknown). */
export function parseStreamLine(line: string): Tick | "heartbeat" | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  let obj: Omit<Partial<RawPrice>, "type"> & { type?: string };
  try {
    obj = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (obj.type === "HEARTBEAT") return "heartbeat";
  if (obj.type !== "PRICE" || !obj.instrument || !isInstrumentName(obj.instrument)) return null;
  const bid = num(obj.bids?.[0]?.price ?? obj.closeoutBid);
  const ask = num(obj.asks?.[0]?.price ?? obj.closeoutAsk);
  if (!Number.isFinite(bid) || !Number.isFinite(ask)) return null;
  return {
    instrument: obj.instrument,
    time: obj.time ? unixSeconds(obj.time) : Date.now() / 1000,
    bid,
    ask,
    tradeable: obj.tradeable ?? true,
  };
}

// ---------- endpoints ----------

export async function getAccountSummary(creds: OandaCredentials): Promise<AccountSummary> {
  const body = await rest<{
    account: {
      id: string;
      currency: string;
      balance: string;
      NAV: string;
      unrealizedPL: string;
      marginUsed: string;
      marginAvailable: string;
      openTradeCount: number;
    };
  }>(creds, `${acct(creds)}/summary`);
  const a = body.account;
  return {
    id: a.id,
    currency: a.currency,
    balance: num(a.balance),
    nav: num(a.NAV),
    unrealizedPL: num(a.unrealizedPL),
    marginUsed: num(a.marginUsed),
    marginAvailable: num(a.marginAvailable),
    openTradeCount: a.openTradeCount,
  };
}

export async function getCandles(
  creds: OandaCredentials,
  instrument: InstrumentName,
  granularity: Granularity,
  count: number,
): Promise<Candle[]> {
  const qs = new URLSearchParams({
    price: "M",
    granularity,
    count: String(count),
    dailyAlignment: "0",
    alignmentTimezone: "UTC",
  });
  const body = await rest<{ candles: RawCandle[] }>(creds, `${acct(creds)}/candles/${instrument}?${qs}`);
  return (body.candles ?? [])
    .map(parseCandle)
    .filter((c): c is Candle => c !== null)
    .sort((a, b) => a.time - b.time);
}

export async function getOpenTrades(creds: OandaCredentials): Promise<Trade[]> {
  const body = await rest<{ trades: RawTrade[] }>(creds, `${acct(creds)}/openTrades`);
  return (body.trades ?? []).map(parseOpenTrade).filter((t): t is Trade => t !== null);
}

export async function getClosedTrades(creds: OandaCredentials): Promise<ClosedTrade[]> {
  const body = await rest<{ trades: RawTrade[] }>(creds, `${acct(creds)}/trades?state=CLOSED&count=50`);
  return (body.trades ?? [])
    .map(parseClosedTrade)
    .filter((t): t is ClosedTrade => t !== null)
    .sort((a, b) => b.closeTime - a.closeTime);
}

export async function getInstrumentMeta(creds: OandaCredentials): Promise<InstrumentMetaResponse> {
  const [instBody, ...dailies] = await Promise.all([
    rest<{ instruments: { name: string; marginRate: string }[] }>(
      creds,
      `${acct(creds)}/instruments?instruments=${INSTRUMENT_NAMES.join(",")}`,
    ),
    ...INSTRUMENT_NAMES.map((name) => getCandles(creds, name, "D", 2).catch(() => [] as Candle[])),
  ]);
  const rates = new Map(instBody.instruments.map((i) => [i.name, num(i.marginRate)]));
  const out = {} as InstrumentMetaResponse;
  INSTRUMENT_NAMES.forEach((name, idx) => {
    const lastComplete = [...dailies[idx]].reverse().find((c) => c.complete);
    out[name] = {
      marginRate: rates.get(name) ?? (name === "XAU_USD" ? 0.05 : 0.0333),
      prevDailyClose: lastComplete ? lastComplete.close : null,
    };
  });
  return out;
}

export async function placeMarketOrder(creds: OandaCredentials, req: OrderRequest): Promise<OrderResult> {
  const order: Record<string, unknown> = {
    type: "MARKET",
    instrument: req.instrument,
    units: String(Math.trunc(req.units)),
    timeInForce: "FOK",
    positionFill: "DEFAULT",
  };
  if (req.stopLoss != null) {
    order.stopLossOnFill = { price: formatOandaPrice(req.instrument, req.stopLoss), timeInForce: "GTC" };
  }
  if (req.takeProfit != null) {
    order.takeProfitOnFill = { price: formatOandaPrice(req.instrument, req.takeProfit) };
  }

  let res: Response;
  try {
    res = await fetch(`${OANDA_REST_BASE}${acct(creds)}/orders`, {
      method: "POST",
      headers: authHeaders(creds),
      body: JSON.stringify({ order }),
      cache: "no-store",
      signal: AbortSignal.timeout(REST_TIMEOUT_MS),
    });
  } catch {
    throw new OandaError("OANDA is unreachable", 502);
  }
  const body = (await readJson(res)) as RawOrderResponse;
  if (res.status === 401) throw new OandaError("Invalid or expired token (401)", 401);

  const fill = body.orderFillTransaction;
  if (res.ok && fill) {
    if (fill.tradeOpened) {
      return {
        ok: true,
        tradeId: fill.tradeOpened.tradeID,
        price: num(fill.tradeOpened.price ?? fill.fullVWAP ?? fill.price),
      };
    }
    // Non-hedging accounts may reduce/close an opposite trade instead of opening one.
    const reduced = fill.tradeReduced ?? fill.tradesClosed?.[0];
    if (reduced) {
      return { ok: true, tradeId: reduced.tradeID, price: num(reduced.price ?? fill.fullVWAP ?? fill.price) };
    }
  }
  if (body.orderCancelTransaction) return { ok: false, error: reasonText(body.orderCancelTransaction.reason) };
  if (body.orderRejectTransaction) {
    return { ok: false, error: reasonText(body.orderRejectTransaction.rejectReason ?? body.orderRejectTransaction.reason) };
  }
  if (!res.ok) {
    return { ok: false, error: body.errorMessage ?? reasonText(body.errorCode) };
  }
  return { ok: false, error: "Order was not filled" };
}

export async function closeTrade(creds: OandaCredentials, tradeId: string): Promise<CloseResult> {
  let res: Response;
  try {
    res = await fetch(`${OANDA_REST_BASE}${acct(creds)}/trades/${encodeURIComponent(tradeId)}/close`, {
      method: "PUT",
      headers: authHeaders(creds),
      body: JSON.stringify({ units: "ALL" }),
      cache: "no-store",
      signal: AbortSignal.timeout(REST_TIMEOUT_MS),
    });
  } catch {
    throw new OandaError("OANDA is unreachable", 502);
  }
  const body = (await readJson(res)) as RawOrderResponse;
  if (res.status === 401) throw new OandaError("Invalid or expired token (401)", 401);

  const fill = body.orderFillTransaction;
  if (res.ok && fill) {
    const closed = fill.tradesClosed?.find((t) => t.tradeID === tradeId) ?? fill.tradesClosed?.[0] ?? fill.tradeReduced;
    return {
      ok: true,
      price: num(closed?.price ?? fill.fullVWAP ?? fill.price),
      realizedPL: num(closed?.realizedPL ?? "0"),
    };
  }
  if (body.orderCancelTransaction) return { ok: false, error: reasonText(body.orderCancelTransaction.reason) };
  if (body.orderRejectTransaction) {
    return { ok: false, error: reasonText(body.orderRejectTransaction.rejectReason ?? body.orderRejectTransaction.reason) };
  }
  if (res.status === 404) return { ok: false, error: "Trade not found" };
  return { ok: false, error: body.errorMessage ?? "Could not close the trade" };
}

interface RawModifyResponse {
  stopLossOrderRejectTransaction?: { rejectReason?: string };
  takeProfitOrderRejectTransaction?: { rejectReason?: string };
  stopLossOrderCancelRejectTransaction?: { rejectReason?: string };
  takeProfitOrderCancelRejectTransaction?: { rejectReason?: string };
  errorMessage?: string;
  errorCode?: string;
}

/** PUT .../trades/{id}/orders: omitted fields stay, null cancels the existing order. */
export async function modifyTrade(
  creds: OandaCredentials,
  instrument: InstrumentName | null,
  tradeId: string,
  req: ModifyTradeRequest,
): Promise<ModifyResult> {
  const price = (p: number) => (instrument ? formatOandaPrice(instrument, p) : String(p));
  const body: Record<string, unknown> = {};
  if (req.stopLoss !== undefined) {
    body.stopLoss = req.stopLoss === null ? null : { price: price(req.stopLoss), timeInForce: "GTC" };
  }
  if (req.takeProfit !== undefined) {
    body.takeProfit = req.takeProfit === null ? null : { price: price(req.takeProfit), timeInForce: "GTC" };
  }
  let res: Response;
  try {
    res = await fetch(`${OANDA_REST_BASE}${acct(creds)}/trades/${encodeURIComponent(tradeId)}/orders`, {
      method: "PUT",
      headers: authHeaders(creds),
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(REST_TIMEOUT_MS),
    });
  } catch {
    throw new OandaError("OANDA is unreachable", 502);
  }
  const out = (await readJson(res)) as RawModifyResponse;
  if (res.status === 401) throw new OandaError("Invalid or expired token (401)", 401);
  if (res.ok) return { ok: true };
  const reject =
    out.stopLossOrderRejectTransaction ??
    out.takeProfitOrderRejectTransaction ??
    out.stopLossOrderCancelRejectTransaction ??
    out.takeProfitOrderCancelRejectTransaction;
  if (reject) return { ok: false, error: reasonText(reject.rejectReason) };
  if (res.status === 404) return { ok: false, error: "Trade not found" };
  return { ok: false, error: out.errorMessage ?? reasonText(out.errorCode) };
}

/** Opens the upstream pricing stream. Caller owns the returned body; abort via `signal`. */
export async function openPriceStream(
  creds: OandaCredentials,
  instruments: InstrumentName[],
  signal: AbortSignal,
): Promise<ReadableStream<Uint8Array>> {
  const res = await fetch(
    `${OANDA_STREAM_BASE}${acct(creds)}/pricing/stream?instruments=${instruments.join(",")}`,
    { headers: authHeaders(creds), cache: "no-store", signal },
  );
  if (!res.ok || !res.body) throw errorFor(res.status, await readJson(res));
  return res.body;
}

/** Re-encodes OANDA's newline-delimited JSON price stream as SSE. */
async function oandaSse(
  creds: OandaCredentials,
  instruments: InstrumentName[],
  signal: AbortSignal,
): Promise<ReadableStream<Uint8Array>> {
  const upstreamAbort = new AbortController();
  const onClientAbort = () => upstreamAbort.abort();
  signal.addEventListener("abort", onClientAbort, { once: true });

  let upstream: ReadableStream<Uint8Array>;
  try {
    upstream = await openPriceStream(creds, instruments, upstreamAbort.signal);
  } catch (e) {
    signal.removeEventListener("abort", onClientAbort);
    throw e;
  }

  const reader = upstream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(HEARTBEAT);
    },
    async pull(controller) {
      try {
        // Read until at least one event is produced so pull() resolves with data.
        for (;;) {
          const { done, value } = await reader.read();
          if (done) {
            controller.close();
            return;
          }
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          let emitted = false;
          for (const line of lines) {
            const parsed = parseStreamLine(line);
            if (parsed === "heartbeat") controller.enqueue(HEARTBEAT);
            else if (parsed) controller.enqueue(tickEvent(parsed));
            else continue;
            emitted = true;
          }
          if (emitted) return;
        }
      } catch {
        // Upstream aborted or failed; ending the stream lets EventSource reconnect.
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
    cancel() {
      upstreamAbort.abort();
      signal.removeEventListener("abort", onClientAbort);
    },
  });
}

export function oandaBroker(creds: OandaCredentials): Broker {
  return {
    getAccount: async () => {
      const [account, trades] = await Promise.all([getAccountSummary(creds), getOpenTrades(creds)]);
      return { account, trades };
    },
    getCandles: (instrument, granularity, count) => getCandles(creds, instrument, granularity, count),
    getClosedTrades: () => getClosedTrades(creds),
    getInstrumentMeta: () => getInstrumentMeta(creds),
    placeMarketOrder: (req) => placeMarketOrder(creds, req),
    closeTrade: (id) => closeTrade(creds, id),
    modifyTrade: async (id, req) => {
      // Prices must be sent with the instrument's precision, so look the trade up first.
      const trade = (await getOpenTrades(creds)).find((t) => t.id === id);
      if (!trade) return { ok: false, error: "Trade not found" };
      return modifyTrade(creds, trade.instrument, id, req);
    },
    streamTicks: (instruments, signal) => oandaSse(creds, instruments, signal),
  };
}
