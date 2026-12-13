// Gevolgde tokens en hype-modus (fase 13): aankondigingen melden, van dichtbij volgen en waarschuwen
// wanneer de hype keert. Geen AI; de gebruiker beslist.
import { findAnnouncements, officialAddress, officialPosts } from './detect.js';
import { sellSignals, launchShape, suggestTrail } from './signals.js';
import { safeLabel } from '../discovery/service.js';
import { CHAINS, EVM_ADDRESS, isAddress } from '../sources/scam.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ALERT_COOLDOWN = 6 * HOUR;
const FACTS_EVERY = 30 * 60_000;
const TRAIL = 'hype_trail_pct';
const FOOTER = 'Geen financieel advies. Jij beslist.';
const OPTIONS = 'Opties: alles verkopen, een deel winst nemen, of je stop verstrakken.';
const EARLY = 'Vroege winst wordt vaak in de eerste minuten door bots gepakt. Instappen na een grote stijging is zeer riskant.';

export class TokenError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function createHype({ repo, sources, scam, pulseRepo, marketRepo, settings, learningRepo, notifier, currency, config, log }) {
  const cfg = config.scoring.hype;
  const src = () => sources.discovery;
  const defaultTrail = () => Number(settings.get(TRAIL, cfg.trailPct)) || cfg.trailPct;
  const inHype = (t, now) => t.hypeUntil != null && t.hypeUntil > now;
  const label = (t) => safeLabel(t.symbol ?? t.address.slice(0, 8));

  const attempt = async (what, promise) => {
    try {
      return await promise;
    } catch (err) {
      log?.warn(`Hype-modus: ${what} mislukt`, { err: err.message });
      return undefined;
    }
  };

  function require(id) {
    const t = repo.get(id);
    if (!t) throw new TokenError('Onbekend token.', 404);
    return t;
  }

  /** Huidige stand per token-id; ontbreekt als de bron faalt. */
  async function quotes(list, ttlMs) {
    const byChain = new Map();
    for (const t of list) byChain.set(t.chain, [...(byChain.get(t.chain) ?? []), t]);
    const out = new Map();
    for (const [chain, tokens] of byChain) {
      const data = await attempt('koersen ophalen', src().tokens(chain, tokens.map((t) => t.address), { ttlMs }));
      if (data) for (const t of tokens) out.set(t.id, data.get(t.address) ?? null);
    }
    return out;
  }

  /** Zet een token op de watchlist (één klik). Bestaat het al, dan gebeurt er niets. */
  async function follow({ chain, address, source = 'zelf', official = 'onbekend' }, now = Date.now()) {
    if (!CHAINS[chain] || !isAddress(address)) throw new TokenError('Ongeldig token.');
    const existing = repo.find(chain, address);
    if (existing) {
      if (official !== 'onbekend') repo.update(existing.id, { official });
      return existing.id;
    }
    if (repo.list().length >= cfg.maxFollowed) throw new TokenError(`Maximaal ${cfg.maxFollowed} gevolgde tokens. Verwijder er eerst enkele.`);
    const data = await attempt('token ophalen', src().tokens(chain, [address]));
    if (!data) throw new TokenError('De koersbron reageert nu niet. Probeer later opnieuw.', 503);
    const m = data.get(address);
    if (!m?.priceUsd) throw new TokenError('Voor dit token is geen handelspaar met een koers gevonden.', 404);
    const id = repo.add({ chain, address, symbol: m.symbol, name: m.name, source, official, addedAt: now, trailPct: defaultTrail() });
    repo.update(id, { priceUsd: m.priceUsd, priceTs: now, highUsd: m.priceUsd });
    return id;
  }

  function unfollow(id, now = Date.now()) {
    const t = require(id);
    if (t.hypeSince != null) finish(t, now);
    repo.remove(id);
  }

  /** Legt vast hoe de lancering verliep en haalt het token uit hype-modus. */
  function finish(t, now) {
    const samples = repo.samples(t.id, t.hypeSince);
    if (samples.length >= 10) repo.saveHistory({ chain: t.chain, address: t.address, symbol: t.symbol, started: t.hypeSince, ended: now, ...launchShape(samples, t.hypeSince) });
    repo.update(t.id, { hypeSince: null, hypeUntil: null });
  }

  function setHype(id, on, now = Date.now()) {
    const t = require(id);
    if (!on) {
      if (t.hypeSince != null) finish(t, now);
      return;
    }
    if (inHype(t, now)) return;
    if (repo.list().filter((x) => inHype(x, now)).length >= cfg.maxTokens) throw new TokenError(`Maximaal ${cfg.maxTokens} tokens tegelijk in hype-modus.`);
    repo.update(id, { hypeSince: now, hypeUntil: now + cfg.days * DAY, highUsd: t.entryUsd ? t.highUsd : t.priceUsd });
  }

  /** "Ik heb dit token": aankoopprijs (voor de trailing stop), eigen stop-percentage en unlock-datum. */
  function setPosition(id, { entryPrice = null, currency: cur = 'EUR', entryDate = null, trailPct = null, unlockDate = null }, now = Date.now()) {
    const t = require(id);
    const rate = marketRepo.latestEurRate()?.eurPerUsd ?? null;
    let entryUsd = null;
    if (entryPrice != null) {
      if (cur === 'EUR' && !(rate > 0)) throw new TokenError('Er is nog geen wisselkoers: vul de prijs in dollar in.', 503);
      entryUsd = cur === 'EUR' ? entryPrice / rate : entryPrice;
    }
    const entryTs = entryUsd == null ? null : entryDate ? Date.parse(`${entryDate}T00:00:00Z`) : now;
    if (entryTs > now) throw new TokenError('De aankoopdatum ligt in de toekomst.');
    // Hoogste koers sinds de aankoop, voor zover gemeten.
    const since = entryTs == null ? [] : repo.samples(id, entryTs).map((s) => s.priceUsd);
    const highUsd = entryUsd == null ? t.priceUsd : Math.max(entryUsd, t.priceUsd ?? 0, ...since);
    repo.update(id, { entryUsd, entryTs, highUsd, unlockDate, ...(trailPct != null ? { trailPct } : {}) });
  }

  function mentions(t, now) {
    const symbol = String(t.symbol ?? '').replace(/[^\p{L}\p{N}]/gu, '');
    if (!symbol) return null;
    const tag = new RegExp(`\\$${symbol}(?![\\p{L}\\p{N}])`, 'iu');
    return pulseRepo.postsSince(now - 6 * HOUR).filter((p) => !p.noise && tag.test(`${p.title ?? ''} ${p.text ?? ''}`)).length;
  }

  function unlockNews(t, now) {
    const symbol = String(t.symbol ?? '').replace(/[^\p{L}\p{N}]/gu, '');
    if (symbol.length < 2) return null;
    const tag = new RegExp(`\\$${symbol}(?![\\p{L}\\p{N}])`, 'iu');
    return pulseRepo.upcomingEvents({ now }).find((e) => e.kind === 'unlock' && tag.test(e.title))?.title ?? null;
  }

  const price = (usd) => currency.view().price(usd);

  async function alert(t, signal, priceUsd, now) {
    if (repo.alertedSince(t.id, signal.kind, now - ALERT_COOLDOWN)) return false;
    const text = `🚨 ${label(t)}: ${signal.text}\nKoers nu: ${price(priceUsd)}${t.entryUsd ? ` (jouw aankoop: ${price(t.entryUsd)})` : ''}.\n${OPTIONS}\n\n${FOOTER}`;
    const r = await notifier.notify({ kind: 'hype_sell', key: `hype:${t.id}:${signal.kind}:${now}`, text });
    if (r === 'failed') return false;
    repo.addAlert(t.id, signal.kind, now, signal.text);
    return true;
  }

  /** Elke paar minuten, alleen voor tokens in hype-modus: één lichte oproep per chain. */
  async function tick(now = Date.now()) {
    const all = repo.list();
    for (const t of all) {
      if (t.hypeSince == null || inHype(t, now)) continue;
      finish(t, now);
      await notifier.notify({ kind: 'hype_end', key: `hype-end:${t.id}:${t.hypeSince}`, text: `${label(t)} is na ${cfg.days} dagen uit hype-modus. Het blijft op je watchlist in het normale schema.\n\n${FOOTER}` });
    }
    const active = all.filter((t) => inHype(t, now));
    if (!active.length) return { active: 0, alerts: 0 };
    const data = await quotes(active, 60_000);
    let alerts = 0;
    for (const t of active) {
      const m = data.get(t.id);
      if (!m?.priceUsd) continue;
      const lastFacts = repo.samples(t.id, now - FACTS_EVERY).some((s) => s.creatorPct != null || s.top10Pct != null);
      const facts = lastFacts ? null : (await attempt('houders controleren', scam.check({ address: t.address, chain: t.chain, maxAgeMs: FACTS_EVERY, now })))?.facts;
      repo.addSample(t.id, {
        ts: now,
        priceUsd: m.priceUsd,
        volumeH1: m.volumeH1Usd,
        buysH1: m.buysH1,
        sellsH1: m.sellsH1,
        liquidityUsd: m.liquidityUsd,
        creatorPct: facts?.creatorPct ?? null,
        top10Pct: facts?.top10Pct ?? null,
        mentions: mentions(t, now),
      });
      const highUsd = Math.max(t.highUsd ?? 0, m.priceUsd);
      repo.update(t.id, { priceUsd: m.priceUsd, priceTs: now, highUsd });
      const signals = sellSignals({ token: { ...t, highUsd }, samples: repo.samples(t.id, t.hypeSince), unlockNews: unlockNews(t, now), cfg, now });
      for (const s of signals) if (await alert(t, s, m.priceUsd, now)) alerts++;
    }
    return { active: active.length, alerts };
  }

  /** Koersen van gevolgde tokens buiten hype-modus (normaal schema). */
  async function refresh(now = Date.now()) {
    const list = repo.list().filter((t) => !inHype(t, now));
    const data = await quotes(list, 60_000);
    for (const t of list) {
      const m = data.get(t.id);
      if (m?.priceUsd) repo.update(t.id, { priceUsd: m.priceUsd, priceTs: now, highUsd: Math.max(t.highUsd ?? 0, m.priceUsd) });
    }
    repo.purgeSamples(now - 30 * DAY);
    return { updated: data.size };
  }

  async function addressFromSite(entry) {
    const pages = [];
    for (const domain of entry.domains ?? []) pages.push((await attempt('officiële website', src().page(domain))) ?? '');
    return pages;
  }

  async function describe(found, now) {
    const { entry, posts } = found;
    const texts = [...officialPosts(posts, entry).map((p) => `${p.title ?? ''} ${p.text ?? ''}`), ...(await addressFromSite(entry))];
    const address = officialAddress(texts);
    const info = {
      sources: found.sources,
      mentions: posts.length,
      headlines: posts.slice(0, 3).map((p) => ({ title: String(p.title || p.text || '').slice(0, 140), url: p.url?.startsWith('https://') ? p.url : null, source: p.source })),
      official: null,
      fakes: [],
    };
    if (address) {
      const check = await attempt('scam-check', scam.check({ address, maxAgeMs: 0, now, chain: EVM_ADDRESS.test(address) ? null : 'solana' }));
      if (check) {
        info.official = { chain: check.chain, address: check.address, symbol: check.symbol, score: check.score, verdict: check.verdict, creatorPct: check.facts?.creatorPct ?? null, ownerPct: check.facts?.ownerPct ?? null, risks: check.checks.filter((c) => c.level === 'bad' || c.level === 'warn').map((c) => c.text) };
      }
    }
    // Andere tokens met dezelfde naam of ticker: allemaal mogelijke nep-versies.
    const results = (await attempt('namaaktokens zoeken', scam.search(info.official?.symbol ?? entry.name))) ?? [];
    info.fakes = results.filter((r) => r.address.toLowerCase() !== info.official?.address.toLowerCase()).slice(0, 5).map((r) => ({ chain: r.chain, address: r.address, symbol: r.symbol, liquidityUsd: r.liquidityUsd }));
    return info;
  }

  function announcementText(name, info) {
    const lines = [`🔥 Mogelijke token-lancering rond ${name} (${info.mentions} berichten uit ${info.sources} bron(nen))`, ''];
    if (info.official) {
      const o = info.official;
      lines.push(`Officieel contract (van de officiële bron), ${o.chain}:`, o.address, '', `Scam-check: ${o.verdict}${o.score != null ? ` Score ${o.score}/100.` : ''}`);
      lines.push(o.creatorPct == null ? 'Aandeel van de makers: onbekend.' : `In handen van de makers: ${o.creatorPct.toFixed(1)}%.`, 'Unlock-schema: geen gratis bron, dus onbekend. Zoek het zelf op.');
      lines.push(...o.risks.slice(0, 3).map((r) => `• ${r}`));
    } else lines.push('Het officiële contractadres is niet met zekerheid te bepalen. Ik raad niets aan.');
    if (info.fakes.length) lines.push('', `Let op: ${info.fakes.length} andere token(s) met die naam of ticker zijn mogelijk nep.`);
    lines.push('', EARLY, FOOTER);
    return lines.join('\n');
  }

  /** Zoekt in de recente posts naar aankondigingen en meldt elke naam hoogstens eens per periode. */
  async function detect(now = Date.now()) {
    if (!cfg.enabled) return { found: 0 };
    const posts = pulseRepo.postsSince(now - DAY).filter((p) => !p.noise);
    let found = 0;
    for (const hit of findAnnouncements(posts, cfg.names, { minSources: cfg.minSources })) {
      const name = hit.entry.name;
      if (repo.announcedSince(name, now - cfg.days * DAY)) continue;
      const info = await describe(hit, now);
      const r = await notifier.notify({ kind: 'hype_launch', key: `launch:${name}:${now}`, text: announcementText(name, info) });
      if (r === 'failed') continue;
      repo.saveAnnouncement(name, now, info);
      found++;
    }
    return { found };
  }

  /** Aangeroepen door de nachtelijke leer-job. */
  function learn(now = Date.now()) {
    const history = repo.history();
    const current = defaultTrail();
    const next = suggestTrail(history, current);
    if (next === current) return { changed: false, trailPct: current };
    settings.set(TRAIL, next);
    learningRepo.log({ ts: now, status: 'hype', message: `Hype-modus: na ${history.length} lanceringen is de standaard trailing stop voor nieuwe tokens ${next}% (was ${current}%).` });
    return { changed: true, trailPct: next };
  }

  function overview(now = Date.now()) {
    return {
      tokens: repo.list().map((t) => ({ ...t, hype: inHype(t, now), alerts: repo.alerts(t.id, 5) })),
      announcements: repo.announcements(10),
      history: repo.history().slice(0, 10),
      rules: { maxTokens: cfg.maxTokens, days: cfg.days, trailPct: defaultTrail(), names: cfg.names.map((n) => n.name) },
      chains: Object.entries(CHAINS).map(([key, c]) => ({ key, label: c.label })),
    };
  }

  return { follow, unfollow, setHype, setPosition, tick, refresh, detect, learn, overview };
}
