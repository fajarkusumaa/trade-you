// Series primitive that shades price zones (fair value gaps) behind the candles.
// Lightweight Charts has no rectangle API, so zones are drawn on the pane canvas.

import type {
  IChartApi,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  Logical,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from "lightweight-charts";
import type { Zone } from "./model";

type DrawTarget = Parameters<IPrimitivePaneRenderer["draw"]>[0];

export class ZonesPrimitive implements ISeriesPrimitive<Time> {
  private zones: Zone[] = [];
  private chart: IChartApi | null = null;
  private series: ISeriesApi<SeriesType> | null = null;
  private requestUpdate: (() => void) | null = null;

  private readonly renderer: IPrimitivePaneRenderer = {
    draw: (target) => this.draw(target),
  };
  private readonly view: IPrimitivePaneView = {
    zOrder: () => "bottom",
    renderer: () => this.renderer,
  };

  attached({ chart, series, requestUpdate }: SeriesAttachedParameter<Time>) {
    this.chart = chart as IChartApi;
    this.series = series;
    this.requestUpdate = requestUpdate;
  }

  detached() {
    this.chart = null;
    this.series = null;
    this.requestUpdate = null;
  }

  setZones(zones: Zone[]) {
    this.zones = zones;
    this.requestUpdate?.();
  }

  paneViews() {
    return [this.view];
  }

  private draw(target: DrawTarget) {
    const chart = this.chart;
    const series = this.series;
    if (!chart || !series || this.zones.length === 0) return;
    const timeScale = chart.timeScale();
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      for (const z of this.zones) {
        const x1 = timeScale.logicalToCoordinate(z.from as Logical);
        const x2 = z.to === null ? mediaSize.width : timeScale.logicalToCoordinate(z.to as Logical);
        const y1 = series.priceToCoordinate(z.top);
        const y2 = series.priceToCoordinate(z.bottom);
        if (x1 === null || x2 === null || y1 === null || y2 === null) continue;
        const left = Math.max(0, Math.min(x1, x2));
        const right = Math.min(mediaSize.width, Math.max(x1, x2));
        if (right <= left) continue;
        const top = Math.min(y1, y2);
        const height = Math.max(1, Math.abs(y2 - y1));
        ctx.fillStyle = z.fill;
        ctx.fillRect(left, top, right - left, height);
        ctx.strokeStyle = z.border;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(left, Math.round(top) + 0.5);
        ctx.lineTo(right, Math.round(top) + 0.5);
        ctx.moveTo(left, Math.round(top + height) - 0.5);
        ctx.lineTo(right, Math.round(top + height) - 0.5);
        ctx.stroke();
      }
    });
  }
}
