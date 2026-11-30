// Pulse — nieuws en sentiment (fase 3).
//
// Elke run (standaard elke 30 min, en mee in de volledige ronde):
//   1. haalt nieuws en posts op: RSS (altijd), Reddit/Bluesky/CryptoPanic (alleen met sleutels in .env),
//   2. herkent per post de munt(en) ($TICKER, naam), berekent het sentiment (lexicon, geen AI nodig),
//      past de ruisfilter toe (bots/spam/duplicaten) en bewaart alles,
//   3. detecteert events (unlocks, conferenties, CPI/Fed) uit nieuws,
//   4. berekent per munt over de laatste 24 u een gewogen sentiment-score, mention-spikes en een
//      pump & dump-waarschuwing (hype zonder nieuws én zonder meer volume).
// Bronnen wegen mee volgens config/accounts.yaml; anonieme posts tellen als 1. Met te weinig data geeft Pulse
// géén score voor die munt (geen gokwerk). Een bron die faalt of ontbreekt staat in meta.sources / meta.skipped.
import { QUOTE_LABELS } from '../llm/untrusted.js';
import { scoreSentiment } from '../sentiment/lexicon.js';
import { createTickerMatcher } from '../sentiment/tickers.js';
import { detectNoise, normalizeForDedupe } from '../sentiment/noise.js';
import { detectEvents } from '../sentiment/events.js';
import { mentionSpike, pumpDumpCheck } from '../sentiment/spikes.js';

const DAY = 864e5;
const WINDOW_MS = DAY; // sentiment over de laatste 24 u
const KEEP_NEW_POSTS_FOR_MS = 3 * DAY; // oudere posts uit een feed negeren we
const MIN_WEIGHT_FOR_SCORE = 3; // onder dit totaalgewicht geen score
const MIN_POSTS_FOR_SCORE = 2; // en nooit op basis van één enkel bericht
const CONCURRENCY = 3;

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const round = (v, d = 3) => Math.round(v * 10 ** d) / 10 ** d;
const errMsg = (e) => String(e?.message ?? e).slice(0, 160);

async function pool(items, limit, fn) {
  const out = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++];
      try {
        out.push({ item, value: await fn(item) });
      } catch (error) {
        out.push({ item, error });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** Volume van de laatste 3 uur t.o.v. het gemiddelde van de 24 uur daarvoor; null als volume onbekend is. */
function volumeRatio(candles, symbol) {
  if (!candles) return null;
  const rows = candles.get(symbol, '1h', 30);
  if (rows.length < 12) return null;
  const vols = rows.map((r) => r.volume);
  if (vols.every((v) => !v)) return null; // fallback-candles hebben geen volume
  const recent = vols.slice(-3);
  const before = vols.slice(0, -3).slice(-24);
  const avgBefore = before.reduce((s, v) => s + v, 0) / before.length;
  if (!avgBefore) return null;
  return recent.reduce((s, v) => s + v, 0) / recent.length / avgBefore;
}

/**
 * Berekent de Pulse-uitkomst voor één munt uit de posts van de laatste 24 u (zonder ruis).
 * Pure functie, los getest.
 */
export function scoreCoin(posts) {
  let wSum = 0;
  let wsSum = 0;
  const kinds = new Set();
  for (const p of posts) {
    // Posts zonder uitgesproken woorden tellen mee als "neutraal" (dempen de score), maar licht.
    const w = p.weight * (0.4 + 0.6 * Math.min(1, p.strength * 2));
    wSum += w;
    wsSum += w * p.sentiment;
    kinds.add(p.kind === 'cryptopanic' ? 'rss' : p.kind);
  }
  if (posts.length < MIN_POSTS_FOR_SCORE || wSum < MIN_WEIGHT_FOR_SCORE) return null;
  const mean = wsSum / wSum;
  const shrink = wSum / (wSum + 6); // weinig data → score trekt naar 0
  const score = clamp(100 * mean * shrink, -80, 80);
  const diversity = kinds.size >= 2 ? 1 : 0.8;
  const confidence = (0.1 + 0.5 * (wSum / (wSum + 15))) * diversity;
  return { score: round(score, 1), confidence: round(confidence), mean: round(mean), weight: round(wSum, 1), sources: kinds.size };
}

function highlights(posts) {
  const rank = (p) => p.weight * Math.abs(p.sentiment) * (0.5 + p.strength);
  // Deze redenen citeren externe tekst: llm/untrusted.js houdt ze uit de AI-invoer.
  const label = (p) => `${QUOTE_LABELS[p.kind] ?? p.kind} (${p.source}): ${(p.title || p.text).slice(0, 110)}`;
  const pros = posts.filter((p) => p.sentiment > 0.25).sort((a, b) => rank(b) - rank(a)).slice(0, 3);
  const cons = posts.filter((p) => p.sentiment < -0.25).sort((a, b) => rank(b) - rank(a)).slice(0, 3);
  return { pros: pros.map(label), cons: cons.map(label) };
}

export default {
  name: 'pulse',
  description: 'Nieuws en sociaal sentiment (RSS, Reddit, Bluesky), mention-spikes, pump & dump-waarschuwing en events.',
  icon: '📰',
  schedule: '*/30 * * * *', // sentiment elke 30 minuten
  dependsOn: [],
  usesAI: false, // sentiment via lexicon, niet via Ollama (zuinige modus)
  timeoutMs: 100_000,
  defaultWeight: 1,

  async run(context) {
    const { sources, pulse, config, candles, signal, now } = context;
    if (!sources?.rss || !pulse) throw new Error('Pulse mist bronnen of opslag in de context.');

    const coinCfg = config.coins.coins;
    const match = createTickerMatcher(coinCfg);
    const known = new Set(coinCfg.map((c) => c.symbol));
    const accounts = config.accounts;

    // ── 1. Ophalen ──
    const skipped = []; // { source, reason }
    const tasks = []; // { source, run }
    for (const feed of accounts.rss) tasks.push({ source: `rss:${feed.name}`, run: () => sources.rss.fetch(feed, { signal, now }) });
    if (sources.cryptopanic?.configured) tasks.push({ source: 'cryptopanic', run: () => sources.cryptopanic.fetch({ signal }) });
    else skipped.push({ source: 'cryptopanic', reason: 'geen CRYPTOPANIC_API_KEY (optioneel)' });

    if (sources.reddit?.configured) for (const sub of accounts.reddit) tasks.push({ source: `reddit:r/${sub.subreddit}`, run: () => sources.reddit.fetch(sub, { signal }) });
    else skipped.push({ source: 'reddit', reason: 'geen REDDIT_* in .env' });

    if (sources.bluesky?.configured) {
      for (const acc of accounts.bluesky) tasks.push({ source: `bluesky:${acc.handle}`, run: () => sources.bluesky.feed(acc, { signal }) });
      for (const c of coinCfg) {
        const query = c.name.length >= 4 && !/^(sui|floki|pepe|bonk|stellar|hedera)$/i.test(c.name) ? c.name : `$${c.symbol}`;
        tasks.push({ source: 'bluesky:zoeken', run: () => sources.bluesky.search(query, { signal }) });
      }
    } else skipped.push({ source: 'bluesky', reason: 'geen BLUESKY_HANDLE/BLUESKY_APP_PASSWORD in .env' });

    if (accounts.telegram.length) skipped.push({ source: 'telegram', reason: 'nog niet ondersteund (zie PROGRESS.md)' });

    const fetched = await pool(tasks, CONCURRENCY, (t) => t.run());
    const sourceStats = new Map(); // naam → { ok, failed, posts, error }
    const incoming = [];
    for (const r of fetched) {
      // Bluesky-zoekopdrachten tellen we samen onder één naam.
      const name = r.item.source.startsWith('rss:') || r.item.source.startsWith('reddit:') ? r.item.source : r.item.source.split(':').slice(0, 2).join(':');
      const st = sourceStats.get(name) ?? { source: name, ok: 0, failed: 0, posts: 0, error: null };
      sourceStats.set(name, st);
      if (r.error) {
        st.failed += 1;
        st.error = errMsg(r.error);
      } else {
        st.ok += 1;
        st.posts += r.value.length;
        incoming.push(...r.value);
      }
    }
    const stats = [...sourceStats.values()];
    const attempted = fetched.length;
    if (attempted > 0 && fetched.every((r) => r.error))
      throw new Error(`Alle nieuws- en sentimentbronnen faalden: ${stats.slice(0, 3).map((s) => `${s.source}: ${s.error}`).join(' | ')}`);

    // ── 2. Verwerken: munten, sentiment, ruis, events ──
    const state = { seen: new Map() };
    for (const p of pulse.postsSince(now - DAY)) if (!p.noise) state.seen.set(normalizeForDedupe(p.text), p.author ?? '');

    const fresh = [];
    const events = [];
    const dupIds = new Set();
    // Oudste eerst, zodat "het origineel" bij duplicaten de eerste is.
    for (const raw of incoming.sort((a, b) => a.ts - b.ts)) {
      if (dupIds.has(raw.id) || now - raw.ts > KEEP_NEW_POSTS_FOR_MS) continue;
      dupIds.add(raw.id);
      if (pulse.has(raw.id)) continue;
      const hay = `${raw.title ?? ''} ${raw.text}`;
      const coins = [...new Set([...match(hay), ...(raw.coinsHint ?? []).filter((c) => known.has(c))])];
      events.push(...detectEvents(raw, coins));
      if (!coins.length) continue; // geen munt genoemd → niet bewaard (events zijn al apart vastgelegd)
      const { score, strength } = scoreSentiment(hay);
      const noise = detectNoise({ ...raw, coins }, state);
      fresh.push({
        id: raw.id, kind: raw.kind, source: raw.source, author: raw.author ?? null, title: raw.title || null,
        text: raw.text, url: raw.url ?? null, ts: raw.ts, weight: raw.weight, sentiment: score, strength, coins, noise,
      });
    }
    const added = pulse.savePosts(fresh, now);
    const addedEvents = pulse.saveEvents(events);
    pulse.rebuildMentions(now - 2 * DAY);

    // ── 3. Per munt scoren ──
    const recent = pulse.postsSince(now - WINDOW_MS).filter((p) => !p.noise);
    const today = new Date(now).toISOString().slice(0, 10);
    const fromDay = new Date(now - 8 * DAY).toISOString().slice(0, 10);
    const coins = {};
    const spikes = [];
    const pumpDump = [];
    const noData = [];
    let historyShort = 0;

    for (const { symbol } of coinCfg) {
      const posts = recent.filter((p) => p.coins.includes(symbol));
      const scored = scoreCoin(posts);
      const news24h = posts.filter((p) => p.kind === 'rss' || p.kind === 'cryptopanic').length;
      const spike = mentionSpike(posts.length, pulse.previousDays(symbol, today, fromDay));
      if (!spike.enoughHistory) historyShort += 1;
      if (spike.spike) spikes.push({ coin: symbol, ratio: spike.ratio, mentions: posts.length });
      if (!scored) {
        noData.push(symbol);
        continue;
      }

      const pd = pumpDumpCheck(spike, { mentions24h: posts.length, news24h, sentiment: scored.mean }, volumeRatio(candles, symbol));
      const { pros, cons } = highlights(posts);
      const warnings = [];
      let { score, confidence } = scored;
      if (pd.warn) {
        pumpDump.push(symbol);
        warnings.push(pd.reason);
        cons.unshift('Hype zonder nieuws of extra volume: kans op pump & dump');
        if (score > 0) score = round(score * 0.4, 1); // positief sentiment weegt hier niet mee
        confidence = round(confidence * 0.7);
      }
      if (spike.spike && !pd.warn) warnings.push(`Veel meer vermeldingen dan normaal (×${spike.ratio} t.o.v. gemiddeld ${spike.baseline}/dag).`);
      if (scored.sources < 2) warnings.push('Sentiment komt uit slechts één soort bron.');

      coins[symbol] = {
        score, confidence, pros, cons, warnings,
        factors: {
          sentiment: scored.mean,
          mentions_24h: posts.length,
          news_24h: news24h,
          weight_24h: scored.weight,
          ...(spike.ratio != null ? { mention_ratio: spike.ratio } : {}),
          pump_dump: pd.warn ? 1 : 0,
        },
      };
    }

    return {
      coins,
      meta: {
        newPosts: added,
        newEvents: addedEvents,
        analyzedPosts: recent.length,
        sources: stats.slice(0, 20),
        skipped,
        spikes: spikes.slice(0, 10),
        pumpDump,
        missing: noData,
        ...(historyShort === coinCfg.length ? { spikeNote: 'Nog te weinig geschiedenis (< 3 dagen) voor mention-spikes; die bouwt zich vanzelf op.' } : {}),
        ...(Object.keys(coins).length === 0 ? { note: 'Nog te weinig berichten per munt voor een sentiment-score.' } : {}),
      },
    };
  },
};
