// Trendline — technische analyse en grafieken.
// Fase 0: skelet. Vanaf fase 2: RSI, MACD, EMA 20/50/200, Bollinger, ATR, volume,
// trend, steun/weerstand, divergenties en multi-timeframe-overeenstemming.
export default {
  name: 'trendline',
  description: 'Technische analyse: indicatoren, trend, steun/weerstand en divergenties.',
  icon: '📈',
  schedule: null, // draait mee in de volledige analyse-ronde
  dependsOn: ['radar'], // heeft de candles van Radar nodig
  usesAI: false,
  defaultWeight: 1,

  async run() {
    return { coins: {}, meta: { status: 'not_implemented', note: 'Technische analyse volgt in fase 2.' } };
  },
};
