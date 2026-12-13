// Trading-dagboek: bij elke transactie een reden, na 7 en 30 dagen een terugblik.
import { HORIZONS, reviewTrade, findPatterns, enoughForPatterns } from './evaluate.js';

const DAY = 86_400_000;

export class JournalError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function createJournal({ repo, portfolioRepo, candlesRepo, signalsRepo }) {
  const startOf = (date) => Date.parse(`${date}T00:00:00Z`);

  /** Slot van de dagcandle op (of vlak vóór) die dag; null als er geen gegevens zijn. */
  function closeOn(coin, ms) {
    return candlesRepo.range(coin, '1d', ms - 3 * DAY, ms).at(-1)?.close ?? null;
  }

  const change = (from, to) => (from > 0 && to != null ? ((to - from) / from) * 100 : null);

  /** Wat er speelde op het moment van de transactie. */
  function context(tx, signals) {
    const day = startOf(tx.date);
    const before = closeOn(tx.coin, day - DAY);
    const weekBefore = closeOn(tx.coin, day - 8 * DAY);
    const signal = signals.find((s) => s.ts < day + DAY && s.ts >= day - 3 * DAY);
    return { runUpPct: change(weekBefore, before), advice: signal?.advice ?? null };
  }

  /** Vult de terugblikken aan die nu mogelijk zijn. Idempotent. */
  function run(now = Date.now()) {
    repo.purgeOrphans();
    const done = new Set(repo.reviews().filter((r) => r.changePct != null).map((r) => `${r.txId}:${r.days}`));
    let added = 0;
    for (const tx of portfolioRepo.transactions()) {
      const day = startOf(tx.date);
      for (const days of HORIZONS) {
        // Pas als de dag van de meting afgesloten is.
        if (done.has(`${tx.id}:${days}`) || now < day + (days + 1) * DAY) continue;
        const moved = change(closeOn(tx.coin, day), closeOn(tx.coin, day + days * DAY));
        repo.save(tx.id, days, now, moved, {});
        if (moved != null) added++;
      }
    }
    return { added };
  }

  function overview(now = Date.now()) {
    run(now);
    const reviews = repo.reviews();
    const signalCache = new Map();
    const signalsOf = (coin) => {
      if (!signalCache.has(coin)) signalCache.set(coin, signalsRepo.history(coin, 2000));
      return signalCache.get(coin);
    };
    const entries = portfolioRepo
      .transactions()
      .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)
      .map((tx) => {
        const ctx = context(tx, signalsOf(tx.coin));
        const mine = HORIZONS.map((days) => {
          const r = reviews.find((x) => x.txId === tx.id && x.days === days);
          if (!r) return { days, pending: true, due: new Date(startOf(tx.date) + (days + 1) * DAY).toISOString().slice(0, 10) };
          if (r.changePct == null) return { days, noData: true };
          return { days, changePct: r.changePct, ...reviewTrade({ type: tx.type, days, changePct: r.changePct, ...ctx, hasNote: !!tx.note }) };
        });
        return { id: tx.id, coin: tx.coin, type: tx.type, quantity: tx.quantity, price: tx.price, currency: tx.currency, date: tx.date, note: tx.note, ...ctx, reviews: mine };
      });
    const forPatterns = entries.map((e) => ({ ...e, reviews: e.reviews.filter((r) => r.changePct != null) }));
    return { entries, patterns: findPatterns(forPatterns), enough: enoughForPatterns(entries.length) };
  }

  function setNote(id, note) {
    if (!repo.setNote(id, note || null)) throw new JournalError('Onbekende transactie.', 404);
  }

  return { run, overview, setNote };
}
