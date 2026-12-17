// Pure technical-indicator math over candles. Every function returns arrays
// aligned 1:1 with the input; warm-up slots are `undefined`. All are O(n), so
// recomputing ~500 candles per tick is cheap.

import type { Candle } from "./types";

export type Series = (number | undefined)[];

const closes = (candles: readonly Candle[]) => candles.map((c) => c.close);

/** Simple moving average over raw values (undefined inputs reset the window). */
export function smaValues(values: readonly (number | undefined)[], period: number): Series {
  const out: Series = new Array(values.length).fill(undefined);
  if (period < 1) return out;
  let sum = 0;
  let count = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === undefined) {
      sum = 0;
      count = 0;
      continue;
    }
    sum += v;
    count++;
    if (count > period) {
      sum -= values[i - period] as number;
      count = period;
    }
    if (count === period) out[i] = sum / period;
  }
  return out;
}

/** EMA over raw values, seeded with the SMA of the first `period` defined values. */
export function emaValues(values: readonly (number | undefined)[], period: number): Series {
  const out: Series = new Array(values.length).fill(undefined);
  if (period < 1) return out;
  const k = 2 / (period + 1);
  let prev: number | undefined;
  let seedSum = 0;
  let seedCount = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === undefined) continue;
    if (prev === undefined) {
      seedSum += v;
      seedCount++;
      if (seedCount === period) {
        prev = seedSum / period;
        out[i] = prev;
      }
      continue;
    }
    prev = v * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function sma(candles: readonly Candle[], period: number): Series {
  return smaValues(closes(candles), period);
}

export function ema(candles: readonly Candle[], period: number): Series {
  return emaValues(closes(candles), period);
}

export interface BollingerResult {
  upper: Series;
  middle: Series;
  lower: Series;
}

/** Bollinger Bands: SMA ± k × population standard deviation. */
export function bollinger(candles: readonly Candle[], period: number, k: number): BollingerResult {
  const n = candles.length;
  const upper: Series = new Array(n).fill(undefined);
  const middle: Series = new Array(n).fill(undefined);
  const lower: Series = new Array(n).fill(undefined);
  if (period < 1) return { upper, middle, lower };
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const c = candles[i].close;
    sum += c;
    sumSq += c * c;
    if (i >= period) {
      const old = candles[i - period].close;
      sum -= old;
      sumSq -= old * old;
    }
    if (i >= period - 1) {
      const mean = sum / period;
      const sd = Math.sqrt(Math.max(0, sumSq / period - mean * mean));
      middle[i] = mean;
      upper[i] = mean + k * sd;
      lower[i] = mean - k * sd;
    }
  }
  return { upper, middle, lower };
}

/** RSI with Wilder smoothing. First value at index `period`. */
export function rsi(candles: readonly Candle[], period: number): Series {
  const n = candles.length;
  const out: Series = new Array(n).fill(undefined);
  if (period < 1 || n <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = candles[i].close - candles[i - 1].close;
    if (d > 0) gain += d;
    else loss -= d;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  const value = () => (avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss));
  out[period] = value();
  for (let i = period + 1; i < n; i++) {
    const d = candles[i].close - candles[i - 1].close;
    avgGain = (avgGain * (period - 1) + (d > 0 ? d : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (d < 0 ? -d : 0)) / period;
    out[i] = value();
  }
  return out;
}

export interface MacdResult {
  macd: Series;
  signal: Series;
  hist: Series;
}

export function macd(candles: readonly Candle[], fast: number, slow: number, signal: number): MacdResult {
  const c = closes(candles);
  const f = emaValues(c, fast);
  const s = emaValues(c, slow);
  const line: Series = f.map((v, i) => (v === undefined || s[i] === undefined ? undefined : v - (s[i] as number)));
  const sig = emaValues(line, signal);
  const hist: Series = line.map((v, i) => (v === undefined || sig[i] === undefined ? undefined : v - (sig[i] as number)));
  return { macd: line, signal: sig, hist };
}

export interface StochasticResult {
  k: Series;
  d: Series;
}

/** Slow stochastic: raw %K over `kPeriod`, smoothed by SMA(`kSmooth`), %D = SMA(`dPeriod`) of %K. */
export function stochastic(candles: readonly Candle[], kPeriod: number, kSmooth: number, dPeriod: number): StochasticResult {
  const n = candles.length;
  const raw: Series = new Array(n).fill(undefined);
  if (kPeriod >= 1) {
    for (let i = kPeriod - 1; i < n; i++) {
      let hi = -Infinity;
      let lo = Infinity;
      for (let j = i - kPeriod + 1; j <= i; j++) {
        if (candles[j].high > hi) hi = candles[j].high;
        if (candles[j].low < lo) lo = candles[j].low;
      }
      raw[i] = hi === lo ? 50 : ((candles[i].close - lo) / (hi - lo)) * 100;
    }
  }
  const k = smaValues(raw, Math.max(1, kSmooth));
  const d = smaValues(k, Math.max(1, dPeriod));
  return { k, d };
}

/** Average True Range with Wilder smoothing. First value at index `period`. */
export function atr(candles: readonly Candle[], period: number): Series {
  const n = candles.length;
  const out: Series = new Array(n).fill(undefined);
  if (period < 1 || n <= period) return out;
  const tr = (i: number) => {
    const c = candles[i];
    const pc = candles[i - 1].close;
    return Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc));
  };
  let sum = 0;
  for (let i = 1; i <= period; i++) sum += tr(i);
  let prev = sum / period;
  out[period] = prev;
  for (let i = period + 1; i < n; i++) {
    prev = (prev * (period - 1) + tr(i)) / period;
    out[i] = prev;
  }
  return out;
}
