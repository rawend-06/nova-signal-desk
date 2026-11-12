// Pulse — nieuws en sentiment.
// Fase 0: skelet. Vanaf fase 3: RSS, Reddit, Bluesky, (Telegram, CryptoPanic),
// lexicon-sentiment, ruisfilter, mention-spikes en events.
export default {
  name: 'pulse',
  description: 'Nieuws en sociaal sentiment (RSS, Reddit, Bluesky), mention-spikes en events.',
  icon: '📰',
  schedule: '*/30 * * * *', // sentiment elke 30 minuten
  dependsOn: [],
  usesAI: false, // sentiment via lexicon, niet via Ollama (zuinige modus)
  defaultWeight: 1,

  async run() {
    return { coins: {}, meta: { status: 'not_implemented', note: 'Nieuws en sentiment volgen in fase 3.' } };
  },
};
