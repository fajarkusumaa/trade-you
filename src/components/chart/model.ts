// Chart constants, indicator metadata and persisted preferences.

import type { Candle, Granularity, IndicatorConfig, IndicatorKind } from "@/lib/types";
import { atr, bollinger, ema, fairValueGaps, macd, rsi, sma, stochastic, wma, type Series } from "@/lib/indicators";

export const COLORS = {
  bg: "#0E1014",
  surface2: "#1B1F27",
  border: "#242933",
  grid: "rgba(36, 41, 51, 0.55)",
  text: "#E6E8EC",
  muted: "#8B93A1",
  faint: "#5B6270",
  up: "#1FA971",
  down: "#E0484E",
  accent: "#5B8CFF",
  amber: "#F2B84B",
  histUp: "rgba(31, 169, 113, 0.55)",
  histDown: "rgba(224, 72, 78, 0.55)",
} as const;

export const TIMEFRAMES: Granularity[] = ["M1", "M5", "M15", "H1", "H4", "D"];
export const DEFAULT_TIMEFRAME: Granularity = "H1";

export const GRANULARITY_SECONDS: Record<Granularity, number> = {
  M1: 60,
  M5: 300,
  M15: 900,
  H1: 3600,
  H4: 14_400,
  D: 86_400,
};

export const LOWER_PANE_HEIGHT = 110;

/** Bucket start (UTC seconds) of the candle a timestamp belongs to. */
export function bucketStart(time: number, granularity: Granularity): number {
  const s = GRANULARITY_SECONDS[granularity];
  return Math.floor(time / s) * s;
}

// ---------- indicator metadata ----------

export interface ParamMeta {
  label: string;
  min: number;
  max: number;
  step: number;
}

interface KindMeta {
  name: string; // menu name
  short: string; // legend prefix
  lower: boolean; // own pane below the price pane
  defaults: number[];
  color: string;
  params: ParamMeta[];
}

const period = (label = "Period", min = 1, max = 500): ParamMeta => ({ label, min, max, step: 1 });

export const KIND_META: Record<IndicatorKind, KindMeta> = {
  SMA: { name: "SMA", short: "SMA", lower: false, defaults: [20], color: "#2EC4B6", params: [period()] },
  EMA: { name: "EMA", short: "EMA", lower: false, defaults: [20], color: COLORS.amber, params: [period()] },
  WMA: { name: "WMA", short: "WMA", lower: false, defaults: [20], color: "#FF7AB6", params: [period()] },
  FVG: {
    name: "Fair Value Gap",
    short: "FVG",
    lower: false,
    defaults: [10, 0],
    color: COLORS.up,
    params: [period("Max zones shown", 1, 50), { label: "Min size (× ATR 14)", min: 0, max: 5, step: 0.1 }],
  },
  BB: {
    name: "Bollinger Bands",
    short: "BB",
    lower: false,
    defaults: [20, 2],
    color: "#C084FC",
    params: [period("Period", 2), { label: "Standard deviations", min: 0.5, max: 5, step: 0.1 }],
  },
  RSI: { name: "RSI", short: "RSI", lower: true, defaults: [14], color: "#A3AAB7", params: [period("Period", 2, 200)] },
  MACD: {
    name: "MACD",
    short: "MACD",
    lower: true,
    defaults: [12, 26, 9],
    color: COLORS.accent,
    params: [period("Fast period", 1, 200), period("Slow period", 1, 200), period("Signal period", 1, 200)],
  },
  STOCH: {
    name: "Stochastic",
    short: "Stoch",
    lower: true,
    defaults: [14, 3, 3],
    color: "#2EC4B6",
    params: [period("%K period", 1, 200), period("%K smoothing", 1, 50), period("%D period", 1, 50)],
  },
  ATR: { name: "ATR", short: "ATR", lower: true, defaults: [14], color: "#F07B3F", params: [period("Period", 1, 200)] },
};

export const KIND_ORDER: IndicatorKind[] = ["SMA", "EMA", "WMA", "BB", "FVG", "RSI", "MACD", "STOCH", "ATR"];

const PALETTE = [COLORS.amber, COLORS.accent, "#2EC4B6", "#C084FC", "#F07B3F", "#E6E8EC", "#FF7AB6"];

export const DEFAULT_INDICATORS: IndicatorConfig[] = [
  { id: "ema-20", kind: "EMA", params: [20], color: COLORS.amber, visible: true },
  { id: "ema-50", kind: "EMA", params: [50], color: COLORS.accent, visible: true },
  { id: "rsi-14", kind: "RSI", params: [14], color: KIND_META.RSI.color, visible: true },
];

export function newIndicator(kind: IndicatorKind, existing: IndicatorConfig[]): IndicatorConfig {
  const meta = KIND_META[kind];
  const used = new Set(existing.map((c) => c.color.toUpperCase()));
  const color = used.has(meta.color.toUpperCase())
    ? (PALETTE.find((c) => !used.has(c.toUpperCase())) ?? meta.color)
    : meta.color;
  return {
    id: `${kind.toLowerCase()}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    kind,
    params: [...meta.defaults],
    color,
    visible: true,
  };
}

export const formatParams = (params: number[]) => params.join(", ");

export function indicatorLabel(cfg: IndicatorConfig): string {
  return `${KIND_META[cfg.kind].short} ${cfg.params.join(" ")}`;
}

export const isLower = (cfg: IndicatorConfig) => KIND_META[cfg.kind].lower;

export function clampParam(meta: ParamMeta, v: number): number {
  const stepped = meta.step >= 1 ? Math.round(v) : Math.round(v / meta.step) * meta.step;
  return Math.min(meta.max, Math.max(meta.min, Number(stepped.toFixed(4))));
}

// ---------- computed indicator lines ----------

export type ValueFormat = "price" | "percent";

export interface LineSpec {
  key: string;
  type: "line" | "hist";
  color: string;
  width: 1 | 2;
  dashed?: boolean;
  values: Series;
  /** Per-point color for histograms. */
  colorAt?: (v: number) => string;
}

export interface Guide {
  price: number;
  dashed: boolean;
}

/** A shaded price zone drawn on the price pane, from candle `from` to candle `to` (null = right edge). */
export interface Zone {
  from: number;
  to: number | null;
  top: number;
  bottom: number;
  fill: string;
  border: string;
}

export interface IndicatorSpec {
  lines: LineSpec[];
  /** Shaded zones (FVG); price pane only. */
  zones?: Zone[];
  /** Legend text when the indicator has no lines to read values from. */
  summary?: { text: string; color: string }[];
  guides: Guide[];
  format: ValueFormat;
  /** Fixed 0–100 scale for oscillators. */
  bounded: boolean;
}

export function computeIndicator(cfg: IndicatorConfig, candles: readonly Candle[]): IndicatorSpec {
  const p = cfg.params;
  const line = (key: string, values: Series, color = cfg.color, width: 1 | 2 = 2): LineSpec => ({
    key,
    type: "line",
    color,
    width,
    values,
  });
  switch (cfg.kind) {
    case "EMA":
      return { lines: [line("v", ema(candles, p[0]))], guides: [], format: "price", bounded: false };
    case "SMA":
      return { lines: [line("v", sma(candles, p[0]))], guides: [], format: "price", bounded: false };
    case "WMA":
      return { lines: [line("v", wma(candles, p[0]))], guides: [], format: "price", bounded: false };
    case "FVG": {
      const gaps = fairValueGaps(candles, p[0], p[1]);
      const zones: Zone[] = gaps.map((g) => ({
        from: g.startIndex,
        to: null,
        top: g.top,
        bottom: g.bottom,
        fill: g.bullish ? "rgba(31, 169, 113, 0.16)" : "rgba(224, 72, 78, 0.16)",
        border: g.bullish ? "rgba(31, 169, 113, 0.45)" : "rgba(224, 72, 78, 0.45)",
      }));
      const bull = gaps.filter((g) => g.bullish).length;
      return {
        lines: [],
        zones,
        summary: [
          { text: `${bull} bull`, color: COLORS.up },
          { text: `${gaps.length - bull} bear`, color: COLORS.down },
        ],
        guides: [],
        format: "price",
        bounded: false,
      };
    }
    case "BB": {
      const bb = bollinger(candles, p[0], p[1]);
      return {
        lines: [
          line("upper", bb.upper, cfg.color, 1),
          { ...line("middle", bb.middle, cfg.color, 1), dashed: true },
          line("lower", bb.lower, cfg.color, 1),
        ],
        guides: [],
        format: "price",
        bounded: false,
      };
    }
    case "RSI":
      return {
        lines: [line("v", rsi(candles, p[0]), cfg.color, 1)],
        guides: [
          { price: 70, dashed: true },
          { price: 30, dashed: true },
        ],
        format: "percent",
        bounded: true,
      };
    case "MACD": {
      const m = macd(candles, p[0], p[1], p[2]);
      return {
        lines: [
          {
            key: "hist",
            type: "hist",
            color: COLORS.histUp,
            width: 1,
            values: m.hist,
            colorAt: (v) => (v >= 0 ? COLORS.histUp : COLORS.histDown),
          },
          line("macd", m.macd, cfg.color, 1),
          line("signal", m.signal, COLORS.amber, 1),
        ],
        guides: [{ price: 0, dashed: false }],
        format: "price",
        bounded: false,
      };
    }
    case "STOCH": {
      const s = stochastic(candles, p[0], p[1], p[2]);
      return {
        lines: [line("k", s.k, cfg.color, 1), line("d", s.d, COLORS.amber, 1)],
        guides: [
          { price: 80, dashed: true },
          { price: 20, dashed: true },
        ],
        format: "percent",
        bounded: true,
      };
    }
    case "ATR":
      return { lines: [line("v", atr(candles, p[0]), cfg.color, 1)], guides: [], format: "price", bounded: false };
  }
}

// ---------- persistence ----------

const STORAGE_KEY = "tradeyou.chart.v1";

export interface ChartPrefs {
  timeframe: Granularity;
  indicators: IndicatorConfig[];
}

const DEFAULT_PREFS: ChartPrefs = { timeframe: DEFAULT_TIMEFRAME, indicators: DEFAULT_INDICATORS };

function validConfig(v: unknown): v is IndicatorConfig {
  if (!v || typeof v !== "object") return false;
  const c = v as Record<string, unknown>;
  if (typeof c.id !== "string" || typeof c.color !== "string" || typeof c.visible !== "boolean") return false;
  if (typeof c.kind !== "string" || !(c.kind in KIND_META)) return false;
  const meta = KIND_META[c.kind as IndicatorKind];
  return (
    Array.isArray(c.params) &&
    c.params.length === meta.params.length &&
    c.params.every((n, i) => typeof n === "number" && n >= meta.params[i].min && n <= meta.params[i].max)
  );
}

export function loadPrefs(): ChartPrefs {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<ChartPrefs>;
    const timeframe = TIMEFRAMES.includes(parsed.timeframe as Granularity)
      ? (parsed.timeframe as Granularity)
      : DEFAULT_TIMEFRAME;
    const indicators = Array.isArray(parsed.indicators)
      ? parsed.indicators.filter(validConfig)
      : DEFAULT_INDICATORS;
    return { timeframe, indicators };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function savePrefs(prefs: ChartPrefs): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Storage unavailable (private mode, quota) — preferences just won't persist.
  }
}
