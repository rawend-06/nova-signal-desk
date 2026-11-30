// Trendline — technische analyse en grafieken (fase 2).
// Per munt en per timeframe (1h/4h/1d): RSI(14), MACD(12,26,9), EMA 20/50/200, Bollinger, ATR,
// volume, trend, steun/weerstand en RSI-divergenties; daarna multi-timeframe-overeenstemming.
// De berekeningen staan als pure functies in src/analysis/. De candles komen uit de tabel
// `candles`, die Radar (fase 1) vult. Ontbreken ze, dan laat Trendline de munt weg (geen gokwerk).
// Fase 8: het geleerde model (context.model) kan het gewicht van elke factor (trend, RSI, MACD, …) per
// munttype en marktfase bijstellen. De factoren zelf veranderen niet, alleen hoe zwaar ze meetellen.
import { analyzeTimeframe, combineTimeframes, scoreFromFactors, FACTOR_WEIGHTS, FACTOR_KEYS } from '../analysis/technical.js';
import { coinType, marketPhase, multiplierFor } from '../learning/segments.js';

const TIMEFRAMES = ['1h', '4h', '1d'];
const TF_MS = { '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000 };
const CANDLES_PER_TF = 300; // genoeg voor EMA200 + swing-detectie
const STALE_FACTOR = 3; // nieuwste candle ouder dan 3 candle-lengtes = verouderd

export default {
  name: 'trendline',
  description: 'Technische analyse: indicatoren, trend, steun/weerstand en divergenties.',
  icon: '📈',
  schedule: null, // draait mee in de volledige analyse-ronde
  dependsOn: ['radar'], // heeft de candles van Radar nodig
  usesAI: false,
  timeoutMs: 60_000,
  defaultWeight: 1,

  async run(context) {
    const { candles, coins: symbols, now } = context;
    if (!candles) throw new Error('Geen candle-bron beschikbaar in de context.');

    const coins = {};
    const levels = {};
    const noData = [];

    // 1. Alle analyses (de factoren hangen niet af van de gewichten).
    const analyses = symbols.map((symbol) => {
      const byTf = {};
      const stale = [];
      for (const tf of TIMEFRAMES) {
        const rows = candles.get(symbol, tf, CANDLES_PER_TF);
        const analysis = analyzeTimeframe(rows, tf);
        byTf[tf] = analysis;
        if (analysis && now - (rows[rows.length - 1].time + TF_MS[tf]) > STALE_FACTOR * TF_MS[tf]) stale.push(tf);
      }
      return { symbol, byTf, stale };
    });

    // 2. Marktfase uit de BTC-trend, voor de geleerde gewichten per munttype × marktfase.
    const params = context.model?.params;
    const memeOf = new Map((context.config?.coins?.coins ?? []).map((c) => [c.symbol, !!c.meme]));
    // Zelfde bron als Sentinel en de signaal-engine: de trendfactor van BTC op de dagkaart.
    const phase = marketPhase(analyses.find((a) => a.symbol === 'BTC')?.byTf['1d']?.factors?.trend ?? null);
    const weightsFor = (symbol) => {
      const type = coinType(memeOf.get(symbol));
      const mult = FACTOR_KEYS.map((k) => multiplierFor(params, type, phase, `trend.${k}`));
      return mult.every((m) => m === 1) ? null : Object.fromEntries(FACTOR_KEYS.map((k, i) => [k, FACTOR_WEIGHTS[k] * mult[i]]));
    };

    for (const { symbol, byTf: raw, stale } of analyses) {
      const w = weightsFor(symbol);
      const byTf = w ? Object.fromEntries(Object.entries(raw).map(([tf, a]) => [tf, a && { ...a, score: scoreFromFactors(a.factors, w) }])) : raw;
      const combined = combineTimeframes(byTf);
      if (!combined) {
        noData.push(symbol);
        continue;
      }

      const warnings = [...combined.warnings];
      let confidence = combined.confidence;
      if (stale.length) {
        warnings.push(`Verouderde candles: ${stale.join(', ')}`);
        confidence *= 0.6;
      }

      coins[symbol] = {
        score: combined.score,
        confidence: Math.round(confidence * 1000) / 1000,
        pros: combined.pros,
        cons: combined.cons,
        warnings,
        factors: combined.factors,
      };

      // Compacte niveaus voor Sentinel (stop/instapzone/invalidatie), van het hoogste beschikbare timeframe.
      // (meta is beperkt tot 20 KB, dus bewust klein gehouden.)
      const main = byTf['1d'] ?? byTf['4h'] ?? byTf['1h'];
      levels[symbol] = {
        tf: main.tf,
        price: main.price,
        atr: main.indicators.atr,
        support: main.levels.support.slice(0, 2).map((l) => l.price),
        resistance: main.levels.resistance.slice(0, 2).map((l) => l.price),
      };
    }

    return {
      coins,
      meta: {
        analyzed: Object.keys(coins).length,
        missing: noData,
        levels,
        ...(noData.length === symbols.length ? { note: 'Nog geen candles in de database (Radar, fase 1, vult die).' } : {}),
      },
    };
  },
};
