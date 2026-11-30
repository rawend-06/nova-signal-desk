// Bewakingsstatus van een positie (pure functie): 🟢 gezond · 🟠 opletten · 🔴 echt slecht · ⚪ onbekend.
//
// Elke reden heeft een niveau; de zwaarste bepaalt de status. Zonder verse koers of technische analyse zeggen
// we nooit "gezond" (dan: onbekend). Drempels: config/scoring.yaml → portfolio.
//
// Steun en het invalidatieniveau schuiven mee met de koers (steun ligt per definitie eronder). Daarom
// vergelijken we de laatste gesloten dag met het niveau dat enkele dagen EERDER gold.
import { analyzeTimeframe } from '../analysis/technical.js';
import { ema } from '../analysis/indicators.js';
import { swingPoints, supportResistance } from '../analysis/structure.js';
import { money } from '../explain/why.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const STATUS = Object.freeze({
  groen: { icon: '🟢', label: 'gezond', rank: 0 },
  oranje: { icon: '🟠', label: 'opletten', rank: 1 },
  rood: { icon: '🔴', label: 'echt slecht', rank: 2 },
  onbekend: { icon: '⚪', label: 'onbekend (te weinig gegevens)', rank: -1 },
});

// Zwaar negatief nieuws. Ontkrachtende woorden ("lawsuit dismissed") tellen niet.
const BAD_NEWS = /\b(hack(?:ed|ers?|s)?|exploit(?:ed|s)?|breach(?:ed)?|stolen|drain(?:ed|s)?|delist(?:s|ed|ing)?|lawsuit|sues?|sued|charg(?:es|ed) (?:with|against)|indict(?:ed|ment)|fraud|rug ?pull(?:ed)?|insolven(?:t|cy)|bankrupt(?:cy)?|halts? (?:withdrawals|trading)|security flaw)\b/i;
const DEFUSED = /\b(dismiss(?:es|ed|al)?|drops?|dropped|wins?|won|ends?|ended|settle[sd]?|recover(?:s|ed|y)?|denies|denied|not hacked|no hack|false|rejects?)\b/i;
// Nieuws over een hack bij een beurs noemt vaak Bitcoin of Ether zonder dat de munt zelf een probleem heeft.
const BROAD_COINS = new Set(['BTC', 'ETH']);

const pct = (v) => `${Math.round(v)}%`;
const dateNl = (ms) => new Date(ms).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', timeZone: 'Europe/Brussels' });

/** Belangrijke (minstens 2× geteste) steun onder de koers, berekend uit deze candles. */
export function strongSupport(candles) {
  if (candles.length < 30) return null;
  const levels = supportResistance(candles, swingPoints(candles), { max: 20 });
  return levels.support.find((l) => l.touches >= 2) ?? null;
}

function badNews(coin, posts, mentionsCoin) {
  return (posts ?? [])
    .filter((p) => (p.kind === 'rss' || p.kind === 'cryptopanic') && p.title && mentionsCoin(p.title, coin))
    .filter((p) => BAD_NEWS.test(p.title) && !DEFUSED.test(p.title))
    .map((p) => ({ post: p, severe: p.sentiment < 0 && p.coins.length === 1 && !BROAD_COINS.has(coin) }))
    .sort((a, b) => Number(b.severe) - Number(a.severe) || b.post.ts - a.post.ts);
}

/**
 * @param {object} p
 * @param {string} p.coin
 * @param {number|null} p.price  huidige koers in USD (null = geen verse koers)
 * @param {object[]} p.candles1d  dagcandles, oud → nieuw (de lopende mag erbij zitten)
 * @param {object[]} p.candles1h  1u-candles van de laatste dagen
 * @param {object[]} p.signals  signalen van de munt, nieuw → oud
 * @param {{score:number, ts:number}|null} p.pulse
 * @param {boolean} p.pumpFlag  Pulse zag de voorbije 72 u een pump & dump
 * @param {object[]} p.posts  recent nieuws
 * @param {(title:string, coin:string) => boolean} p.mentionsCoin
 * @param {object[]} p.events  komende events
 * @param {{stop:number|null, target:number|null}|null} p.limits  stop/doel omgerekend naar USD
 * @param {object} p.cfg  config.scoring.portfolio
 * @param {number} p.now
 * @returns {{ status: 'groen'|'oranje'|'rood'|'onbekend', reasons: {level:'rood'|'oranje'|'info', code:string, text:string}[], suggestedStop: number|null, missing: string[] }}
 */
export function assessPosition({ coin, price, candles1d, candles1h = [], signals = [], pulse = null, pumpFlag = false, posts = [], mentionsCoin, events = [], limits = null, cfg, now }) {
  const reasons = [];
  const missing = [];
  const red = (code, text) => reasons.push({ level: 'rood', code, text });
  const orange = (code, text) => reasons.push({ level: 'oranje', code, text });
  const info = (code, text) => reasons.push({ level: 'info', code, text });

  // Alleen gesloten dagen tellen voor "sluit onder".
  let closed = (candles1d ?? []).filter((c) => c.time + DAY <= now);
  const last = closed.at(-1);
  if (last && now - (last.time + DAY) > 2 * DAY) {
    closed = [];
    missing.push('de dagcandles zijn verouderd');
  }
  const a = closed.length ? analyzeTimeframe(closed, '1d') : null;
  if (!a && !missing.length) missing.push('te weinig dagcandles voor een technische analyse');
  if (price == null) missing.push('geen actuele koers');

  // ── Eigen stop en doel ──
  if (price != null && limits?.stop != null) {
    if (price <= limits.stop) red('stop', `Je stop-loss (${money(limits.stop)} USD) is bereikt: de koers is ${money(price)} USD.`);
    else if (price <= limits.stop * (1 + cfg.stopNearPct / 100)) orange('stop_dichtbij', `De koers (${money(price)} USD) zit vlak boven je stop-loss (${money(limits.stop)} USD).`);
  }
  if (price != null && limits?.target != null && price >= limits.target) info('doel', `Je doelprijs (${money(limits.target)} USD) is bereikt: de koers is ${money(price)} USD.`);

  let suggestedStop = null;
  if (a) {
    const dayClose = a.price;
    const closeText = `De dag sloot op ${money(dayClose)} USD`;

    // ── Steun ──
    const before = closed.slice(0, -cfg.supportLookbackDays);
    const old = strongSupport(before);
    const broken = old && dayClose < old.price * (1 - cfg.supportBreakPct / 100);
    if (broken) red('steun_gebroken', `${closeText}, onder een belangrijke steun rond ${money(old.price)} USD (${old.touches}× getest).`);
    else if (old && price != null && price < old.price * (1 - cfg.supportBreakPct / 100))
      orange('steun_dreigt', `De koers (${money(price)} USD) zakt onder de steun rond ${money(old.price)} USD, maar de dag is nog niet gesloten.`);
    const near = strongSupport(closed);
    if (!broken && near && price != null && a.indicators.atr > 0 && price >= near.price && price - near.price <= a.indicators.atr)
      orange('steun_dichtbij', `Een belangrijke steun rond ${money(near.price)} USD komt dichtbij (koers ${money(price)} USD).`);
    const support = a.levels.support[0];
    if (support && a.indicators.atr > 0) {
      const level = support.price - 0.5 * a.indicators.atr;
      if (level > 0 && (price == null || level < price)) suggestedStop = level;
    }

    // ── Invalidatieniveau van het signaal van enkele dagen geleden ──
    const end = closed.at(-1).time + DAY;
    const usable = signals.filter((s) => s.advice !== 'VERMIJDEN' && s.levels?.invalidationBelow > 0 && s.ts <= closed.at(-1).time);
    const reference = usable.find((s) => s.ts <= end - cfg.supportLookbackDays * DAY) ?? usable.at(-1);
    if (reference && dayClose < reference.levels.invalidationBelow)
      red('invalidatie', `${closeText}, onder het invalidatieniveau ${money(reference.levels.invalidationBelow)} USD van het signaal van ${dateNl(reference.ts)}.`);

    // ── Trend (EMA200 op de dagkaart) ──
    const closes = closed.map((c) => c.close);
    const ema200 = ema(closes, 200);
    const i = closes.length - 1;
    if (ema200[i] != null && closes[i] < ema200[i]) {
      let wasAbove = false;
      for (let j = i - 1; j >= Math.max(0, i - cfg.trendBreakDays); j--) if (ema200[j] != null && closes[j] >= ema200[j]) wasAbove = true;
      if (wasAbove) red('trendbreuk', `Trendbreuk: de koers is in de laatste ${cfg.trendBreakDays} dagen onder EMA200 (${money(ema200[i])} USD, dagkaart) gezakt.`);
      else orange('onder_ema200', `De koers staat al langer onder EMA200 (${money(ema200[i])} USD): de lange trend is omlaag.`);
    }

    // ── Momentum ──
    const { rsi, macdHist } = a.indicators;
    if (macdHist < 0 && rsi != null && rsi < cfg.rsiWeak) orange('momentum', `Het momentum zwakt af: MACD onder zijn signaallijn en RSI ${Math.round(rsi)} (dagkaart).`);
    else if (a.divergence?.type === 'bearish') orange('divergentie', 'Bearish RSI-divergentie op de dagkaart: de stijging verliest kracht.');
  }

  // ── Signaal, sentiment, nieuws, hype, events ──
  const signal = signals[0];
  if (signal && now - signal.ts <= 12 * HOUR) {
    if (signal.advice === 'VERMIJDEN') orange('advies', 'Het huidige signaal van Nova voor deze munt is VERMIJDEN.');
    if (signal.risk >= cfg.highRisk) orange('risico', `Sentinel ziet een hoog risico (${pct(signal.risk * 100)}).`);
  }
  if (pulse && pulse.score <= cfg.sentimentTurn && (!pulse.ts || now - pulse.ts <= 12 * HOUR))
    orange('sentiment', `Het sentiment is negatief (${Math.round(pulse.score)} op −100 tot +100).`);

  const news = badNews(coin, posts.filter((p) => now - p.ts <= cfg.newsHours * HOUR), mentionsCoin);
  if (news.length) {
    const { post, severe } = news[0];
    const text = `Negatief nieuws (${post.source}): “${post.title.slice(0, 140)}”. Lees het zelf na: dit is automatisch herkend.`;
    (severe ? red : orange)('nieuws', text);
  }

  if (pumpFlag) {
    const high = Math.max(0, ...candles1h.filter((c) => now - c.time <= 3 * DAY).map((c) => c.high));
    const drop = price != null && high > 0 ? ((high - price) / high) * 100 : null;
    if (drop != null && drop >= cfg.pumpDropPct) red('pump_dump', `Een pump & dump zakt in: eerst hype zonder nieuws, nu ${pct(drop)} onder de hoogste koers van de laatste 3 dagen.`);
    else orange('hype', 'Pulse zag hype zonder nieuws (mogelijke pump & dump). Let extra op.');
  }

  const unlock = events.find((e) => e.kind === 'unlock' && e.coin === coin && e.eventAt != null && e.eventAt >= now - DAY && e.eventAt <= now + cfg.unlockDays * DAY);
  if (unlock) orange('unlock', `Er staat een token-unlock gepland rond ${dateNl(unlock.eventAt)}: extra aanbod kan de koers drukken.`);

  const order = { rood: 0, oranje: 1, info: 2 };
  reasons.sort((x, y) => order[x.level] - order[y.level]);
  const status = reasons.some((r) => r.level === 'rood') ? 'rood' : reasons.some((r) => r.level === 'oranje') ? 'oranje' : a && price != null ? 'groen' : 'onbekend';
  return { status, reasons, suggestedStop, missing };
}
