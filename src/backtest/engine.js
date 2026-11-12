// Backtest van het scoringsmodel op historische dagcandles (fase 5).
//
// Wat dit WEL is: de echte Trendline-analyse + de echte signaal-engine (zelfde code als live),
// per dag losgelaten op candles die op dat moment al bekend waren (geen vooruitkijken).
// Wat het NIET is: een voorspelling van de toekomst. Er is bewust geen sentiment (niet historisch
// beschikbaar) en geen Sentinel-risico (marktkap/volume/events van toen zijn niet beschikbaar);
// en enkel het 1d-timeframe. Het live model ziet dus meer dan deze test.
//
// Twee uitkomsten:
//  1. Trefkans per adviestype (zelfde definities als live), op een deelsteekproef (`sampleEvery`
//     dagen) zodat overlappende vensters het aantal waarnemingen niet kunstmatig opblazen.
//  2. Een simpele long-only strategie (koop bij KOPEN OVERWEGEN, uit bij stop/doel/VERMIJDEN/max.
//     houdduur, met kosten) naast gewoon kopen en houden.
import { analyzeTimeframe, combineTimeframes } from '../analysis/technical.js';
import { buildSignals } from '../scoring/engine.js';
import { buildTrackRecord, overallVerdict } from '../accuracy/stats.js';
import { confidenceLevel } from '../scoring/engine.js';

export const DEFAULTS = Object.freeze({
  warmup: 200, // candles nodig voor EMA200
  window: 300, // zoveel candles ziet de analyse per dag (zoals live)
  maxHoldDays: 7,
  feePct: 0.1, // per kant (Binance spot ≈ 0,1 %)
  slippagePct: 0.05, // per kant
  sampleEvery: 7, // dagen tussen waarnemingen voor de trefkans
});

const round = (v, d = 2) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);

/** Het advies van het live model voor één dag, enkel op basis van dagcandles tot en met `candles.at(-1)`. */
export function signalAt(symbol, candles, scoring) {
  const a = analyzeTimeframe(candles, '1d');
  const combined = combineTimeframes({ '1d': a });
  if (!combined) return null;
  const results = {
    trendline: {
      coins: { [symbol]: { score: combined.score, confidence: combined.confidence, pros: combined.pros, cons: combined.cons, warnings: combined.warnings } },
      meta: {
        levels: {
          [symbol]: {
            tf: '1d',
            price: a.price,
            atr: a.indicators.atr,
            support: a.levels.support.slice(0, 2).map((l) => l.price),
            resistance: a.levels.resistance.slice(0, 2).map((l) => l.price),
          },
        },
      },
    },
  };
  const [signal] = buildSignals({ results, weights: { trendline: 1 }, coinsConfig: [{ symbol }], scoring });
  return signal ?? null;
}

/** Maximale daling (%) van de piek in een equity-reeks. */
function maxDrawdown(equity) {
  let peak = -Infinity;
  let dd = 0;
  for (const e of equity) {
    peak = Math.max(peak, e);
    dd = Math.min(dd, (e - peak) / peak);
  }
  return dd * 100;
}

/**
 * @param {{symbol:string, meme?:boolean, candles:{time:number,open:number,high:number,low:number,close:number}[]}} coin  dagcandles oud → nieuw
 */
export function backtestCoin(coin, scoring, options = {}) {
  const o = { ...DEFAULTS, ...options };
  const { symbol, candles } = coin;
  const n = candles.length;
  if (n < o.warmup + 10) return { symbol, skipped: `te weinig candles (${n})` };

  const cost = (o.feePct + o.slippagePct) / 100; // per kant
  const rows = []; // voor de trefkans
  const trades = [];
  let equity = 1;
  const stratEquity = [];
  let pos = null; // { i, entry, stop, target, equityAtEntry }
  let inMarketDays = 0;

  const startIdx = o.warmup;
  for (let i = startIdx; i < n; i++) {
    const c = candles[i];
    const signal = signalAt(symbol, candles.slice(Math.max(0, i - o.window + 1), i + 1), scoring);

    // ── Positie beheren (op de candle van vandaag, na de instap van een eerdere dag) ──
    if (pos && i > pos.i) {
      inMarketDays++;
      let exit = null;
      let reason = null;
      if (pos.stop != null && c.low <= pos.stop) {
        exit = Math.min(c.open, pos.stop); // gap onder de stop: slechtere prijs
        reason = 'stop';
      } else if (pos.target != null && c.high >= pos.target) {
        exit = Math.max(c.open, pos.target);
        reason = 'doel';
      } else if (signal?.advice === 'VERMIJDEN') {
        exit = c.close;
        reason = 'vermijden';
      } else if (i - pos.i >= o.maxHoldDays) {
        exit = c.close;
        reason = 'max. houdduur';
      }
      if (exit != null) {
        const ret = (exit * (1 - cost)) / pos.entry - 1;
        equity = pos.equityAtEntry * (1 + ret);
        trades.push({ coin: symbol, entryTime: candles[pos.i].time, exitTime: c.time, days: i - pos.i, returnPct: round(ret * 100), reason });
        pos = null;
      }
    }

    // ── Nieuwe instap op het slot van vandaag ──
    if (!pos && signal?.advice === 'KOPEN OVERWEGEN' && i < n - 1) {
      pos = {
        i,
        entry: c.close * (1 + cost),
        stop: signal.levels?.stop ?? null,
        target: signal.levels?.targets?.[0] ?? null,
        equityAtEntry: equity,
      };
    }

    stratEquity.push(pos && i > pos.i ? pos.equityAtEntry * ((c.close * (1 - cost)) / pos.entry) : equity);

    // ── Waarnemingen voor de trefkans (met `sampleEvery` tussenruimte) ──
    if (signal && (i - startIdx) % o.sampleEvery === 0) {
      for (const d of [1, 3, 7]) {
        if (i + d >= n) continue;
        rows.push({
          signalId: `${symbol}-${i}`,
          coin: symbol,
          advice: signal.advice,
          confidenceLevel: confidenceLevel(signal.confidence, scoring.confidenceLevels),
          meme: !!coin.meme,
          horizonH: d * 24,
          returnPct: ((candles[i + d].close - c.close) / c.close) * 100,
          trade: null,
        });
      }
    }
  }
  // Open positie aan het einde: tegen het laatste slot sluiten (met kosten).
  if (pos) {
    const last = candles[n - 1];
    const ret = (last.close * (1 - cost)) / pos.entry - 1;
    equity = pos.equityAtEntry * (1 + ret);
    trades.push({ coin: symbol, entryTime: candles[pos.i].time, exitTime: last.time, days: n - 1 - pos.i, returnPct: round(ret * 100), reason: 'einde test' });
    stratEquity[stratEquity.length - 1] = equity;
  }

  // Kopen en houden over dezelfde periode, met dezelfde kosten.
  const first = candles[startIdx];
  const lastC = candles[n - 1];
  const bhEquity = candles.slice(startIdx).map((x) => (x.close * (1 - cost)) / (first.close * (1 + cost)));
  const wins = trades.filter((t) => t.returnPct > 0).length;
  const days = n - startIdx;

  return {
    symbol,
    meme: !!coin.meme,
    from: first.time,
    to: lastC.time,
    days,
    trades: trades.length,
    winRatePct: trades.length ? round((wins / trades.length) * 100, 1) : null,
    avgTradeReturnPct: trades.length ? round(trades.reduce((s, t) => s + t.returnPct, 0) / trades.length) : null,
    strategyReturnPct: round((equity - 1) * 100),
    strategyMaxDrawdownPct: round(maxDrawdown(stratEquity)),
    buyHoldReturnPct: round((bhEquity.at(-1) - 1) * 100),
    buyHoldMaxDrawdownPct: round(maxDrawdown(bhEquity)),
    timeInMarketPct: round((inMarketDays / days) * 100, 1),
    tradeList: trades,
    rows,
  };
}

/** @param {{symbol:string, meme?:boolean, candles:object[]}[]} coins */
export function runBacktest(coins, scoring, options = {}) {
  const o = { ...DEFAULTS, ...options };
  const results = coins.map((c) => backtestCoin(c, scoring, o));
  const done = results.filter((r) => !r.skipped);
  const rows = done.flatMap((r) => r.rows);
  const mean = (f) => (done.length ? done.reduce((s, r) => s + f(r), 0) / done.length : null);
  const allTrades = done.flatMap((r) => r.tradeList);

  const record = buildTrackRecord(rows, scoring.accuracy);
  const strat = mean((r) => r.strategyReturnPct);
  const bh = mean((r) => r.buyHoldReturnPct);

  const summary = {
    coins: done.length,
    trades: allTrades.length,
    winRatePct: allTrades.length ? round((allTrades.filter((t) => t.returnPct > 0).length / allTrades.length) * 100, 1) : null,
    avgTradeReturnPct: allTrades.length ? round(allTrades.reduce((s, t) => s + t.returnPct, 0) / allTrades.length) : null,
    avgStrategyReturnPct: round(strat),
    avgBuyHoldReturnPct: round(bh),
    avgStrategyMaxDrawdownPct: round(mean((r) => r.strategyMaxDrawdownPct)),
    avgBuyHoldMaxDrawdownPct: round(mean((r) => r.buyHoldMaxDrawdownPct)),
    avgTimeInMarketPct: round(mean((r) => r.timeInMarketPct), 1),
    beatsBuyHoldCoins: done.filter((r) => r.strategyReturnPct > r.buyHoldReturnPct).length,
  };
  summary.verdict = backtestVerdict(summary);

  return {
    params: o,
    period: done.length ? { from: Math.min(...done.map((r) => r.from)), to: Math.max(...done.map((r) => r.to)) } : null,
    summary,
    signalVerdict: overallVerdict(record, scoring.accuracy),
    record,
    coins: results.map(({ rows: _r, tradeList: _t, ...rest }) => rest),
    notes: [
      'Zonder sentiment en zonder Sentinel-risico (niet historisch beschikbaar), alleen het 1d-timeframe.',
      'De drempels in scoring.yaml zijn niet op deze data afgesteld; wie ze nu aanpast op dit resultaat, past ze aan op het verleden (overfitting).',
      'Kosten per kant: ' + `${o.feePct} % fee + ${o.slippagePct} % slippage. Geen belastingen.`,
    ],
  };
}

function backtestVerdict(s) {
  if (!s.coins) return { status: 'geen_data', text: 'Geen enkele munt had genoeg historische candles.' };
  if (!s.trades) return { status: 'geen_trades', text: 'Het model gaf in deze periode geen enkel koopsignaal: er valt niets te vergelijken.' };
  const diff = s.avgStrategyReturnPct - s.avgBuyHoldReturnPct;
  // Drawdowns zijn negatief: een lager (meer negatief) getal is een diepere daling.
  const risk = s.avgStrategyMaxDrawdownPct < s.avgBuyHoldMaxDrawdownPct ? 'met een diepere daling' : 'met een kleinere daling';
  const market = `Het model zat maar ${String(s.avgTimeInMarketPct).replace('.', ',')} % van de tijd in de markt; in een dalende markt wint contant geld al van houden.`;
  if (diff > 2)
    return { status: 'beter', text: `Gemiddeld ${diff.toFixed(1).replace('.', ',')} procentpunt beter dan kopen en houden (${risk}). ${market} Eén periode en één markt bewijst niets over de toekomst.` };
  if (diff < -2)
    return { status: 'slechter', text: `Gemiddeld ${Math.abs(diff).toFixed(1).replace('.', ',')} procentpunt slechter dan kopen en houden. Het model voegt in deze periode geen waarde toe (${risk}). ${market}` };
  return { status: 'gelijk', text: `Ongeveer gelijk aan kopen en houden (verschil ${diff.toFixed(1).replace('.', ',')} procentpunt, ${risk}). Niet aantoonbaar beter dan de markt zelf. ${market}` };
}
