// Imperative wrapper around a lightweight-charts instance. React components
// own one controller per mounted chart and feed it data through effects.

import {
  CandlestickSeries,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  TickMarkType,
  createChart,
  type AutoscaleInfo,
  type CandlestickData,
  type HistogramData,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type LineData,
  type MouseEventParams,
  type PriceFormat,
  type Time,
  type UTCTimestamp,
  type WhitespaceData,
} from "lightweight-charts";
import type { Candle, Granularity, IndicatorConfig, Tick, Trade } from "@/lib/types";
import { DEFAULT_INSTRUMENT, formatLots, formatPrice, getInstrument, type Instrument } from "@/lib/instruments";
import {
  COLORS,
  LOWER_PANE_HEIGHT,
  bucketStart,
  computeIndicator,
  indicatorLabel,
  isLower,
  type IndicatorSpec,
  type LineSpec,
} from "./model";
import type { LegendItem, LegendValue, Store } from "./store";
import { ZonesPrimitive } from "./zones";

type IndicatorSeries = ISeriesApi<"Line"> | ISeriesApi<"Histogram">;

interface BuiltIndicator {
  cfg: IndicatorConfig;
  spec: IndicatorSpec;
  series: IndicatorSeries[]; // parallel to spec.lines
  paneIndex: number;
  zones: ZonesPrimitive | null;
}

const ts = (t: number) => t as UTCTimestamp;

export type BulkLineKind = "sl" | "tp";

/** Draggable SL/TP lines that apply to a group of positions (null price = no line). */
export interface BulkLines {
  sl: number | null;
  tp: number | null;
  slTitle: string;
  tpTitle: string;
}

/** Pixels from a line within which it can be grabbed. */
const GRAB_PX = 6;

function pointAt(line: LineSpec, time: number, i: number): LineData | HistogramData | WhitespaceData {
  const v = line.values[i];
  if (v === undefined) return { time: ts(time) };
  if (line.colorAt) return { time: ts(time), value: v, color: line.colorAt(v) };
  return { time: ts(time), value: v };
}

const BOUNDED: () => AutoscaleInfo = () => ({ priceRange: { minValue: 0, maxValue: 100 } });

// Time labels in the viewer's local time zone.
const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", opts);
const FMT_TIME = fmt({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const FMT_DAY = fmt({ day: "numeric", month: "short" });
const FMT_MONTH = fmt({ month: "short" });
const FMT_YEAR = fmt({ year: "numeric" });
const FMT_FULL = fmt({ weekday: "short", day: "numeric", month: "short", year: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const FMT_FULL_DAY = fmt({ weekday: "short", day: "numeric", month: "short", year: "2-digit" });
const toDate = (t: Time) => new Date((t as number) * 1000);

export class ChartController {
  private chart: IChartApi;
  private candles: ISeriesApi<"Candlestick">;
  private data: Candle[] = [];
  private granularity: Granularity = "H1";
  private inst: Instrument = getInstrument(DEFAULT_INSTRUMENT);
  private configs: IndicatorConfig[] = [];
  private built: BuiltIndicator[] = [];
  private tradeLines: IPriceLine[] = [];
  private trades: Trade[] = [];
  private hoverIndex: number | null = null;
  private raf = 0;
  private resizeObserver: ResizeObserver;
  private bulk: BulkLines | null = null;
  private bulkLines: Partial<Record<BulkLineKind, IPriceLine>> = {};
  private hoverLine: BulkLineKind | null = null;
  private dragging: BulkLineKind | null = null;
  /** Called while a bulk SL/TP line is dragged, with the new (rounded) price. */
  onBulkDrag: ((kind: BulkLineKind, price: number) => void) | null = null;

  constructor(
    private container: HTMLElement,
    private legend: Store<LegendItem[]>,
  ) {
    const mono =
      getComputedStyle(document.documentElement).getPropertyValue("--font-jetbrains-mono").trim() ||
      "ui-monospace, monospace";

    this.chart = createChart(container, {
      autoSize: true,
      layout: {
        background: { color: COLORS.bg },
        textColor: COLORS.faint,
        fontSize: 11,
        fontFamily: mono,
        panes: { separatorColor: COLORS.border, separatorHoverColor: "rgba(91, 140, 255, 0.18)", enableResize: false },
      },
      grid: {
        vertLines: { color: COLORS.grid },
        horzLines: { color: COLORS.grid },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: COLORS.faint, style: LineStyle.Dashed, width: 1, labelBackgroundColor: COLORS.surface2 },
        horzLine: { color: COLORS.faint, style: LineStyle.Dashed, width: 1, labelBackgroundColor: COLORS.surface2 },
      },
      rightPriceScale: { borderColor: COLORS.border, scaleMargins: { top: 0.12, bottom: 0.08 } },
      timeScale: {
        borderColor: COLORS.border,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 6,
        tickMarkFormatter: (time: Time, type: TickMarkType) => {
          const d = toDate(time);
          switch (type) {
            case TickMarkType.Year:
              return FMT_YEAR.format(d);
            case TickMarkType.Month:
              return FMT_MONTH.format(d);
            case TickMarkType.DayOfMonth:
              return FMT_DAY.format(d);
            default:
              return FMT_TIME.format(d);
          }
        },
      },
      localization: {
        locale: "en-US",
        timeFormatter: (time: Time) => (this.granularity === "D" ? FMT_FULL_DAY : FMT_FULL).format(toDate(time)),
      },
    });

    this.candles = this.chart.addSeries(CandlestickSeries, {
      upColor: COLORS.up,
      downColor: COLORS.down,
      borderVisible: false,
      wickUpColor: COLORS.up,
      wickDownColor: COLORS.down,
      priceFormat: this.priceFormat(),
    });

    this.chart.subscribeCrosshairMove(this.onCrosshairMove);
    this.resizeObserver = new ResizeObserver(() => this.publishSoon());
    this.resizeObserver.observe(container);

    container.addEventListener("pointermove", this.onPointerMove);
    container.addEventListener("pointerdown", this.onPointerDown, { capture: true });
    container.addEventListener("pointerup", this.onPointerUp);
    container.addEventListener("pointercancel", this.onPointerUp);
    container.addEventListener("pointerleave", this.onPointerLeave);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.container.removeEventListener("pointermove", this.onPointerMove);
    this.container.removeEventListener("pointerdown", this.onPointerDown, { capture: true });
    this.container.removeEventListener("pointerup", this.onPointerUp);
    this.container.removeEventListener("pointercancel", this.onPointerUp);
    this.container.removeEventListener("pointerleave", this.onPointerLeave);
    this.resizeObserver.disconnect();
    this.chart.unsubscribeCrosshairMove(this.onCrosshairMove);
    this.chart.remove();
  }

  // ---------- inputs ----------

  setInstrument(inst: Instrument) {
    if (inst.name === this.inst.name) return;
    this.inst = inst;
    this.candles.applyOptions({ priceFormat: this.priceFormat() });
    this.rebuildIndicators();
    this.renderTrades();
  }

  /** Replace the whole dataset (new instrument/timeframe, or null while loading). */
  setCandles(candles: Candle[] | null, granularity: Granularity) {
    this.granularity = granularity;
    this.data = candles ? candles.slice() : [];
    this.hoverIndex = null;
    this.candles.setData(this.data.map(toBar));
    for (const b of this.built) {
      b.spec = computeIndicator(b.cfg, this.data);
      b.spec.lines.forEach((line, li) => b.series[li].setData(this.data.map((c, i) => pointAt(line, c.time, i))));
      b.zones?.setZones(b.spec.zones ?? []);
    }
    const n = this.data.length;
    if (n > 0) this.chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - 160), to: n + 6 });
    this.publish();
  }

  setIndicators(configs: IndicatorConfig[]) {
    this.configs = configs;
    this.rebuildIndicators();
  }

  setTrades(trades: Trade[]) {
    this.trades = trades;
    this.renderTrades();
  }

  /** Show (or with null, hide) the draggable SL/TP lines for editing a group of positions. */
  setBulkLines(bulk: BulkLines | null) {
    const wasActive = this.bulk !== null;
    this.bulk = bulk;
    for (const kind of ["sl", "tp"] as const) {
      const price = bulk?.[kind] ?? null;
      const line = this.bulkLines[kind];
      if (price === null) {
        if (line) this.candles.removePriceLine(line);
        delete this.bulkLines[kind];
        continue;
      }
      const opts = {
        price,
        color: kind === "sl" ? COLORS.down : COLORS.up,
        lineWidth: 2 as const,
        lineStyle: LineStyle.Solid,
        axisLabelVisible: true,
        title: kind === "sl" ? bulk!.slTitle : bulk!.tpTitle,
      };
      if (line) line.applyOptions(opts);
      else this.bulkLines[kind] = this.candles.createPriceLine(opts);
    }
    if (!bulk) this.setHover(null);
    // Individual SL/TP lines are hidden while editing the group, so only the draggable ones show.
    if (wasActive !== (bulk !== null)) this.renderTrades();
  }

  /** Fold a live tick into the current candle (mid price). */
  applyTick(tick: Tick) {
    const n = this.data.length;
    if (n === 0 || tick.instrument !== this.inst.name) return;
    const mid = (tick.bid + tick.ask) / 2;
    const bucket = bucketStart(tick.time, this.granularity);
    const last = this.data[n - 1];
    let bar: Candle;
    if (bucket < last.time) return;
    if (bucket === last.time) {
      bar = { ...last, high: Math.max(last.high, mid), low: Math.min(last.low, mid), close: mid };
      this.data[n - 1] = bar;
    } else {
      bar = { time: bucket, open: mid, high: mid, low: mid, close: mid, complete: false };
      this.data.push(bar);
    }
    this.candles.update(toBar(bar));
    const i = this.data.length - 1;
    for (const b of this.built) {
      b.spec = computeIndicator(b.cfg, this.data);
      b.spec.lines.forEach((line, li) => b.series[li].update(pointAt(line, bar.time, i)));
      b.zones?.setZones(b.spec.zones ?? []);
    }
    if (this.hoverIndex === null) this.publish();
  }

  // ---------- internals ----------

  private priceFormat(): PriceFormat {
    const inst = this.inst;
    const decimals = inst.name === "XAU_USD" ? 2 : inst.precision;
    return { type: "custom", minMove: Math.pow(10, -decimals), formatter: (p: number) => formatPrice(inst, p) };
  }

  private valueFormat(spec: IndicatorSpec): PriceFormat {
    if (spec.format === "percent") return { type: "price", precision: 1, minMove: 0.1 };
    return this.priceFormat();
  }

  private formatValue(spec: IndicatorSpec, v: number | undefined): string {
    if (v === undefined) return "—";
    if (spec.format === "percent") return v.toFixed(1);
    return formatPrice(this.inst, v);
  }

  private rebuildIndicators() {
    for (const b of this.built) {
      for (const s of b.series) this.chart.removeSeries(s);
      if (b.zones) this.candles.detachPrimitive(b.zones);
    }
    this.built = [];
    let nextPane = 1;
    for (const cfg of this.configs) {
      if (!cfg.visible) continue;
      const spec = computeIndicator(cfg, this.data);
      const paneIndex = isLower(cfg) ? nextPane++ : 0;
      const priceFormat = this.valueFormat(spec);
      const series = spec.lines.map((line) => {
        const common = {
          priceFormat,
          lastValueVisible: paneIndex > 0,
          priceLineVisible: false,
          autoscaleInfoProvider: spec.bounded ? BOUNDED : undefined,
        };
        const s: IndicatorSeries =
          line.type === "hist"
            ? this.chart.addSeries(HistogramSeries, { ...common, color: line.color }, paneIndex)
            : this.chart.addSeries(
                LineSeries,
                {
                  ...common,
                  color: line.color,
                  lineWidth: line.width,
                  lineStyle: line.dashed ? LineStyle.Dashed : LineStyle.Solid,
                  crosshairMarkerVisible: false,
                },
                paneIndex,
              );
        s.setData(this.data.map((c, i) => pointAt(line, c.time, i)));
        return s;
      });
      for (const g of spec.guides) {
        series[0].createPriceLine({
          price: g.price,
          color: g.dashed ? "rgba(139, 147, 161, 0.45)" : "rgba(139, 147, 161, 0.3)",
          lineWidth: 1,
          lineStyle: g.dashed ? LineStyle.Dashed : LineStyle.Solid,
          axisLabelVisible: false,
          title: "",
        });
      }
      let zones: ZonesPrimitive | null = null;
      if (spec.zones) {
        zones = new ZonesPrimitive();
        this.candles.attachPrimitive(zones);
        zones.setZones(spec.zones);
      }
      this.built.push({ cfg, spec, series, paneIndex, zones });
    }
    const panes = this.chart.panes();
    for (let i = 1; i < panes.length; i++) panes[i].setHeight(LOWER_PANE_HEIGHT);
    this.publishSoon();
  }

  private renderTrades() {
    for (const l of this.tradeLines) this.candles.removePriceLine(l);
    this.tradeLines = [];
    for (const t of this.trades) {
      if (t.instrument !== this.inst.name) continue;
      const side = t.units > 0 ? "Buy" : "Sell";
      this.tradeLines.push(
        this.candles.createPriceLine({
          price: t.price,
          color: "rgba(139, 147, 161, 0.7)",
          lineWidth: 1,
          lineStyle: LineStyle.Solid,
          axisLabelVisible: true,
          axisLabelColor: COLORS.surface2,
          axisLabelTextColor: COLORS.text,
          title: `${side} ${formatLots(Math.abs(t.units) / this.inst.unitsPerLot)}`,
        }),
      );
      if (this.bulk) continue;
      if (t.stopLoss !== undefined) {
        this.tradeLines.push(
          this.candles.createPriceLine({
            price: t.stopLoss,
            color: COLORS.down,
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: "SL",
          }),
        );
      }
      if (t.takeProfit !== undefined) {
        this.tradeLines.push(
          this.candles.createPriceLine({
            price: t.takeProfit,
            color: COLORS.up,
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: "TP",
          }),
        );
      }
    }
  }

  // ---------- dragging bulk SL/TP lines ----------

  private localY(e: PointerEvent): number {
    return e.clientY - this.container.getBoundingClientRect().top;
  }

  private lineNear(y: number): BulkLineKind | null {
    if (!this.bulk) return null;
    let best: BulkLineKind | null = null;
    let bestDist = GRAB_PX + 1;
    for (const kind of ["sl", "tp"] as const) {
      const price = this.bulk[kind];
      if (price === null) continue;
      const coord = this.candles.priceToCoordinate(price);
      if (coord === null) continue;
      const d = Math.abs(coord - y);
      if (d < bestDist) {
        best = kind;
        bestDist = d;
      }
    }
    return best;
  }

  /** While a line is under the pointer, the chart must not pan or zoom, so the drag moves the line. */
  private setHover(kind: BulkLineKind | null) {
    if (kind === this.hoverLine) return;
    this.hoverLine = kind;
    this.container.style.cursor = kind ? "ns-resize" : "";
    this.chart.applyOptions({ handleScroll: kind === null, handleScale: kind === null });
  }

  private roundPrice(p: number): number {
    const decimals = this.inst.name === "XAU_USD" ? 2 : this.inst.precision;
    return Number(p.toFixed(decimals));
  }

  private onPointerMove = (e: PointerEvent) => {
    const y = this.localY(e);
    if (this.dragging) {
      const raw = this.candles.coordinateToPrice(y);
      if (raw === null || raw <= 0) return;
      const price = this.roundPrice(raw);
      this.bulkLines[this.dragging]?.applyOptions({ price });
      this.onBulkDrag?.(this.dragging, price);
      return;
    }
    this.setHover(this.lineNear(y));
  };

  private onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const kind = this.lineNear(this.localY(e));
    if (!kind) return;
    this.setHover(kind);
    this.dragging = kind;
    this.container.setPointerCapture(e.pointerId);
    e.preventDefault();
    e.stopPropagation();
  };

  private onPointerUp = (e: PointerEvent) => {
    if (!this.dragging) return;
    this.dragging = null;
    if (this.container.hasPointerCapture(e.pointerId)) this.container.releasePointerCapture(e.pointerId);
    this.setHover(this.lineNear(this.localY(e)));
  };

  private onPointerLeave = () => {
    if (!this.dragging) this.setHover(null);
  };

  private onCrosshairMove = (param: MouseEventParams<Time>) => {
    const n = this.data.length;
    const next =
      param.point && param.logical !== undefined && n > 0
        ? Math.min(n - 1, Math.max(0, Math.round(param.logical)))
        : null;
    if (next === this.hoverIndex) return;
    this.hoverIndex = next;
    this.publish();
  };

  /** Publish after the chart has laid out (pane heights are known). */
  private publishSoon() {
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => this.publish());
  }

  private paneTops(): number[] {
    const tops: number[] = [];
    let y = 0;
    for (const pane of this.chart.panes()) {
      tops.push(y);
      y += pane.getHeight() + 1; // 1px separator
    }
    return tops;
  }

  private publish() {
    const index = this.hoverIndex ?? this.data.length - 1;
    const tops = this.paneTops();
    const items: LegendItem[] = this.configs.map((cfg) => {
      const b = this.built.find((x) => x.cfg.id === cfg.id);
      let values: LegendValue[] = [];
      if (b && index >= 0) {
        values = b.spec.lines
          .filter((l) => l.type === "line")
          .map((l) => ({ text: this.formatValue(b.spec, l.values[index]), color: l.color }));
        const hist = b.spec.lines.find((l) => l.type === "hist");
        const hv = hist?.values[index];
        if (hist && hv !== undefined) values.push({ text: this.formatValue(b.spec, hv), color: hist.colorAt?.(hv) ?? hist.color });
        if (b.spec.summary) values.push(...b.spec.summary);
      }
      return {
        id: cfg.id,
        label: indicatorLabel(cfg),
        color: cfg.color,
        visible: cfg.visible,
        lower: isLower(cfg),
        values,
        top: b && b.paneIndex > 0 ? (tops[b.paneIndex] ?? null) : null,
      };
    });
    this.legend.set(items);
  }
}

function toBar(c: Candle): CandlestickData {
  return { time: ts(c.time), open: c.open, high: c.high, low: c.low, close: c.close };
}
