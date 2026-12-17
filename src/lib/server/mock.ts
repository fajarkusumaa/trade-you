import "server-only";
import type {
  AccountResponse,
  Candle,
  ClosedTrade,
  CloseResult,
  Granularity,
  InstrumentMetaResponse,
  InstrumentName,
  OrderRequest,
  OrderResult,
  Tick,
  Trade,
} from "@/lib/types";
import { getInstrument, INSTRUMENT_NAMES, marginUSD, plUSD, pointSize } from "@/lib/instruments";

// Synthetic provider for TRADEYOU_MOCK=1. State lives on globalThis so dev hot reload keeps it.

const START_MID: Record<InstrumentName, number> = {
  EUR_USD: 1.16418,
  GBP_USD: 1.33652,
  USD_JPY: 154.218,
  AUD_USD: 0.66104,
  USD_CAD: 1.3784,
  USD_CHF: 0.79512,
  NZD_USD: 0.58233,
  XAU_USD: 4312.45,
};

/** Approximate daily volatility (fraction of price). */
const DAILY_VOL: Record<InstrumentName, number> = {
  EUR_USD: 0.005,
  GBP_USD: 0.006,
  USD_JPY: 0.006,
  AUD_USD: 0.007,
  USD_CAD: 0.004,
  USD_CHF: 0.005,
  NZD_USD: 0.007,
  XAU_USD: 0.011,
};

const MARGIN_RATE = (i: InstrumentName) => (i === "XAU_USD" ? 0.05 : 0.0333);

export const GRANULARITY_SECONDS: Record<Granularity, number> = {
  M1: 60,
  M5: 300,
  M15: 900,
  H1: 3600,
  H4: 14400,
  D: 86400,
};

interface MockTrade {
  id: string;
  instrument: InstrumentName;
  units: number;
  price: number;
  openTime: number;
  stopLoss?: number;
  takeProfit?: number;
}

type Listener = (tick: Tick) => void;

interface MockState {
  mid: Record<InstrumentName, number>;
  spread: Record<InstrumentName, number>;
  lastTime: Record<InstrumentName, number>;
  balance: number;
  trades: MockTrade[];
  history: ClosedTrade[];
  nextId: number;
  listeners: Set<Listener>;
  timers: Map<InstrumentName, ReturnType<typeof setTimeout>>;
}

const g = globalThis as typeof globalThis & { __tradeYouMock?: MockState };

const nowSec = () => Date.now() / 1000;
const round = (inst: InstrumentName, v: number) => {
  const p = getInstrument(inst).precision;
  return Math.round(v * 10 ** p) / 10 ** p;
};

function baseSpread(inst: InstrumentName): number {
  return inst === "XAU_USD" ? 0.35 : pointSize(getInstrument(inst)) * 12;
}

function state(): MockState {
  if (g.__tradeYouMock) return g.__tradeYouMock;
  const t = nowSec();
  const mid = { ...START_MID };
  const spread = {} as Record<InstrumentName, number>;
  const lastTime = {} as Record<InstrumentName, number>;
  for (const n of INSTRUMENT_NAMES) {
    spread[n] = baseSpread(n);
    lastTime[n] = t;
  }
  const s: MockState = {
    mid,
    spread,
    lastTime,
    balance: 10_000,
    trades: [
      { id: "1001", instrument: "XAU_USD", units: 10, price: 4295.1, openTime: t - 3 * 3600, stopLoss: 4280, takeProfit: 4340 },
      { id: "1002", instrument: "EUR_USD", units: -20_000, price: 1.16472, openTime: t - 5 * 3600 - 1200 },
    ],
    history: [
      { id: "998", instrument: "GBP_USD", units: 15_000, price: 1.33201, closePrice: 1.33478, openTime: t - 30 * 3600, closeTime: t - 26 * 3600, realizedPL: 41.55 },
      { id: "999", instrument: "USD_JPY", units: -10_000, price: 154.612, closePrice: 154.884, openTime: t - 22 * 3600, closeTime: t - 20 * 3600, realizedPL: -17.56 },
      { id: "1000", instrument: "XAU_USD", units: 5, price: 4288.2, closePrice: 4301.65, openTime: t - 9 * 3600, closeTime: t - 7 * 3600, realizedPL: 67.25 },
    ],
    nextId: 1003,
    listeners: new Set(),
    timers: new Map(),
  };
  g.__tradeYouMock = s;
  return s;
}

function quote(inst: InstrumentName): Tick {
  const s = state();
  const half = s.spread[inst] / 2;
  return {
    instrument: inst,
    time: s.lastTime[inst],
    bid: round(inst, s.mid[inst] - half),
    ask: round(inst, s.mid[inst] + half),
    tradeable: true,
  };
}

/** Gaussian via Box-Muller using the given uniform source. */
function gauss(rand: () => number): number {
  const u = Math.max(rand(), 1e-12);
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function step(inst: InstrumentName): Tick {
  const s = state();
  const t = nowSec();
  const dt = Math.min(Math.max(t - s.lastTime[inst], 0.05), 5);
  const sigma = DAILY_VOL[inst] * Math.sqrt(dt / 86400) * 1.6; // a bit livelier than real life
  // Mild mean reversion so prices stay near the design's values over long sessions.
  const pull = (Math.log(START_MID[inst]) - Math.log(s.mid[inst])) * 0.0005;
  s.mid[inst] = s.mid[inst] * Math.exp(sigma * gauss(Math.random) + pull);
  const base = baseSpread(inst);
  s.spread[inst] = inst === "XAU_USD" ? base + (Math.random() < 0.2 ? 0.05 : 0) : base * (0.85 + Math.random() * 0.8);
  s.lastTime[inst] = t;
  const tick = quote(inst);
  checkStops(tick);
  return tick;
}

function checkStops(tick: Tick) {
  const s = state();
  for (const tr of [...s.trades]) {
    if (tr.instrument !== tick.instrument) continue;
    const exit = tr.units > 0 ? tick.bid : tick.ask;
    const long = tr.units > 0;
    const hitSL = tr.stopLoss != null && (long ? exit <= tr.stopLoss : exit >= tr.stopLoss);
    const hitTP = tr.takeProfit != null && (long ? exit >= tr.takeProfit : exit <= tr.takeProfit);
    if (hitSL || hitTP) closeInternal(tr, exit, tick.time);
  }
}

function closeInternal(tr: MockTrade, price: number, time: number): number {
  const s = state();
  const pl = Math.round(plUSD(getInstrument(tr.instrument), tr.units, tr.price, price) * 100) / 100;
  s.balance = Math.round((s.balance + pl) * 100) / 100;
  s.trades = s.trades.filter((t) => t.id !== tr.id);
  s.history.unshift({
    id: tr.id,
    instrument: tr.instrument,
    units: tr.units,
    price: tr.price,
    closePrice: price,
    openTime: tr.openTime,
    closeTime: time,
    realizedPL: pl,
  });
  s.history = s.history.slice(0, 50);
  return pl;
}

// ---------- streaming ----------

function schedule(inst: InstrumentName) {
  const s = state();
  const delay = 300 + Math.random() * 400;
  s.timers.set(
    inst,
    setTimeout(() => {
      if (s.listeners.size === 0) {
        s.timers.delete(inst);
        return;
      }
      const tick = step(inst);
      for (const l of s.listeners) l(tick);
      schedule(inst);
    }, delay),
  );
}

/** Subscribes to ticks for all instruments; returns an unsubscribe function. */
export function mockSubscribe(listener: Listener): () => void {
  const s = state();
  s.listeners.add(listener);
  for (const n of INSTRUMENT_NAMES) if (!s.timers.has(n)) schedule(n);
  return () => {
    s.listeners.delete(listener);
  };
}

export function mockQuotes(instruments: InstrumentName[]): Tick[] {
  return instruments.map(quote);
}

// ---------- candles ----------

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic history: each bucket's shape is seeded by instrument + granularity + bucket time,
 * and the series is walked backwards from the current mid so the last close equals the live price.
 */
export function mockCandles(inst: InstrumentName, gran: Granularity, count: number): Candle[] {
  const s = state();
  const sec = GRANULARITY_SECONDS[gran];
  const now = nowSec();
  const lastBucket = Math.floor(now / sec) * sec;
  const sigma = DAILY_VOL[inst] * Math.sqrt(sec / 86400);
  const out: Candle[] = [];
  let close = s.mid[inst];
  for (let i = 0; i < count; i++) {
    const time = lastBucket - i * sec;
    const rand = mulberry32(hashString(`${inst}|${gran}|${time}`));
    // Slow deterministic trend so charts show swings, not just noise.
    const trend = Math.sin(time / (sec * 37)) * 0.35 + Math.sin(time / (sec * 113)) * 0.25;
    const ret = sigma * (gauss(rand) * 0.85 + trend * 0.4);
    const open = close / Math.exp(ret);
    const body = Math.abs(close - open);
    const wick = sigma * close * 0.35;
    const high = Math.max(open, close) + Math.abs(gauss(rand)) * wick + body * 0.05;
    const low = Math.min(open, close) - Math.abs(gauss(rand)) * wick - body * 0.05;
    out.push({
      time,
      open: round(inst, open),
      high: round(inst, high),
      low: round(inst, low),
      close: round(inst, close),
      complete: i !== 0,
    });
    close = open;
  }
  return out.reverse();
}

// ---------- account / meta ----------

export function mockInstrumentMeta(): InstrumentMetaResponse {
  const out = {} as InstrumentMetaResponse;
  for (const n of INSTRUMENT_NAMES) {
    const d = mockCandles(n, "D", 2);
    out[n] = { marginRate: MARGIN_RATE(n), prevDailyClose: d[0]?.close ?? null };
  }
  return out;
}

function toTrade(tr: MockTrade): Trade {
  const q = quote(tr.instrument);
  const exit = tr.units > 0 ? q.bid : q.ask;
  return {
    id: tr.id,
    instrument: tr.instrument,
    units: tr.units,
    price: tr.price,
    openTime: tr.openTime,
    unrealizedPL: Math.round(plUSD(getInstrument(tr.instrument), tr.units, tr.price, exit) * 100) / 100,
    ...(tr.stopLoss != null ? { stopLoss: tr.stopLoss } : {}),
    ...(tr.takeProfit != null ? { takeProfit: tr.takeProfit } : {}),
  };
}

function marginUsedTotal(trades: MockTrade[]): number {
  return trades.reduce((sum, tr) => {
    const inst = getInstrument(tr.instrument);
    return sum + marginUSD(inst, tr.units, state().mid[tr.instrument], MARGIN_RATE(tr.instrument));
  }, 0);
}

export function mockAccount(): AccountResponse {
  const s = state();
  const trades = s.trades.map(toTrade);
  const upl = trades.reduce((a, t) => a + t.unrealizedPL, 0);
  const marginUsed = marginUsedTotal(s.trades);
  const nav = s.balance + upl;
  const r2 = (v: number) => Math.round(v * 100) / 100;
  return {
    account: {
      id: "101-001-0000000-001",
      currency: "USD",
      balance: r2(s.balance),
      nav: r2(nav),
      unrealizedPL: r2(upl),
      marginUsed: r2(marginUsed),
      marginAvailable: r2(Math.max(nav - marginUsed, 0)),
      openTradeCount: trades.length,
    },
    trades,
  };
}

export function mockHistory(): ClosedTrade[] {
  return [...state().history].sort((a, b) => b.closeTime - a.closeTime).slice(0, 50);
}

// ---------- orders ----------

export function mockPlaceOrder(req: OrderRequest): OrderResult {
  const s = state();
  const inst = getInstrument(req.instrument);
  const q = quote(req.instrument);
  const long = req.units > 0;
  const fill = long ? q.ask : q.bid;
  const exit = long ? q.bid : q.ask;

  if (req.stopLoss != null && (long ? req.stopLoss >= exit : req.stopLoss <= exit)) {
    return { ok: false, error: "Stop loss is on the wrong side of the market" };
  }
  if (req.takeProfit != null && (long ? req.takeProfit <= fill : req.takeProfit >= fill)) {
    return { ok: false, error: "Take profit would close at a loss" };
  }
  const required = marginUSD(inst, req.units, s.mid[req.instrument], MARGIN_RATE(req.instrument));
  const available = mockAccount().account.marginAvailable;
  if (required > available) return { ok: false, error: "Insufficient margin for this order" };

  const id = String(s.nextId++);
  s.trades.push({
    id,
    instrument: req.instrument,
    units: req.units,
    price: fill,
    openTime: nowSec(),
    ...(req.stopLoss != null ? { stopLoss: round(req.instrument, req.stopLoss) } : {}),
    ...(req.takeProfit != null ? { takeProfit: round(req.instrument, req.takeProfit) } : {}),
  });
  return { ok: true, tradeId: id, price: fill };
}

export function mockCloseTrade(id: string): CloseResult {
  const tr = state().trades.find((t) => t.id === id);
  if (!tr) return { ok: false, error: "Trade not found" };
  const q = quote(tr.instrument);
  const price = tr.units > 0 ? q.bid : q.ask;
  const realizedPL = closeInternal(tr, price, nowSec());
  return { ok: true, price, realizedPL };
}
