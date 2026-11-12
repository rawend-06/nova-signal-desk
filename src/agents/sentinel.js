// Sentinel — risico, scam-checks en portfolio-bewaking.
// Fase 0: skelet. Vanaf fase 4: volatiliteit, liquiditeit, meme-status, BTC-trend,
// Fear & Greed-extremen, unlocks en macro-events; later scam-check en bewaking.
export default {
  name: 'sentinel',
  description: 'Risico: volatiliteit, liquiditeit, meme-status, BTC-trend, events; later scam-check en bewaking.',
  icon: '🛡️',
  schedule: null,
  dependsOn: ['radar', 'trendline', 'pulse'],
  usesAI: false,
  defaultWeight: 1,

  async run() {
    return { coins: {}, meta: { status: 'not_implemented', note: 'Risico-analyse volgt in fase 4.' } };
  },
};
