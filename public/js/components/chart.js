// Grafiek met TradingView lightweight-charts (gratis, self-hosted via /vendor): candles, EMA's,
// steun/weerstand en markeringen waar het advies veranderde.
import { useEffect, useRef } from 'preact/hooks';
import { createChart, CrosshairMode, LineStyle } from 'lightweight-charts';
import { html } from '../lib.js';

export const EMA_COLORS = { 20: '#f5a524', 50: '#5bc0f0', 200: '#c792ea' };
const GOOD = '#3ecf8e';
const BAD = '#f26d6d';

export function CandleChart({ data, height = 340 }) {
  const box = useRef(null);

  useEffect(() => {
    const el = box.current;
    if (!el || !data?.candles?.length) return undefined;
    const chart = createChart(el, {
      width: el.clientWidth,
      height,
      layout: { background: { color: 'transparent' }, textColor: '#8d99c4', fontSize: 12 },
      grid: { vertLines: { color: '#1b2547' }, horzLines: { color: '#1b2547' } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: '#243058' },
      timeScale: { borderColor: '#243058', timeVisible: data.tf !== '1d', secondsVisible: false },
      localization: { locale: 'nl-BE' },
    });

    const candles = chart.addCandlestickSeries({
      upColor: GOOD, downColor: BAD, borderVisible: false, wickUpColor: GOOD, wickDownColor: BAD,
      priceFormat: { type: 'price', precision: precisionFor(data.candles.at(-1).close), minMove: minMoveFor(data.candles.at(-1).close) },
    });
    candles.setData(data.candles.map(({ time, open, high, low, close }) => ({ time, open, high, low, close })));

    for (const [period, points] of Object.entries(data.ema ?? {})) {
      if (!points.length) continue;
      const line = chart.addLineSeries({ color: EMA_COLORS[period], lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
      line.setData(points);
    }

    const level = (price, title, color) =>
      candles.createPriceLine({ price, color, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title });
    for (const p of data.levels?.support ?? []) level(p, 'steun', GOOD);
    for (const p of data.levels?.resistance ?? []) level(p, 'weerstand', BAD);

    if (data.markers?.length) {
      candles.setMarkers(
        [...data.markers]
          .sort((a, b) => a.time - b.time)
          .map((m) =>
            m.advice === 'KOPEN OVERWEGEN'
              ? { time: m.time, position: 'belowBar', color: GOOD, shape: 'arrowUp', text: 'kopen?' }
              : { time: m.time, position: 'aboveBar', color: BAD, shape: 'arrowDown', text: 'vermijden' },
          ),
      );
    }

    chart.timeScale().fitContent();
    const ro = new ResizeObserver(() => chart.applyOptions({ width: el.clientWidth }));
    ro.observe(el);
    return () => {
      ro.disconnect();
      chart.remove();
    };
  }, [data, height]);

  return html`<div ref=${box} class="chart" role="img" aria-label="Koersgrafiek met candles en voortschrijdende gemiddelden"></div>`;
}

function precisionFor(price) {
  if (price >= 100) return 2;
  if (price >= 1) return 3;
  return Math.min(8, Math.max(4, 3 - Math.floor(Math.log10(Math.max(price, 1e-9)))));
}
const minMoveFor = (price) => 1 / 10 ** precisionFor(price);
