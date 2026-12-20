import type { InstrumentName } from "./types";

export interface Instrument {
  name: InstrumentName;
  display: string; // "XAU/USD"
  label: string; // "Gold / US Dollar"
  nickname: string; // short subtitle in the watchlist
  precision: number; // price decimals as OANDA displays them
  unitsPerLot: number; // forex 100,000 units, gold 100 oz
  unitLabel: string; // "units" | "oz"
}

export const INSTRUMENTS: Instrument[] = [
  { name: "EUR_USD", display: "EUR/USD", label: "Euro / US Dollar", nickname: "Euro", precision: 5, unitsPerLot: 100_000, unitLabel: "units" },
  { name: "GBP_USD", display: "GBP/USD", label: "British Pound / US Dollar", nickname: "Pound", precision: 5, unitsPerLot: 100_000, unitLabel: "units" },
  { name: "USD_JPY", display: "USD/JPY", label: "US Dollar / Japanese Yen", nickname: "Yen", precision: 3, unitsPerLot: 100_000, unitLabel: "units" },
  { name: "AUD_USD", display: "AUD/USD", label: "Australian Dollar / US Dollar", nickname: "Aussie", precision: 5, unitsPerLot: 100_000, unitLabel: "units" },
  { name: "USD_CAD", display: "USD/CAD", label: "US Dollar / Canadian Dollar", nickname: "Loonie", precision: 5, unitsPerLot: 100_000, unitLabel: "units" },
  { name: "USD_CHF", display: "USD/CHF", label: "US Dollar / Swiss Franc", nickname: "Swissy", precision: 5, unitsPerLot: 100_000, unitLabel: "units" },
  { name: "NZD_USD", display: "NZD/USD", label: "New Zealand Dollar / US Dollar", nickname: "Kiwi", precision: 5, unitsPerLot: 100_000, unitLabel: "units" },
  { name: "XAU_USD", display: "XAU/USD", label: "Gold / US Dollar", nickname: "Gold", precision: 3, unitsPerLot: 100, unitLabel: "oz" },
];

export const INSTRUMENT_NAMES = INSTRUMENTS.map((i) => i.name);
export const DEFAULT_INSTRUMENT: InstrumentName = "XAU_USD";

export function getInstrument(name: InstrumentName): Instrument {
  const found = INSTRUMENTS.find((i) => i.name === name);
  if (!found) throw new Error(`Unknown instrument ${name}`);
  return found;
}

export function isInstrumentName(v: string): v is InstrumentName {
  return (INSTRUMENT_NAMES as string[]).includes(v);
}

/** Smallest quoted price step: 0.00001 for EUR/USD, 0.001 for USD/JPY and XAU/USD. */
export function pointSize(inst: Instrument): number {
  return Math.pow(10, -inst.precision);
}

/**
 * "Points" as shown in the UI. Gold uses 0.01 per point (spread 0.35 = 35 points)
 * even though OANDA quotes 3 decimals; forex uses the last quoted decimal.
 */
export function pointValue(inst: Instrument): number {
  return inst.name === "XAU_USD" ? 0.01 : pointSize(inst);
}

export function toPoints(inst: Instrument, priceDistance: number): number {
  return Math.round(priceDistance / pointValue(inst));
}

export function lotsToUnits(inst: Instrument, lots: number): number {
  return Math.round(lots * inst.unitsPerLot);
}

const isUsdQuote = (inst: Instrument) => inst.name.endsWith("_USD");

/** Position notional in USD (all supported instruments are XXX_USD or USD_XXX). */
export function notionalUSD(inst: Instrument, units: number, price: number): number {
  const u = Math.abs(units);
  return isUsdQuote(inst) ? u * price : u;
}

export function marginUSD(inst: Instrument, units: number, price: number, marginRate: number): number {
  return notionalUSD(inst, units, price) * marginRate;
}

/**
 * P/L in USD for moving from `from` to `to` with signed units.
 * For USD_XXX pairs the quote-currency P/L is converted at `to`.
 */
export function plUSD(inst: Instrument, units: number, from: number, to: number): number {
  const quotePL = (to - from) * units;
  return isUsdQuote(inst) ? quotePL : quotePL / to;
}

// ---------- risk sizing ----------

/** USD lost by 1 lot if price moves from entry to stopLoss (always >= 0). Uses plUSD so USD_XXX pairs convert. */
export function lossPerLotUSD(inst: Instrument, entry: number, stopLoss: number): number {
  if (!Number.isFinite(entry) || !Number.isFinite(stopLoss) || stopLoss <= 0) return 0;
  return Math.abs(plUSD(inst, inst.unitsPerLot, entry, stopLoss));
}

/**
 * Lots that risk at most riskUSD if SL is hit; floored to 0.01 (with a small
 * epsilon so 0.29999999 -> 0.30 is not lost to float error, but never rounds up
 * past the target). Returns 0 for invalid input (non-finite, riskUSD <= 0,
 * entry === stopLoss).
 */
export function lotsForRisk(inst: Instrument, entry: number, stopLoss: number, riskUSD: number): number {
  if (!Number.isFinite(riskUSD) || riskUSD <= 0 || entry === stopLoss) return 0;
  const perLot = lossPerLotUSD(inst, entry, stopLoss);
  if (!Number.isFinite(perLot) || perLot <= 0) return 0;
  let hundredths = Math.floor((riskUSD / perLot) * 100 + 1e-9);
  // The epsilon may only rescue float error; step back if it pushed past the target.
  while (hundredths > 0 && (hundredths / 100) * perLot > riskUSD * (1 + 1e-12)) hundredths--;
  return Math.max(0, hundredths) / 100;
}

/** Take-profit price at R multiples of the SL distance, on the opposite side of entry from the stop. */
export function takeProfitFromR(entry: number, stopLoss: number, r: number): number {
  return entry + (entry - stopLoss) * r;
}

// ---------- formatting ----------

export function formatPrice(inst: Instrument, price: number): string {
  return price.toLocaleString("en-US", {
    minimumFractionDigits: inst.precision === 3 && inst.name === "XAU_USD" ? 2 : inst.precision,
    maximumFractionDigits: inst.name === "XAU_USD" ? 2 : inst.precision,
  });
}

export function formatUSD(v: number, opts: { sign?: boolean } = {}): string {
  const abs = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (opts.sign) return `${v > 0 ? "+" : v < 0 ? "−" : ""}$${abs}`;
  return `${v < 0 ? "−" : ""}$${abs}`;
}

export function formatPercent(v: number): string {
  const abs = Math.abs(v).toFixed(2);
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${abs}%`;
}

export function formatLots(lots: number): string {
  return lots.toFixed(2);
}
