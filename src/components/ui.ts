import { getInstrument, type Instrument } from "@/lib/instruments";
import type { InstrumentName, Tick, Trade } from "@/lib/types";
import { plUSD } from "@/lib/instruments";

/** App background from the design: near-black with two soft radial lifts and a bottom shade. */
export const APP_BACKGROUND =
  "linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,0.4) 100%)," +
  "radial-gradient(65% 55% at 95% 95%, rgba(255,255,255,0.024) 0%, rgba(255,255,255,0) 100%)," +
  "radial-gradient(70% 55% at 10% 5%, rgba(255,255,255,0.043) 0%, rgba(255,255,255,0) 100%)," +
  "#060607";

/** Translucent "glass" panel surface (fill + blur + shadow). Add the border side yourself. */
export const GLASS =
  "bg-[linear-gradient(180deg,rgba(255,255,255,0.04),rgba(255,255,255,0.012))] backdrop-blur-[24px] shadow-[0_4px_16px_rgba(0,0,0,0.2)] border-white/[0.07]";

/** Input / control surface. */
export const FIELD = "rounded-lg border border-white/[0.08] bg-white/5";

export const MINUS = "−";

export function signed(n: number, digits = 0): string {
  const abs = Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${n > 0 ? "+" : n < 0 ? MINUS : ""}${abs}`;
}

export function plColor(v: number): string {
  return v > 0 ? "text-buy" : v < 0 ? "text-sell" : "text-text";
}

export function unitsToLots(inst: Instrument, units: number): number {
  return Math.abs(units) / inst.unitsPerLot;
}

/** Live P/L for an open trade: buys close at bid, sells at ask. Falls back to the API value. */
export function liveTradePL(trade: Trade, tick: Tick | undefined): number {
  if (!tick) return trade.unrealizedPL;
  const inst = getInstrument(trade.instrument);
  const exit = trade.units > 0 ? tick.bid : tick.ask;
  return plUSD(inst, trade.units, trade.price, exit);
}

export function currentExitPrice(trade: Trade, tick: Tick | undefined): number | null {
  if (!tick) return null;
  return trade.units > 0 ? tick.bid : tick.ask;
}

export function sideLabel(units: number): "Buy" | "Sell" {
  return units > 0 ? "Buy" : "Sell";
}

export function displayName(name: InstrumentName): string {
  return getInstrument(name).display;
}
