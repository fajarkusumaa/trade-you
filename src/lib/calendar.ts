// Turns economic-calendar releases into a simple up/down lean per instrument. Pure functions, no I/O.
//
// MT5 marks each release as positive or negative for its currency (actual vs forecast, knowing that e.g. a
// higher unemployment rate is bad). We add those up per currency over the last day, weighted by importance
// and fading with age, then read a pair as base minus quote. Gold has no releases of its own, so it leans
// against the dollar. This is context, not a trading signal: price often moves before or against the news.

import type { CalendarEvent, InstrumentBias, InstrumentName } from "./types";
import { INSTRUMENT_NAMES } from "./instruments";

export const BIAS_WINDOW_SEC = 24 * 3600;
export const UPCOMING_WINDOW_SEC = 60 * 60;
/** |score| needed to call a lean: roughly one fresh high-importance release, or two moderate ones. */
export const BIAS_THRESHOLD = 2.5;

const WEIGHT: Record<number, number> = { 2: 2, 3: 3 };

/** Currencies of an instrument; gold is quoted against USD and has no calendar of its own. */
export function currenciesOf(name: InstrumentName): { base: string | null; quote: string } {
  const [base, quote] = name.split("_");
  return { base: base === "XAU" ? null : base, quote };
}

/** Signed weight of one released event for its currency (0 when it has no verdict or is too old). */
export function eventWeight(e: CalendarEvent, now: number): number {
  // Low-importance releases (auctions, rig counts, storage) are noise for a lean; they still show in the table.
  if (e.importance < 2 || e.impact === "none" || e.actual === null || e.time > now) return 0;
  const age = now - e.time;
  if (age > BIAS_WINDOW_SEC) return 0;
  const fade = 1 - 0.5 * (age / BIAS_WINDOW_SEC); // a day-old release counts half
  return (e.impact === "positive" ? 1 : -1) * (WEIGHT[e.importance] ?? 0) * fade;
}

export function computeBias(events: CalendarEvent[], now: number): Record<InstrumentName, InstrumentBias> {
  const out = {} as Record<InstrumentName, InstrumentBias>;
  for (const name of INSTRUMENT_NAMES) {
    const { base, quote } = currenciesOf(name);
    let score = 0;
    const contributions: { id: string; w: number }[] = [];
    for (const e of events) {
      const w = eventWeight(e, now);
      if (w === 0) continue;
      // Good news for the base currency pushes the pair up; good news for the quote currency pushes it down.
      const signed = e.currency === base ? w : e.currency === quote ? -w : 0;
      if (signed === 0) continue;
      score += signed;
      contributions.push({ id: e.id, w: signed });
    }
    // Reasons that agree with the overall lean come first.
    contributions.sort((a, b) => Math.sign(score) * (b.w - a.w));
    const upcoming = events.find(
      (e) =>
        e.importance === 3 &&
        e.time > now &&
        e.time - now <= UPCOMING_WINDOW_SEC &&
        (e.currency === base || e.currency === quote),
    );
    out[name] = {
      bias: score >= BIAS_THRESHOLD ? "up" : score <= -BIAS_THRESHOLD ? "down" : "neutral",
      score: Math.round(score * 100) / 100,
      reasons: contributions.map((c) => c.id),
      upcoming: upcoming?.id ?? null,
    };
  }
  return out;
}

// ---------- formatting ----------

const MULTIPLIER_SUFFIX = ["", "K", "M", "B", "T"];
const UNIT_PERCENT = 1;

/** "254K", "4.1%", "-0.3%" — the way the MT5 calendar shows a value. */
export function formatCalendarValue(e: CalendarEvent, v: number | null): string {
  if (v === null) return "—";
  const digits = Math.min(Math.max(e.digits, 0), 6);
  const text = v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  if (e.unit === UNIT_PERCENT) return `${text}%`;
  return `${text}${MULTIPLIER_SUFFIX[e.multiplier] ?? ""}`;
}
