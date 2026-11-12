// Radar — marktdata en nieuwe munten.
// Fase 0: skelet. Vanaf fase 1 haalt Radar koersen, candles, marktkapitalisatie,
// volume, BTC-dominantie en Fear & Greed op (Binance, CoinGecko, alternative.me).
export default {
  name: 'radar',
  description: 'Marktdata (koersen, volume, marktkapitalisatie, Fear & Greed) en nieuwe munten.',
  icon: '📡',
  schedule: '*/15 * * * *', // koersen elke 15 minuten
  dependsOn: [],
  usesAI: false,
  defaultWeight: 1,

  async run() {
    // Eerlijk: nog geen databronnen gekoppeld → geen scores in plaats van verzonnen cijfers.
    return { coins: {}, meta: { status: 'not_implemented', note: 'Databronnen worden gekoppeld in fase 1.' } };
  },
};
