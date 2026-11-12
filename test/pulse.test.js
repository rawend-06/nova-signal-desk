import { test } from 'node:test';
import assert from 'node:assert/strict';
import pulse, { scoreCoin } from '../src/agents/pulse.js';
import { normalizeResult } from '../src/core/agentContract.js';
import { makeContext } from './helpers.js';

const now = Date.UTC(2026, 10, 12, 12, 0, 0);
const HOUR = 3_600_000;

const item = (i, title, over = {}) => ({
  id: `rss:${i}`, kind: 'rss', source: 'CoinDesk', author: 'CoinDesk', title, text: title, url: `https://x.test/${i}`,
  ts: now - HOUR, weight: 3, trusted: true, ...over,
});

function setup({ rssItems = [], reddit = null, bluesky = null, candles } = {}) {
  const ctx = makeContext();
  const config = {
    ...ctx.config,
    accounts: { rss: [{ name: 'CoinDesk', url: 'https://x.test/rss', weight: 3 }], reddit: [{ subreddit: 'Bitcoin', weight: 1 }], bluesky: [], telegram: [] },
  };
  const sources = {
    rss: { fetch: async () => rssItems },
    cryptopanic: { configured: false },
    reddit: reddit ?? { configured: false },
    bluesky: bluesky ?? { configured: false },
  };
  const context = { sources, pulse: ctx.pulseRepo, config, candles: candles ?? ctx.candlesRepo, signal: undefined, now };
  return { ctx, context };
}

test('scoreCoin: te weinig gewicht = geen score; veel positief = positieve score met bescheiden betrouwbaarheid', () => {
  const p = (sentiment, weight = 1, kind = 'reddit') => ({ sentiment, strength: 0.8, weight, kind });
  assert.equal(scoreCoin([p(0.9)]), null);
  const r = scoreCoin(Array.from({ length: 20 }, () => p(0.8)));
  assert.ok(r.score > 40 && r.score <= 80);
  assert.ok(r.confidence <= 0.6);
  assert.equal(scoreCoin([...Array.from({ length: 10 }, () => p(0.5)), ...Array.from({ length: 10 }, () => p(-0.5))]).score, 0);
  // Meer soorten bronnen = hogere betrouwbaarheid.
  const one = scoreCoin(Array.from({ length: 10 }, () => p(0.5)));
  const two = scoreCoin([...Array.from({ length: 5 }, () => p(0.5)), ...Array.from({ length: 5 }, () => p(0.5, 1, 'rss'))]);
  assert.ok(two.confidence > one.confidence);
});

test('Pulse: nieuws → posts, score per munt, events; resultaat voldoet aan het agent-contract', async () => {
  const rssItems = [
    item(1, 'Bitcoin rally continues as institutions accumulate, very bullish breakout'),
    item(2, 'BTC surges to record high on strong inflows'),
    item(3, 'Ethereum upgrade approved, strong growth expected'),
    item(4, 'SUI faces large token unlock on December 18', { text: '$SUI unlock' }),
    item(5, 'Weather is nice today'), // geen munt
  ];
  const { ctx, context } = setup({ rssItems });
  const raw = await pulse.run(context);
  const res = normalizeResult(raw);

  assert.ok(res.coins.BTC.score > 0, 'BTC positief');
  assert.ok(res.coins.BTC.confidence > 0 && res.coins.BTC.confidence <= 0.6);
  assert.ok(res.coins.BTC.pros.length > 0);
  assert.equal(res.coins.BTC.factors.news_24h, 2);
  assert.equal(res.coins.ETH, undefined, 'één artikel is te weinig voor een score');
  assert.equal(res.meta.newPosts, 4); // bericht zonder munt niet bewaard
  assert.equal(res.meta.newEvents, 1);
  assert.ok(res.meta.skipped.some((s) => s.source === 'reddit'));
  assert.ok(res.meta.skipped.some((s) => s.source === 'bluesky'));

  const events = ctx.pulseRepo.upcomingEvents({ now });
  assert.equal(events[0].coin, 'SUI');
  assert.equal(events[0].eventAt, Date.UTC(2026, 11, 18));
});

test('Pulse: tweede run met dezelfde posts voegt niets dubbel toe', async () => {
  const rssItems = [item(1, 'Bitcoin rally, very bullish'), item(2, 'BTC surges on strong inflows')];
  const { ctx, context } = setup({ rssItems });
  assert.equal((await pulse.run(context)).meta.newPosts, 2);
  assert.equal((await pulse.run(context)).meta.newPosts, 0);
  assert.equal(ctx.pulseRepo.postsSince(0).length, 2);
});

test('Pulse: spam en duplicaten uit sociale bronnen tellen niet mee', async () => {
  const spam = Array.from({ length: 12 }, (_, i) => ({
    id: `reddit:s${i}`, kind: 'reddit', source: 'r/Bitcoin', author: `bot${i}`, title: '', text: 'Bitcoin to the moon!!! guaranteed 100x join our telegram', ts: now - HOUR, weight: 1, trusted: false,
  }));
  const real = Array.from({ length: 12 }, (_, i) => ({
    id: `reddit:r${i}`, kind: 'reddit', source: 'r/Bitcoin', author: `user${i}`, title: '', text: `Bitcoin looks bearish to me, number ${i}, expecting a dump soon`, ts: now - HOUR, weight: 1, trusted: false,
  }));
  const { ctx, context } = setup({ reddit: { configured: true, fetch: async () => [...spam, ...real] } });
  const res = normalizeResult(await pulse.run(context));
  const noisy = ctx.pulseRepo.postsSince(0).filter((p) => p.noise);
  assert.equal(noisy.length, 12);
  assert.ok(res.coins.BTC.score < 0, 'enkel de echte (negatieve) posts tellen');
  assert.equal(res.coins.BTC.factors.mentions_24h, 12);
});

test('Pulse: hype zonder nieuws geeft pump & dump-waarschuwing en dempt positieve score', async () => {
  // Historie: 4 rustige dagen (3 vermeldingen/dag), vandaag plots 30 positieve posts zonder nieuws.
  const { ctx, context } = setup({
    reddit: {
      configured: true,
      fetch: async () =>
        Array.from({ length: 30 }, (_, i) => ({
          id: `reddit:h${i}`, kind: 'reddit', source: 'r/Bitcoin', author: `u${i}`, title: '', text: `DOGE is bullish, huge rally incoming, post ${i}, strong breakout`, ts: now - HOUR, weight: 1, trusted: false,
        })),
    },
  });
  for (let d = 1; d <= 4; d++) {
    const day = new Date(now - d * 864e5).toISOString().slice(0, 10);
    ctx.db.prepare('INSERT INTO mentions_daily (coin, day, mentions, weighted, news) VALUES (?, ?, 3, 3, 0)').run('DOGE', day);
  }
  const res = normalizeResult(await pulse.run(context));
  assert.ok(res.meta.pumpDump.includes('DOGE'));
  assert.ok(res.meta.spikes.some((s) => s.coin === 'DOGE'));
  assert.ok(res.coins.DOGE.warnings.some((w) => /pump & dump/i.test(w)));
  assert.equal(res.coins.DOGE.factors.pump_dump, 1);
  // Ongedempt zou dit > 60 zijn.
  assert.ok(res.coins.DOGE.score < 40);
});

test('Pulse: één kapotte bron blokkeert de rest niet; alles kapot = fout', async () => {
  const ok = [item(1, 'Bitcoin rally, very bullish'), item(2, 'BTC surges on strong inflows')];
  const { context } = setup({ rssItems: ok, reddit: { configured: true, fetch: async () => { throw new Error('Reddit HTTP 429'); } } });
  const res = await pulse.run(context);
  assert.ok(res.meta.sources.find((s) => s.source === 'reddit:r/Bitcoin').failed === 1);
  assert.equal(res.meta.newPosts, 2);

  const broken = setup({});
  broken.context.sources.rss.fetch = async () => { throw new Error('geen netwerk'); };
  await assert.rejects(() => pulse.run(broken.context), /Alle nieuws- en sentimentbronnen faalden/);
});

test('Pulse: berichten ouder dan 3 dagen worden genegeerd', async () => {
  const { ctx, context } = setup({ rssItems: [item(1, 'Bitcoin rally, very bullish', { ts: now - 5 * 864e5 })] });
  const res = await pulse.run(context);
  assert.equal(res.meta.newPosts, 0);
  assert.equal(ctx.pulseRepo.postsSince(0).length, 0);
});

test('Pulse-repo: opschonen verwijdert oude posts en dagcijfers', () => {
  const { ctx } = setup();
  const repo = ctx.pulseRepo;
  repo.savePosts([{ id: 'a', kind: 'rss', source: 's', text: 't', ts: now - 20 * 864e5, weight: 1, sentiment: 0, strength: 0, coins: ['BTC'], noise: null }], now);
  repo.savePosts([{ id: 'b', kind: 'rss', source: 's', text: 't', ts: now - 1 * 864e5, weight: 1, sentiment: 0, strength: 0, coins: ['BTC'], noise: null }], now);
  assert.ok(repo.purgeOlderThan(now - 14 * 864e5) >= 1);
  assert.deepEqual(repo.postsSince(0).map((p) => p.id), ['b']);
});
