// 일봉 캔들 + 거래량 + 가격 가로선 차트. 공개 메인과 비공개 터미널에서 씁니다(lightweight-charts).
//
// 색은 globals.css 의 변수를 읽습니다. 새 색을 만들지 않습니다. 상승 빨강·하락 파랑(국내 관례).
// 다크 모드로 바뀌면 다시 그립니다.
"use client";

import { useEffect, useRef } from "react";
import {
  CandlestickSeries, HistogramSeries, LineSeries, LineStyle, createChart, createSeriesMarkers,
  type IChartApi, type IPrimitivePaneRenderer, type ISeriesApi, type ISeriesPrimitive, type SeriesAttachedParameter, type SeriesMarker, type Time,
} from "lightweight-charts";

export type Candle = { time: string; open: number; high: number; low: number; close: number; volume: number };
/** buy·target 은 상승색, sell·stop 은 하락색. 손절·목표는 점선입니다. */
export type PriceLine = { price: number; label: string; kind: "buy" | "sell" | "stop" | "target" };
export type DayMark = { time: string; label: string; kind: "buy" | "sell" | "pick" };
/** 이동평균 같은 보조선. main 은 강조색, 나머지는 흐린 글자색입니다 */
export type Overlay = { label: string; main: boolean; points: { time: string; value: number }[] };
/** 규칙상 보유 구간. 그 기간 봉의 고가~저가를 박스로 묶습니다. up·down 은 결과 색, flat 은 아직 모름 */
export type HoldSpan = { from: string; to: string; tone: "up" | "down" | "flat" };

/** 차트 상자 기준으로 읽습니다. 비공개 화면은 `.term` 범위에서 색 변수를 덮어씁니다. */
function cssVar(el: HTMLElement, name: string): string {
  return getComputedStyle(el).getPropertyValue(name).trim();
}

/** "#rrggbb" 를 투명도 있는 색으로. 거래량 막대와 보유 구간 박스를 흐리게 칠할 때 씁니다. */
function alpha(hex: string, a: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1]!, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

/** 보유 구간 박스. 봉 뒤(bottom)에 그려 캔들을 가리지 않습니다. 확대·이동하면 라이브러리가 다시 그립니다. */
class SpanBox implements ISeriesPrimitive<Time> {
  private p: SeriesAttachedParameter<Time> | null = null;
  constructor(private readonly s: HoldSpan, private readonly hi: number, private readonly lo: number,
    private readonly color: string) {}
  attached(p: SeriesAttachedParameter<Time>) { this.p = p; }
  detached() { this.p = null; }
  paneViews() {
    const renderer: IPrimitivePaneRenderer = {
      draw: (target) => {
        const p = this.p;
        if (!p) return;
        const ts = p.chart.timeScale();
        const series = p.series as ISeriesApi<"Candlestick">;
        const x1 = ts.timeToCoordinate(this.s.from as Time), x2 = ts.timeToCoordinate(this.s.to as Time);
        const y1 = series.priceToCoordinate(this.hi), y2 = series.priceToCoordinate(this.lo);
        if (x1 === null || x2 === null || y1 === null || y2 === null) return;
        const half = ts.options().barSpacing / 2;
        target.useBitmapCoordinateSpace(({ context: ctx, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
          const x = Math.round((x1 - half) * hr), w = Math.round((x2 - x1 + half * 2) * hr);
          const y = Math.round((y1 - 6) * vr), h = Math.round((y2 - y1 + 12) * vr);
          ctx.fillStyle = alpha(this.color, 0.1);
          ctx.fillRect(x, y, w, h);
          ctx.strokeStyle = alpha(this.color, 0.7);
          ctx.lineWidth = Math.max(1, Math.round(hr));
          ctx.setLineDash([4 * hr, 3 * hr]);
          ctx.strokeRect(x, y, w, h);
          ctx.setLineDash([]);
        });
      },
    };
    return [{ zOrder: () => "bottom" as const, renderer: () => renderer }];
  }
}

export function PriceChart({ candles, lines = [], marks = [], spans = [], overlays = [], usd = false, height = 320 }: {
  candles: readonly Candle[]; lines?: readonly PriceLine[]; marks?: readonly DayMark[]; spans?: readonly HoldSpan[];
  overlays?: readonly Overlay[];
  /** 달러 가격이면 소수 둘째 자리까지 보입니다 */
  usd?: boolean; height?: number;
}) {
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = box.current;
    if (!el || candles.length === 0) return;
    let chart: IChartApi | null = null;

    const draw = () => {
      chart?.remove();
      const c = {
        up: cssVar(el, "--up"), down: cssVar(el, "--down"), text: cssVar(el, "--text-muted"),
        border: cssVar(el, "--border"), accent: cssVar(el, "--accent"),
      };
      chart = createChart(el, {
        height,
        autoSize: true,
        layout: { background: { color: "transparent" }, textColor: c.text, fontFamily: "inherit", attributionLogo: false },
        grid: { vertLines: { visible: false }, horzLines: { color: c.border } },
        rightPriceScale: { borderVisible: false },
        // 맨 오른쪽 봉의 표시 글자가 잘리지 않게 빈 칸을 둡니다.
        timeScale: { borderVisible: false, rightOffset: 4 },
        crosshair: { horzLine: { labelBackgroundColor: c.text }, vertLine: { labelBackgroundColor: c.text } },
        localization: { locale: "ko-KR", priceFormatter: (p: number) => usd ? p.toFixed(2) : Math.round(p).toLocaleString("ko-KR") },
      });
      const price = chart.addSeries(CandlestickSeries, {
        upColor: c.up, downColor: c.down, borderUpColor: c.up, borderDownColor: c.down, wickUpColor: c.up, wickDownColor: c.down,
        priceLineVisible: false,
        // 목표·손절선이 화면 밖으로 나가지 않게 가격 범위에 선 값을 넣습니다.
        autoscaleInfoProvider: (base: () => { priceRange: { minValue: number; maxValue: number } } | null) => {
          const r = base();
          if (!r || lines.length === 0) return r;
          const ps = lines.map((l) => l.price);
          return { ...r, priceRange: { minValue: Math.min(r.priceRange.minValue, ...ps), maxValue: Math.max(r.priceRange.maxValue, ...ps) } };
        },
      });
      price.setData(candles.map((k) => ({ time: k.time as Time, open: k.open, high: k.high, low: k.low, close: k.close })));
      price.priceScale().applyOptions({ scaleMargins: { top: 0.08, bottom: 0.26 } });

      const vol = chart.addSeries(HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
      vol.priceScale().applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
      vol.setData(candles.map((k) => ({ time: k.time as Time, value: k.volume, color: alpha(k.close >= k.open ? c.up : c.down, 0.35) })));

      for (const l of lines) {
        const rising = l.kind === "buy" || l.kind === "target";
        price.createPriceLine({
          price: l.price, title: l.label, color: rising ? c.up : c.down, lineWidth: 1,
          lineStyle: l.kind === "stop" || l.kind === "target" ? LineStyle.Dashed : LineStyle.Solid,
          axisLabelVisible: true,
        });
      }

      const markers: SeriesMarker<Time>[] = marks
        .filter((m) => candles.some((k) => k.time === m.time))
        .map((m) => ({
          time: m.time as Time, text: m.label,
          position: m.kind === "sell" ? "aboveBar" : "belowBar",
          shape: m.kind === "sell" ? "arrowDown" : m.kind === "buy" ? "arrowUp" : "circle",
          color: m.kind === "sell" ? c.down : m.kind === "buy" ? c.up : c.accent,
        }));
      createSeriesMarkers(price, markers);

      for (const o of overlays) {
        const line = chart.addSeries(LineSeries, {
          color: o.main ? c.accent : c.text, lineWidth: o.main ? 2 : 1, title: o.label,
          priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
        });
        line.setData(o.points.map((p) => ({ time: p.time as Time, value: p.value })));
      }

      for (const sp of spans) {
        const inSpan = candles.filter((k) => k.time >= sp.from && k.time <= sp.to);
        if (inSpan.length === 0) continue;
        const color = sp.tone === "up" ? c.up : sp.tone === "down" ? c.down : c.text;
        price.attachPrimitive(new SpanBox(sp, Math.max(...inSpan.map((k) => k.high)), Math.min(...inSpan.map((k) => k.low)), color));
      }
      chart.timeScale().fitContent();
    };

    draw();
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", draw);
    return () => {
      mq.removeEventListener("change", draw);
      chart?.remove();
    };
  }, [candles, lines, marks, spans, overlays, usd, height]);

  return <div ref={box} className="chart" style={{ height }} />;
}
