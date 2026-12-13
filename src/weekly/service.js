// Wekelijks rapport (fase 11, punt 7): zondagavond een terugblik op de week en een blik vooruit.
// Alles uit de eigen database en de rekenregels, zonder AI.
import { periodBounds } from '../guard/limits.js';
import { isHit } from '../accuracy/stats.js';

const DAY = 86_400_000;
const WEEK = 7 * DAY;
const FOOTER = 'Geen financieel advies. Jij beslist.';
const EVENT_LABEL = { unlock: 'Token-unlock', macro: 'Macrocijfer / Fed / CPI', conference: 'Conferentie', upgrade: 'Upgrade', listing: 'Listing / ETF' };

const nl = (v, d = 1) => v.toLocaleString('nl-BE', { maximumFractionDigits: d });
const signedPct = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${nl(v)}%`);
const eur = (v) => `${v < 0 ? '−' : v > 0 ? '+' : ''}€ ${Math.abs(v).toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dmy = (ms, timeZone) => new Intl.DateTimeFormat('nl-BE', { timeZone, day: 'numeric', month: 'long' }).format(ms);

export function createWeekly({ repo, marketRepo, outcomesRepo, learningRepo, pulseRepo, limits, journal, config, notifier, timezone = 'Europe/Brussels' }) {
  const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const acc = config.scoring.accuracy;

  function market() {
    const snapshots = marketRepo.latestSnapshots().filter((s) => s.change7dPct != null);
    const g = marketRepo.latestGlobal();
    const sorted = [...snapshots].sort((a, b) => b.change7dPct - a.change7dPct);
    const pick = (s) => ({ coin: s.coin, pct: s.change7dPct });
    return {
      btcPct: snapshots.find((s) => s.coin === 'BTC')?.change7dPct ?? null,
      ethPct: snapshots.find((s) => s.coin === 'ETH')?.change7dPct ?? null,
      up: snapshots.filter((s) => s.change7dPct > 0).length,
      total: snapshots.length,
      best: sorted.slice(0, 3).map(pick),
      worst: sorted.slice(-3).reverse().map(pick),
      fearGreed: g?.fearGreed ?? null,
      fearGreedLabel: g?.fearGreedLabel ?? null,
    };
  }

  /** Signalen waarvan de meting in de voorbije week viel. */
  function accuracy(now) {
    const hours = acc.horizons.map((h) => h.hours);
    const rows = outcomesRepo.okRows().filter((r) => {
      const measured = r.signal_ts + r.horizon_h * 3_600_000;
      return r.horizon_h === hours[0] && measured > now - WEEK && measured <= now;
    });
    const band = acc.horizons[0];
    const byAdvice = {};
    for (const r of rows) {
      const a = (byAdvice[r.advice] ??= { n: 0, hits: 0 });
      a.n++;
      if (isHit(r.advice, r.return_pct, band, acc)) a.hits++;
    }
    return { hours: band.hours, n: rows.length, byAdvice };
  }

  function build(now = Date.now()) {
    const week = periodBounds(dayFmt.format(now)).week;
    const perf = limits.performance(week.start, now);
    journal.run(now);
    const reviews = journal
      .overview(now)
      .entries.flatMap((e) => e.reviews.filter((r) => r.changePct != null && Date.parse(`${e.date}T00:00:00Z`) + r.days * DAY > now - WEEK).map((r) => ({ coin: e.coin, type: e.type, days: r.days, changePct: r.changePct, outcome: r.outcome })));
    return {
      weekStart: week.start,
      market: market(),
      portfolio: perf.baseEur > 0 ? { resultEur: -perf.lossEur, resultPct: perf.lossPct == null ? null : -perf.lossPct, missing: perf.missing } : null,
      accuracy: accuracy(now),
      learned: learningRepo.listVersions(10).filter((v) => v.source === 'leren' && now - v.createdAt < WEEK).map((v) => ({ id: v.id, changes: v.changes.length, summary: v.summary ?? null })),
      reviews,
      events: pulseRepo
        .upcomingEvents({ now })
        .filter((e) => e.eventAt && e.eventAt >= now && e.eventAt < now + WEEK)
        .slice(0, 10)
        .map((e) => ({ kind: e.kind, label: EVENT_LABEL[e.kind] ?? e.kind, coin: e.coin, date: e.eventAt, title: e.title, url: e.url })),
    };
  }

  /** Tekst voor Telegram/push (zonder koppen uit externe bronnen). */
  function text(r, now = Date.now()) {
    const m = r.market;
    const lines = [`🗓️ Nova — weekrapport ${dmy(Date.parse(`${r.weekStart}T12:00:00Z`), timezone)} t/m ${dmy(now, timezone)}`, ''];
    const fng = m.fearGreed != null ? ` Fear & Greed ${m.fearGreed} (${m.fearGreedLabel}).` : '';
    lines.push(
      m.total
        ? `Markt: BTC ${signedPct(m.btcPct)}, ETH ${signedPct(m.ethPct)} in 7 dagen; ${m.up} van ${m.total} munten in de plus.${fng}`
        : `Markt: geen 7-daagse koersgegevens beschikbaar.${fng}`,
    );
    if (m.best.length) lines.push(`Sterkst: ${m.best.map((c) => `${c.coin} ${signedPct(c.pct)}`).join(', ')}. Zwakst: ${m.worst.map((c) => `${c.coin} ${signedPct(c.pct)}`).join(', ')}.`);
    lines.push(
      r.portfolio
        ? `Jouw portfolio deze week: ${eur(r.portfolio.resultEur)} (${signedPct(r.portfolio.resultPct)}).${r.portfolio.missing.length ? ` Zonder koers: ${r.portfolio.missing.join(', ')}.` : ''}`
        : 'Jouw portfolio: geen posities deze week.',
    );
    const a = r.accuracy;
    lines.push(
      a.n
        ? `Signalen (na ${a.hours} uur gemeten): ${Object.entries(a.byAdvice).map(([k, v]) => `${k} ${v.hits}/${v.n} raak`).join(', ')}.`
        : 'Signalen: deze week nog geen metingen.',
    );
    lines.push(r.learned.length ? `Geleerd: ${r.learned.map((v) => `modelversie v${v.id} (${v.changes} aanpassing(en))`).join(', ')}.` : 'Geleerd: het model is deze week niet aangepast.');
    if (r.reviews.length) {
      const good = r.reviews.filter((x) => x.outcome === 'goed').length;
      lines.push(`Dagboek: ${r.reviews.length} terugblik(ken), waarvan ${good} goed uitvielen.`);
    }
    lines.push('', 'Volgende week:');
    lines.push(...(r.events.length ? r.events.map((e) => `• ${dmy(e.date, timezone)}: ${e.label} (${e.coin ?? 'hele markt'})`) : ['• Geen events met een datum in het nieuws gevonden.']));
    lines.push('', FOOTER);
    return lines.join('\n');
  }

  async function run(now = Date.now()) {
    const report = build(now);
    repo.save(report.weekStart, now, report);
    return notifier.notify({ kind: 'weekly', key: `weekly:${report.weekStart}`, text: text(report, now), cooldownMs: 6 * DAY });
  }

  function overview(now = Date.now()) {
    return { current: build(now), reports: repo.latest(8) };
  }

  return { build, text, run, overview };
}
