// Persoonlijke verlieslimiet (fase 14, punt 2) voor je echte portfolio ("Mijn crypto").
// Verlies van een periode = (waarde aan het begin + aankopen in de periode) − (waarde nu + verkopen in de periode).
// Is de limiet bereikt, dan toont de app tot de volgende week of maand geen koopsignalen meer.
// Bewaking, verkoopsignalen en het nepgeld-portfolio blijven gewoon werken.
import { buildPositions } from '../portfolio/ledger.js';
import { currentPrice } from '../portfolio/price.js';
import { ADVICE } from '../scoring/engine.js';

const DAY = 86_400_000;
const KEY = 'loss_limits';
const PERIOD_WORD = { week: 'week', month: 'maand' };
const eur = (v) => `€ ${v.toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const nlDate = (d) => d.split('-').reverse().join('/');

/** Eerste dag van de week (maandag) en de maand van `day` (JJJJ-MM-DD), plus de eerste dag erna. */
export function periodBounds(day) {
  const d = new Date(`${day}T00:00:00Z`);
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
  const monday = d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY;
  return {
    week: { start: iso(monday), next: iso(monday + 7 * DAY) },
    month: { start: `${day.slice(0, 7)}-01`, next: iso(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)) },
  };
}

export function createLossLimits({ repo, settings, portfolioRepo, candlesRepo, marketRepo, config, notifier, log, timezone = 'Europe/Brussels' }) {
  const cfg = config.scoring.limits;
  const maxAgeHours = config.scoring.portfolio.priceMaxAgeHours;
  const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });

  const get = () => ({ week: null, month: null, ...settings.get(KEY, {}) });

  /** Winst of verlies van de echte portfolio sinds `startDay`. Munten zonder koers tellen niet mee en worden genoemd. */
  function lossSince(startDay, now) {
    const all = portfolioRepo.transactions();
    const before = buildPositions(all.filter((t) => t.date < startDay)).positions;
    const during = all.filter((t) => t.date >= startDay);
    const nowPositions = buildPositions(all).positions;
    const snapshots = marketRepo.latestSnapshots();
    const rate = marketRepo.latestEurRate()?.eurPerUsd ?? null;
    const startMs = Date.parse(`${startDay}T00:00:00Z`);
    const involved = new Set([...[...before.values()].filter((p) => p.quantity > 0).map((p) => p.coin), ...during.map((t) => t.coin)]);
    const missing = [];
    let base = 0;
    let end = 0;
    for (const coin of involved) {
      const held = before.get(coin)?.quantity ?? 0;
      const left = nowPositions.get(coin)?.quantity ?? 0;
      // Slot van de laatste dagcandle vóór de periode (omgerekend met de laatste wisselkoers).
      const startUsd = held > 0 ? candlesRepo.range(coin, '1d', startMs - 7 * DAY, startMs - 1).at(-1)?.close : 0;
      const price = left > 0 ? currentPrice({ coin, snapshots, candlesRepo, maxAgeHours, now }) : { usd: 0, stale: false };
      const flows = during
        .filter((t) => t.coin === coin)
        .map((t) => {
          const amount = t.quantity * t.price + (t.type === 'buy' ? 1 : -1) * (t.fee ?? 0);
          return { type: t.type, eur: t.currency === 'EUR' ? amount : t.eurPerUsd > 0 ? amount * t.eurPerUsd : null };
        });
      if (startUsd == null || price.stale || !(rate > 0) || flows.some((f) => f.eur == null)) {
        missing.push(coin);
        continue;
      }
      const sum = (type) => flows.filter((f) => f.type === type).reduce((s, f) => s + f.eur, 0);
      base += held * startUsd * rate + sum('buy');
      end += left * price.usd * rate + sum('sell');
    }
    const lossEur = base - end; // positief = verlies
    return { lossEur, lossPct: base > 0 ? (lossEur / base) * 100 : null, baseEur: base, missing };
  }

  const reached = (loss, limit) => (limit.unit === 'eur' ? loss.lossEur >= limit.value : loss.lossPct != null && loss.lossPct >= limit.value);

  /** De lopende pauze (of null). */
  function active(now = Date.now()) {
    const bounds = periodBounds(dayFmt.format(now));
    const rows = ['week', 'month'].map((p) => repo.pause(p, bounds[p].start)).filter(Boolean);
    if (!rows.length) return null;
    const until = rows.map((r) => bounds[r.period].next).sort().at(-1);
    return {
      since: Math.min(...rows.map((r) => r.since)),
      until,
      periods: rows,
      text: `Koopsignalen zijn gepauzeerd tot ${nlDate(until)}: je verlieslimiet voor deze ${rows.map((r) => PERIOD_WORD[r.period]).join(' en ')} is bereikt. Bewaking en verkoopsignalen werken gewoon door.`,
    };
  }

  const message = (period, loss, limit, until) =>
    [
      `⏸️ Even pauze: je verlieslimiet voor deze ${PERIOD_WORD[period]} is bereikt`,
      `Verlies deze ${PERIOD_WORD[period]}: ${eur(loss.lossEur)}${loss.lossPct == null ? '' : ` (${loss.lossPct.toLocaleString('nl-BE', { maximumFractionDigits: 1 })}%)`}. Jouw grens: ${limit.unit === 'eur' ? eur(limit.value) : `${limit.value.toLocaleString('nl-BE')}%`}.`,
      '',
      `Tot ${nlDate(until)} toon ik geen koopsignalen. Je posities blijf ik bewaken en verkoopsignalen werken gewoon.`,
      'Er hoeft vandaag niets beslist te worden. Een rustmoment helpt om niet uit frustratie te kopen.',
      '',
      'Geen financieel advies. Jij beslist.',
    ].join('\n');

  /** Controleert de limieten en zet de pauze vast. */
  async function evaluate({ now = Date.now() } = {}) {
    const limits = get();
    const bounds = periodBounds(dayFmt.format(now));
    for (const period of ['week', 'month']) {
      const { start, next } = bounds[period];
      const limit = limits[period];
      if (!limit || repo.pause(period, start)) continue;
      const loss = lossSince(start, now);
      if (!reached(loss, limit)) continue;
      repo.addPause({ period, periodStart: start, since: now, lossEur: loss.lossEur, lossPct: loss.lossPct, limitValue: limit.value, limitUnit: limit.unit });
      log?.info('Verlieslimiet bereikt: koopsignalen gepauzeerd', { period, until: next });
      await notifier.notify({ kind: 'loss_limit', key: `limit:${period}:${start}`, text: message(period, loss, limit, next), cooldownMs: 32 * DAY });
    }
    return active(now);
  }

  /** Na het verwijderen van een (verkeerd ingevoerde) transactie: een pauze die niet meer klopt vervalt. */
  function correct(now = Date.now()) {
    const bounds = periodBounds(dayFmt.format(now));
    for (const period of ['week', 'month']) {
      const row = repo.pause(period, bounds[period].start);
      if (row && !reached(lossSince(bounds[period].start, now), { value: row.limitValue, unit: row.limitUnit })) repo.removePause(period, bounds[period].start);
    }
  }

  /** Waarschuwing bij veel invoer kort na elkaar (alleen recente aankopen/verkopen, niet je oude geschiedenis). */
  function rapidTrading(now = Date.now()) {
    const recentDay = dayFmt.format(now - 2 * DAY);
    const n = portfolioRepo.transactions().filter((t) => t.createdAt >= now - cfg.rapidMinutes * 60_000 && t.date >= recentDay).length;
    return n >= cfg.rapidTrades
      ? `Je voerde ${n} trades in binnen ${cfg.rapidMinutes} minuten. Dat kan op handelen uit emotie wijzen: neem gerust even pauze voor de volgende.`
      : null;
  }

  /** Nieuwe grenzen bewaren. Een lopende pauze blijft staan tot het einde van de periode. */
  function set(next, now = Date.now()) {
    settings.set(KEY, { week: next.week ?? null, month: next.month ?? null });
    return evaluate({ now });
  }

  function status(now = Date.now()) {
    const bounds = periodBounds(dayFmt.format(now));
    return {
      limits: get(),
      periods: ['week', 'month'].map((period) => ({ period, ...bounds[period], ...lossSince(bounds[period].start, now) })),
      pause: active(now),
      rapid: rapidTrading(now),
    };
  }

  /** Een koopsignaal tijdens een pauze wordt getoond als WACHTEN, zonder instapzone of doelen. */
  function mask(signal, pause = active()) {
    if (!pause || !signal || signal.advice !== ADVICE.BUY) return signal;
    return { ...signal, advice: ADVICE.WAIT, paused: true, levels: null, why: [pause.text] };
  }

  return { set, evaluate, active, correct, rapidTrading, status, mask, performance: lossSince };
}
