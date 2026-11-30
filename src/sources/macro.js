// Kleine gratis bronnen: Fear & Greed-index (alternative.me) en EUR/USD-koers (Frankfurter, ECB-data).

export function createFearGreed({ http }) {
  return {
    /** → { value 0–100, label, previous, updatedAt } */
    async current({ signal } = {}) {
      const { data, stale } = await http.getJson('https://api.alternative.me/fng/?limit=2', {
        source: 'feargreed',
        ttlMs: 30 * 60_000,
        staleOnErrorMs: 12 * 3_600_000,
        signal,
      });
      const [now, prev] = data?.data ?? [];
      const value = Number(now?.value);
      if (!Number.isFinite(value) || value < 0 || value > 100) throw new Error('Fear & Greed: onverwacht antwoord');
      const previous = Number(prev?.value);
      return {
        value,
        label: String(now.value_classification ?? ''),
        previous: Number.isFinite(previous) ? previous : null,
        updatedAt: Number(now.timestamp) ? Number(now.timestamp) * 1000 : null,
        stale: !!stale,
      };
    },
  };
}

export function createFx({ http }) {
  return {
    /** Koers op een datum (JJJJ-MM-DD); in het weekend geeft de ECB de laatste werkdag ervoor. */
    async eurUsdOn(date, { signal } = {}) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Wisselkoers: ongeldige datum');
      const { data } = await http.getJson(`https://api.frankfurter.dev/v1/${date}?base=USD&symbols=EUR`, {
        source: 'fx',
        ttlMs: 6 * 3_600_000,
        signal,
      });
      const eur = Number(data?.rates?.EUR);
      if (!Number.isFinite(eur) || eur <= 0) throw new Error('Wisselkoers: onverwacht antwoord');
      return { eurPerUsd: eur, date: data.date ?? null };
    },

    /** → { eurPerUsd, usdPerEur, date } */
    async eurUsd({ signal } = {}) {
      const { data, stale } = await http.getJson('https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR', {
        source: 'fx',
        ttlMs: 6 * 3_600_000,
        staleOnErrorMs: 7 * 24 * 3_600_000,
        signal,
      });
      const eur = Number(data?.rates?.EUR);
      if (!Number.isFinite(eur) || eur <= 0) throw new Error('Wisselkoers: onverwacht antwoord');
      return { eurPerUsd: eur, usdPerEur: 1 / eur, date: data.date ?? null, stale: !!stale };
    },
  };
}
