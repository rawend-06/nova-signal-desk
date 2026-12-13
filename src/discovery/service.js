// Radar voor nieuwe munten (fase 12): ontdekken → na 24 uur grof filteren → grondig controleren → melden.
// Geen AI: de ronde kost alleen enkele lichte API-oproepen.
import { rejectReason, judge, tuneStrictness, VERDICTS } from './evaluate.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const HORIZONS = [1, 7, 30];
const STRICTNESS = 'discovery_strictness';
const FOOTER = 'Geen financieel advies. Jij beslist.';

/** Tokennamen komen van onbekenden: geen links in onze meldingen. */
export const safeLabel = (s) => String(s ?? '').replace(/\S*(https?:|www\.|t\.me|\.(com|io|xyz|net|org|app|fun))\S*/gi, '').trim() || '?';

export function createDiscovery({ repo, sources, scam, pulseRepo, settings, learningRepo, notifier, config, log }) {
  const cfg = config.scoring.discovery;
  const src = () => sources.discovery;
  const strictness = () => Number(settings.get(STRICTNESS, 1)) || 1;
  let running = false;

  const attempt = async (label, promise) => {
    try {
      return await promise;
    } catch (err) {
      log?.warn(`Radar nieuwe munten: ${label} mislukt`, { err: err.message });
      return undefined;
    }
  };

  async function discover(now) {
    const found = (await Promise.all([attempt('DexScreener-profielen', src().profiles()), attempt('nieuwe pools', src().newPools())])).flatMap((x) => x ?? []);
    return repo.addSeen(found.map((t) => ({ chain: t.chain, address: t.address, source: t.source, firstSeen: now, bornAt: t.createdAt ?? now })));
  }

  /** Huidige stand per chain; een chain waarvan de bron faalt blijft weg (dan niets beslissen). */
  async function market(list, opts) {
    const byChain = new Map();
    for (const t of list) byChain.set(t.chain, [...(byChain.get(t.chain) ?? []), t.address]);
    const out = new Map();
    for (const [chain, addresses] of byChain) {
      const data = await attempt('koersen ophalen', src().tokens(chain, addresses, opts));
      if (!data) continue;
      for (const address of addresses) out.set(`${chain}:${address}`, data.get(address) ?? null);
    }
    return out;
  }

  const reject = (t, reason, now, extra = {}) => repo.update({ ...t, ...extra, status: 'afgekeurd', verdict: null, reason, checkedAt: now });

  async function prefilter(now) {
    const due = repo.waiting(now - cfg.minAgeHours * HOUR, cfg.maxPerRun);
    const data = await market(due);
    let candidates = 0;
    for (const t of due) {
      const key = `${t.chain}:${t.address}`;
      if (!data.has(key)) continue;
      const m = data.get(key);
      const born = m?.createdAt ?? t.bornAt;
      // Het paar kan jonger blijken dan gedacht: dan later opnieuw bekijken.
      if (m && born > now - cfg.minAgeHours * HOUR) {
        repo.update({ ...t, symbol: m.symbol, name: m.name, bornAt: born, data: null });
        continue;
      }
      const reason = rejectReason(m && { ...m, bornAt: born }, cfg, now);
      const base = { ...t, symbol: m?.symbol ?? t.symbol, name: m?.name ?? t.name, bornAt: born };
      if (reason) reject(base, reason, now);
      else {
        repo.update({ ...base, status: 'kandidaat', data: null });
        candidates++;
      }
    }
    return candidates;
  }

  function mentionsOf(token, now) {
    const tag = token.symbol && new RegExp(`\\$${token.symbol.replace(/[^\p{L}\p{N}]/gu, '')}(?![\\p{L}\\p{N}])`, 'iu');
    const posts = pulseRepo.postsSince(now - 7 * DAY).filter((p) => !p.noise && tag && tag.test(`${p.title ?? ''} ${p.text ?? ''}`));
    return { count: posts.length, sentiment: posts.length ? posts.reduce((s, p) => s + (p.sentiment ?? 0), 0) / posts.length : null };
  }

  async function assess(now) {
    let judged = 0;
    const list = repo.candidates(cfg.maxChecksPerRun);
    const data = await market(list);
    for (const t of list) {
      const key = `${t.chain}:${t.address}`;
      if (!data.has(key)) continue;
      const m = data.get(key);
      const reason = rejectReason(m && { ...m, bornAt: t.bornAt }, cfg, now);
      if (reason) {
        reject(t, reason, now);
        continue;
      }
      const check = await attempt('scam-check', scam.check({ address: t.address, chain: t.chain, maxAgeMs: 0, now }));
      // Lukte de contractcontrole niet door de bron, dan de volgende ronde opnieuw.
      if (!check || check.sources?.goplus === 'mislukt') continue;
      const holders = check.facts?.holderCount ?? null;
      if (holders != null && holders < cfg.filter.holders) {
        reject({ ...t, symbol: m.symbol, name: m.name }, `Te weinig houders: ${holders} (minstens ${cfg.filter.holders}).`, now);
        continue;
      }
      const exchanges = check.checks.some((c) => c.key === 'honeypot' && c.level === 'bad') ? null : ((await attempt('noteringen', src().exchanges(t.chain, t.address))) ?? null);
      const mentions = mentionsOf(m, now);
      const result = judge({ scam: check, token: m, holders, exchanges, mentions, cfg, strictness: strictness() });
      repo.update({
        ...t,
        symbol: m.symbol,
        name: m.name,
        status: 'beoordeeld',
        verdict: result.verdict,
        reason: null,
        checkedAt: now,
        priceUsd: m.priceUsd,
        data: { ...result, scamScore: check.score, holders, exchanges, mentions, liquidityUsd: m.liquidityUsd, volume24hUsd: m.volume24hUsd, websites: m.websites, socials: m.socials },
      });
      judged++;
    }
    return judged;
  }

  /** Meldt alleen 🟡, met een maximum per dag. */
  async function announce(now) {
    let sent = 0;
    for (const t of repo.judged(50)) {
      if (t.verdict !== 'interessant' || t.notifiedAt || now - t.checkedAt > DAY) continue;
      if (repo.notifiedSince(now - DAY) >= cfg.maxAlertsPerDay) break;
      const d = t.data;
      const text = [
        `${VERDICTS.interessant}: ${safeLabel(t.symbol)} (${safeLabel(t.name)}) op ${t.chain}`,
        '',
        ...d.why.map((w) => `• ${w}`),
        '',
        'Grootste risico’s:',
        ...d.risks.slice(0, 3).map((r) => `• ${r}`),
        '',
        `Contract: ${t.address}`,
        d.advice,
        FOOTER,
      ].join('\n');
      const r = await notifier.notify({ kind: 'radar_token', key: `radar:${t.chain}:${t.address}`, text });
      if (r === 'failed') continue;
      repo.markNotified(t.chain, t.address, now);
      sent++;
    }
    return sent;
  }

  async function measure(now) {
    let measured = 0;
    for (const days of HORIZONS) {
      const due = repo.dueOutcomes(days, now - days * DAY);
      const data = await market(due);
      for (const t of due) {
        const key = `${t.chain}:${t.address}`;
        if (!data.has(key)) continue;
        const price = data.get(key)?.priceUsd;
        // Geen handelspaar meer: de inleg is dan praktisch kwijt.
        repo.saveOutcome(t.chain, t.address, days, now, price > 0 ? ((price - t.priceUsd) / t.priceUsd) * 100 : -100);
        measured++;
      }
    }
    return measured;
  }

  async function run(now = Date.now()) {
    if (!cfg.enabled || running) return { skipped: true };
    running = true;
    try {
      const seen = await discover(now);
      const candidates = await prefilter(now);
      const judged = await assess(now);
      const measured = await measure(now);
      const notified = await announce(now);
      repo.purge(now - cfg.keepDays * DAY);
      return { seen, candidates, judged, notified, measured };
    } finally {
      running = false;
    }
  }

  /** Aangeroepen door de nachtelijke leer-job. */
  function learn(now = Date.now()) {
    const changes = repo.outcomes().filter((o) => o.days === 7).map((o) => o.changePct);
    const current = strictness();
    const r = tuneStrictness(changes, current);
    if (!r.changed) return r;
    settings.set(STRICTNESS, r.strictness);
    learningRepo.log({
      ts: now,
      status: 'radar',
      message: `Radar nieuwe munten: de 🟡-munten deden het na 7 dagen mediaan ${Math.round(r.median)}%; de drempels staan nu op ×${r.strictness.toFixed(2)}.`,
    });
    return r;
  }

  function overview() {
    const outcomes = repo.outcomes();
    const summary = HORIZONS.map((days) => {
      const list = outcomes.filter((o) => o.days === days).map((o) => o.changePct).sort((a, b) => a - b);
      const mid = Math.floor(list.length / 2);
      return { days, n: list.length, median: list.length ? (list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2) : null };
    });
    return {
      enabled: cfg.enabled,
      counts: repo.counts(),
      judged: repo.judged(40),
      rejected: repo.rejected(60),
      outcomes: summary,
      strictness: strictness(),
      rules: { minAgeHours: cfg.minAgeHours, filter: cfg.filter, interesting: cfg.interesting, maxAlertsPerDay: cfg.maxAlertsPerDay },
    };
  }

  return { run, learn, overview };
}
