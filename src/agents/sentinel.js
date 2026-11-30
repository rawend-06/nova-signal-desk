// Sentinel — risico (fase 4). Later ook scam-checks en portfolio-bewaking.
//
// Per munt een risico van 0 (laag) tot 1 (zeer hoog), opgebouwd uit losse factoren (elk 0–1):
//   volatiliteit (ATR in % van de koers) · liquiditeit (marktkapitalisatie, volume/marktkap) · meme-status ·
//   BTC-trend · Fear & Greed-extremen · komende token-unlocks · macro-events (CPI/Fed) · pump & dump (Pulse) ·
//   extreme beweging in 24 u.
// Combinatie: risico = 1 − Π(1 − gewicht × factor), met de gewichten uit config/scoring.yaml (risk.factors).
// Ontbreekt de data voor een factor, dan telt die niet mee en daalt de betrouwbaarheid (geen gokwerk).
//
// Contract: score = −risico × 100 (Sentinel geeft alleen aftrek, nooit een koopsignaal); het scoringsmodel
// gebruikt `factors.risk` rechtstreeks en telt Sentinel niet mee in het gemiddelde van de andere agents.
// Fase 8: het geleerde model (context.model) kan het gewicht van elke risicofactor per munttype en
// marktfase bijstellen (nooit boven 1).
import { coinType, marketPhase, multiplierFor, RISK_KEYS } from '../learning/segments.js';

const DAY = 864e5;
const TF_TO_DAILY = { '1d': 1, '4h': Math.sqrt(6), '1h': Math.sqrt(24) }; // ATR omrekenen naar "per dag"

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const round = (v, d = 3) => Math.round(v * 10 ** d) / 10 ** d;
const lin = (v, lo, hi) => clamp01((v - lo) / (hi - lo)); // 0 bij lo, 1 bij hi
const pct = (v) => `${v.toFixed(1).replace('.', ',')}%`;
const fmtUsd = (v) => (v >= 1e9 ? `${(v / 1e9).toFixed(1).replace('.', ',')} mld USD` : `${Math.round(v / 1e6)} mln USD`);
const fmtDate = (t) => new Date(t).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', timeZone: 'Europe/Brussels' });

/** Combineert factoren { naam: { value 0–1, weight 0–1 } } tot één risico. */
export function combineRisk(factors) {
  let keep = 1;
  for (const { value, weight } of Object.values(factors)) keep *= 1 - clamp01(weight) * clamp01(value);
  return round(1 - keep);
}

/**
 * Pure berekening voor één munt (los getest).
 * @returns {{ risk: number, known: string[], unknown: string[], factors: Record<string,{value:number, weight:number}>, pros: string[], cons: string[], warnings: string[] }}
 */
export function assessCoin({ symbol, meme, market, level, btcTrend, fearGreed, events, pumpDump, now, cfg }) {
  const W = cfg.factors;
  const L = cfg.limits;
  const factors = {};
  const unknown = [];
  const pros = [];
  const cons = [];
  const warnings = [];
  const add = (name, value) => (factors[name] = { value: round(clamp01(value)), weight: W[name] });

  // Volatiliteit
  if (level?.atr && level?.price) {
    const atrPct = (level.atr / level.price) * 100 * (TF_TO_DAILY[level.tf] ?? 1);
    const v = lin(atrPct, L.atrPctLow, L.atrPctHigh);
    add('volatility', v);
    if (v >= 0.6) cons.push(`Hoge volatiliteit (dagelijkse ATR ≈ ${pct(atrPct)})`);
    else if (v <= 0.15) pros.push(`Rustige koers (dagelijkse ATR ≈ ${pct(atrPct)})`);
  } else unknown.push('volatiliteit');

  // Liquiditeit
  if (market?.cap) {
    let v = market.cap < L.capSmall ? 1 : market.cap < L.capMedium ? 0.5 : 0;
    const vtc = market.vol ? market.vol / market.cap : null;
    if (vtc != null && vtc < L.minVolumeToCap) v = Math.max(v, 0.6);
    add('liquidity', v);
    if (market.cap < L.capSmall) cons.push(`Kleine marktkapitalisatie (${fmtUsd(market.cap)})`);
    else if (vtc != null && vtc < L.minVolumeToCap) cons.push(`Dunne handel (volume ${pct(vtc * 100)} van de marktkap per dag)`);
    else if (market.cap >= L.capMedium * 5) pros.push(`Grote, liquide munt (${fmtUsd(market.cap)})`);
  } else unknown.push('liquiditeit');

  // Meme-status (altijd bekend uit de config)
  add('meme', meme ? 1 : 0);
  if (meme) cons.push('Meme coin: koers drijft vooral op hype');

  // BTC-trend (geldt voor de hele markt)
  if (btcTrend != null) {
    const v = clamp01(-btcTrend);
    add('btcTrend', v);
    if (v >= 0.4) cons.push(symbol === 'BTC' ? 'Dalende trend op het dagniveau' : 'Bitcoin zit in een dalende trend (sleept altcoins mee)');
  } else unknown.push('BTC-trend');

  // Fear & Greed
  if (fearGreed != null) {
    let v = 0;
    if (fearGreed >= L.greedExtreme) v = lin(fearGreed, L.greedExtreme - 5, 100);
    else if (fearGreed <= L.fearExtreme) v = 0.6 * lin(-fearGreed, -L.fearExtreme - 5, 0);
    add('fearGreed', v);
    if (fearGreed >= L.greedExtreme) cons.push(`Extreme hebzucht in de markt (Fear & Greed ${fearGreed}): kans op correctie`);
    else if (fearGreed <= L.fearExtreme) warnings.push(`Extreme angst in de markt (Fear & Greed ${fearGreed}): grote schommelingen mogelijk`);
  } else unknown.push('Fear & Greed');

  // Events: unlocks voor deze munt, macro voor iedereen
  if (events) {
    const soon = (e, days) => e.eventAt != null && e.eventAt >= now - DAY && e.eventAt <= now + days * DAY;
    const unlock = events.find((e) => e.kind === 'unlock' && e.coin === symbol && soon(e, L.unlockDays));
    if (unlock) {
      const daysLeft = Math.max(0, (unlock.eventAt - now) / DAY);
      add('unlock', 1 - 0.5 * (daysLeft / L.unlockDays));
      cons.push(`Token-unlock rond ${fmtDate(unlock.eventAt)} (extra aanbod)`);
    } else add('unlock', 0);
    const macro = events.find((e) => e.kind === 'macro' && soon(e, L.macroDays));
    if (macro) {
      add('macro', 1);
      warnings.push(`Macro-event rond ${fmtDate(macro.eventAt)}: ${macro.title.slice(0, 90)}`);
    } else add('macro', 0);
  } else unknown.push('events');

  // Pump & dump-waarschuwing van Pulse
  if (pumpDump != null) {
    add('pumpDump', pumpDump ? 1 : 0);
    if (pumpDump) cons.push('Pulse ziet hype zonder nieuws of volume (mogelijke pump & dump)');
  } else unknown.push('sociale hype (Pulse)');

  // Extreme beweging in 24 u
  if (market?.ch24 != null) {
    const v = lin(Math.abs(market.ch24), L.extremeMovePct * 0.66, L.extremeMovePct * 1.5);
    add('extremeMove', v);
    if (Math.abs(market.ch24) >= L.extremeMovePct) cons.push(`Extreme beweging in 24 u (${market.ch24 > 0 ? '+' : ''}${pct(market.ch24)})`);
  } else unknown.push('24u-beweging');

  if (unknown.length) warnings.push(`Risico zonder data voor: ${unknown.join(', ')}`);
  const risk = combineRisk(factors);
  if (risk <= 0.2 && !cons.length) pros.push('Weinig risicofactoren');
  return { risk, known: Object.keys(factors), unknown, factors, pros, cons, warnings };
}

export const riskLabel = (r) => (r >= 0.7 ? 'hoog' : r >= 0.4 ? 'middel' : 'laag');

export default {
  name: 'sentinel',
  description: 'Risico: volatiliteit, liquiditeit, meme-status, BTC-trend, Fear & Greed, unlocks, macro-events en pump & dump.',
  icon: '🛡️',
  schedule: null, // draait mee in de volledige ronde
  dependsOn: ['radar', 'trendline'],
  optionalDeps: ['pulse'], // pump & dump-info als Pulse lukte; anders gewoon zonder
  usesAI: false,
  timeoutMs: 30_000,
  defaultWeight: 1, // gewicht = hoe zwaar het risico van de eindscore afgaat (× risk.penalty)

  async run(context) {
    const { results, config, pulse, now } = context;
    const cfg = config.scoring.risk;
    const market = results.radar?.meta?.market ?? {};
    const global = results.radar?.meta?.global ?? {};
    const levels = results.trendline?.meta?.levels ?? {};
    const btc = results.trendline?.coins?.BTC?.factors;
    const btcTrend = btc ? (btc.trend_1d ?? btc.score_1d ?? btc.trend_4h ?? null) : null;
    const fearGreed = Number.isFinite(global.fearGreed) ? global.fearGreed : null;
    const pulseCoins = results.pulse?.coins ?? null;
    let events = null;
    try {
      events = pulse ? pulse.upcomingEvents({ now, sinceMs: 30 * DAY, limit: 300 }) : null;
    } catch (err) {
      context.log?.warn('Events niet leesbaar', { err });
    }

    const phase = marketPhase(btcTrend);
    const params = context.model?.params;
    const cfgFor = (meme) => {
      const type = coinType(meme);
      const factors = Object.fromEntries(RISK_KEYS.map((k) => [k, Math.min(1, cfg.factors[k] * multiplierFor(params, type, phase, `risk.${k}`))]));
      return { ...cfg, factors };
    };

    const coins = {};
    for (const c of config.coins.coins) {
      if (!context.coins.includes(c.symbol)) continue;
      const m = market[c.symbol];
      const level = levels[c.symbol];
      if (!m && !level) continue; // niets bekend over deze munt → geen risico-oordeel
      const a = assessCoin({
        symbol: c.symbol,
        meme: c.meme,
        market: m,
        level,
        btcTrend,
        fearGreed,
        events,
        pumpDump: pulseCoins ? (pulseCoins[c.symbol]?.factors?.pump_dump ?? 0) === 1 : null,
        now,
        cfg: cfgFor(c.meme),
      });
      const total = a.known.length + a.unknown.length;
      coins[c.symbol] = {
        score: -Math.round(a.risk * 100),
        confidence: round(0.2 + 0.7 * (a.known.length / total)),
        pros: a.pros,
        cons: a.cons,
        warnings: a.warnings,
        factors: { risk: a.risk, ...Object.fromEntries(Object.entries(a.factors).map(([k, f]) => [`risk_${k}`, f.value])) },
      };
    }

    return {
      coins,
      meta: {
        btcTrend: btcTrend == null ? null : round(btcTrend),
        fearGreed,
        pulseAvailable: pulseCoins != null,
        macroEvents: (events ?? []).filter((e) => e.kind === 'macro' && e.eventAt && e.eventAt >= now - DAY).slice(0, 5).map((e) => ({ title: e.title.slice(0, 120), eventAt: e.eventAt })),
        ...(Object.keys(coins).length === 0 ? { note: 'Geen markt- of koersdata: geen risico-oordeel mogelijk.' } : {}),
      },
    };
  },
};
