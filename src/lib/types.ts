// Shared contract between the API routes (server) and the UI (client).
// All prices are numbers (parsed from OANDA's string decimals). All times are
// UTC seconds (UTCTimestamp) unless the field name says otherwise.

export type InstrumentName =
  | "EUR_USD"
  | "GBP_USD"
  | "USD_JPY"
  | "AUD_USD"
  | "USD_CAD"
  | "USD_CHF"
  | "NZD_USD"
  | "XAU_USD";

export type Granularity = "M1" | "M5" | "M15" | "H1" | "H4" | "D";

export interface Candle {
  time: number; // UTC seconds, bucket start
  open: number;
  high: number;
  low: number;
  close: number;
  complete: boolean;
}

export interface Tick {
  instrument: InstrumentName;
  time: number; // UTC seconds (fractional allowed)
  bid: number;
  ask: number;
  tradeable: boolean;
}

export interface AccountSummary {
  id: string;
  currency: string; // e.g. "USD"
  balance: number;
  nav: number; // equity
  unrealizedPL: number;
  marginUsed: number;
  marginAvailable: number; // free margin
  openTradeCount: number;
}

export interface Trade {
  id: string;
  instrument: InstrumentName;
  units: number; // signed: > 0 buy, < 0 sell
  price: number; // open price
  openTime: number; // UTC seconds
  unrealizedPL: number;
  stopLoss?: number;
  takeProfit?: number;
}

export interface ClosedTrade {
  id: string;
  instrument: InstrumentName;
  units: number; // signed initial units
  price: number; // open price
  closePrice: number;
  openTime: number;
  closeTime: number;
  realizedPL: number;
}

export interface OrderRequest {
  instrument: InstrumentName;
  units: number; // signed integer
  stopLoss?: number;
  takeProfit?: number;
}

export type OrderResult =
  | { ok: true; tradeId: string; price: number }
  | { ok: false; error: string };

/** Change a trade's SL/TP. Omitted = keep as is, null = remove. */
export interface ModifyTradeRequest {
  stopLoss?: number | null;
  takeProfit?: number | null;
}

export type ModifyResult = { ok: true } | { ok: false; error: string };

export type CloseResult =
  | { ok: true; price: number; realizedPL: number }
  | { ok: false; error: string };

export interface ConfigStatus {
  configured: boolean;
  environment: "practice";
  accountId?: string;
  mock: boolean; // true when TRADEYOU_MOCK=1 (synthetic data, no broker)
  broker: "oanda" | "mt5"; // TRADEYOU_BROKER
  /** MT5 only: broker company and server, e.g. "Exness Technologies Ltd · Exness-MT5Trial7". */
  serverName?: string;
  /** MT5 only: why it is not configured (bridge down, terminal not logged in, real account). */
  error?: string;
  /** MT5 only: connected, but something limits trading (e.g. AutoTrading is off). */
  warning?: string;
}

export type ConfigSaveResult = { ok: true } | { ok: false; error: string; status?: number };

export interface AccountResponse {
  account: AccountSummary;
  trades: Trade[];
}

// Per-instrument info that depends on the account (from OANDA /instruments).
export interface InstrumentMeta {
  marginRate: number; // e.g. 0.05
  prevDailyClose: number | null; // close of the last completed D candle (mid)
}

export type InstrumentMetaResponse = Record<InstrumentName, InstrumentMeta>;

// ---------- Economic calendar (MT5 / mock) ----------

export type CalendarImportance = 1 | 2 | 3; // low, moderate, high
/** MT5's verdict on the release for its currency (it knows whether a higher number is good or bad). */
export type CalendarImpact = "positive" | "negative" | "none";

export interface CalendarEvent {
  id: string;
  time: number; // UTC seconds
  currency: string; // "USD"
  country: string;
  name: string;
  importance: CalendarImportance;
  actual: number | null;
  forecast: number | null;
  previous: number | null;
  /** How to show the numbers: MT5 ENUM_CALENDAR_EVENT_UNIT / _MULTIPLIER and decimal digits. */
  unit: number;
  multiplier: number;
  digits: number;
  impact: CalendarImpact;
}

export type Bias = "up" | "down" | "neutral";

export interface InstrumentBias {
  bias: Bias;
  score: number; // > 0 leans up, < 0 leans down
  /** Released events that moved the score, strongest first. */
  reasons: string[]; // CalendarEvent ids
  /** Next high-importance release for either currency within the warning window, if any. */
  upcoming: string | null; // CalendarEvent id
}

export interface CalendarResponse {
  events: CalendarEvent[]; // ascending by time
  bias: Record<InstrumentName, InstrumentBias>;
  generatedAt: number; // UTC seconds
}

// ---------- Indicators (client-only state, persisted in localStorage) ----------

export type IndicatorKind = "EMA" | "SMA" | "WMA" | "BB" | "RSI" | "MACD" | "STOCH" | "ATR" | "FVG";

export interface IndicatorConfig {
  id: string; // unique, e.g. "ema-20"
  kind: IndicatorKind;
  params: number[]; // EMA/SMA/WMA [period], FVG [max zones, min size × ATR], BB [period, stdDev], RSI [period], MACD [fast, slow, signal], STOCH [k, kSmooth, d], ATR [period]
  color: string;
  visible: boolean;
}
