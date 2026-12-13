// Fase 12 (radar voor nieuwe munten) en fase 13 (hype-modus).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/auth/password.js';
import { judge, rejectReason, tuneStrictness } from '../src/discovery/evaluate.js';
import { safeLabel } from '../src/discovery/service.js';
import { findAnnouncements, officialAddress } from '../src/hype/detect.js';
import { sellSignals, launchShape, suggestTrail } from '../src/hype/signals.js';
import { mergePairs } from '../src/sources/discovery.js';
import { loadConfigFiles } from '../src/config/files.js';
import { makeContext } from './helpers.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const config = loadConfigFiles();
const cfg = config.scoring.discovery;
const hypeCfg = config.scoring.hype;

const GOOD = '0x1111111111111111111111111111111111111111';
const SCAM = '0x2222222222222222222222222222222222222222';
const POOR = '0x3333333333333333333333333333333333333333';
const FAKE = '0x4444444444444444444444444444444444444444';
const CLEAN = {
  is_honeypot: '0', buy_tax: '0', sell_tax: '0', is_mintable: '0', is_open_source: '1', holder_count: '5000', creator_percent: '0.02',
  lp_holders: [{ address: '0x000000000000000000000000000000000000dead', percent: '1' }],
  holders: [{ address: '0x9999', percent: '0.1' }],
};

/** Nagemaakte bronnen: per adres in te stellen wat er terugkomt. */
function fakes() {
  const state = {
    profiles: [],
    market: new Map(),
    security: new Map(),
    exchanges: [],
    page: '',
    search: [],
    fail: false,
  };
  const set = (address, over = {}, born = Date.now() - 2 * DAY) =>
    state.market.set(address, { chain: 'ethereum', address, symbol: 'NEW', name: 'New Token', priceUsd: 1, liquidityUsd: 500_000, volume24hUsd: 400_000, volumeH1Usd: 50_000, buysH1: 100, sellsH1: 80, createdAt: born, websites: ['https://voorbeeld.test/'], socials: [], ...over });
  const sources = {
    fx: { eurUsdOn: async () => ({ eurPerUsd: 0.9 }) },
    discovery: {
      profiles: async () => state.profiles,
      newPools: async () => [],
      tokens: async (chain, addresses) => {
        if (state.fail) throw new Error('bron plat');
        return new Map(addresses.filter((a) => state.market.has(a)).map((a) => [a, state.market.get(a)]));
      },
      exchanges: async () => state.exchanges,
      page: async () => state.page,
    },
    scam: {
      search: async () => state.search,
      pairs: async (address) => [{ chain: 'ethereum', address, pairAddress: '0x55', symbol: 'NEW', name: 'New Token', liquidityUsd: 500_000, createdAt: Date.now() - 2 * DAY }],
      security: async (chain, address) => state.security.get(address) ?? CLEAN,
      pools: async () => [],
      contracts: async () => [],
    },
  };
  return { state, set, sources };
}

function setup() {
  const fake = fakes();
  const ctx = makeContext({ sources: fake.sources });
  ctx.marketRepo.saveGlobal({ ts: Date.now(), eurPerUsd: 0.9 });
  const sent = (kind) => ctx.db.prepare('SELECT text FROM notifications WHERE kind = ?').all(kind).map((r) => r.text);
  return { ctx, sent, ...fake };
}

// ── Radar voor nieuwe munten ──

test('grof filter en beoordeling: nooit "veilig", alleen interessant als alles klopt', () => {
  const token = { liquidityUsd: 500_000, volume24hUsd: 400_000, createdAt: Date.now() - 2 * DAY, websites: ['https://x.test'], socials: [] };
  assert.equal(rejectReason(token, cfg), null);
  assert.match(rejectReason({ ...token, liquidityUsd: 10 }, cfg), /Liquiditeit te laag/);
  assert.match(rejectReason({ ...token, createdAt: Date.now() - 30 * DAY }, cfg), /Niet nieuw/);
  assert.match(rejectReason(null, cfg), /Geen handelspaar/);

  const scam = { level: 'geen_vlaggen', verdict: 'x', checks: [{ key: 'honeypot', level: 'ok', text: '' }] };
  const good = judge({ scam, token, holders: 5000, exchanges: [], cfg });
  assert.equal(good.verdict, 'interessant');
  assert.match(good.advice, /meeste nieuwe tokens/);
  assert.doesNotMatch(JSON.stringify(good), /veilig|zeker goed/i);
  assert.ok(good.risks.length);
  assert.equal(judge({ scam, token, holders: null, cfg }).verdict, 'hoog_risico');
  assert.equal(judge({ scam, token: { ...token, websites: [] }, holders: 5000, cfg }).verdict, 'hoog_risico');
  assert.equal(judge({ scam, token, holders: 5000, cfg, strictness: 3 }).verdict, 'interessant');
  assert.equal(judge({ scam, token, holders: 2000, cfg, strictness: 3 }).verdict, 'hoog_risico');
  assert.equal(judge({ scam: { ...scam, checks: [{ key: 'honeypot', level: 'bad', text: '' }] }, token, holders: 5000, cfg }).verdict, 'oplichting');
  // Een munt van één dag oud kan 🟡 halen: de leeftijd alleen is geen afkeuring.
  const young = { ...scam, level: 'verhoogd', checks: [...scam.checks, { key: 'age', level: 'bad', text: 'jong' }] };
  const judged = judge({ scam: young, token, holders: 5000, cfg });
  assert.equal(judged.verdict, 'interessant');
  assert.equal(judged.risks[0], 'jong');
  assert.equal(safeLabel('Win op t.me/x nu www.scam.com'), 'Win op  nu');
});

test('paren samenvoegen: liquiditeit optellen, koers van het grootste paar, alleen https-links', () => {
  const p = (liq, price, extra = {}) => ({ baseToken: { address: GOOD, symbol: 'NEW', name: 'New' }, liquidity: { usd: liq }, priceUsd: price, volume: { h24: 10, h1: 1 }, txns: { h1: { buys: 2, sells: 3 } }, pairCreatedAt: liq, ...extra });
  const t = mergePairs('ethereum', GOOD, [p(100, '1'), p(900, '2', { info: { websites: [{ url: 'http://x.test' }, { url: 'https://y.test' }] } }), { baseToken: { address: SCAM } }]);
  assert.equal(t.liquidityUsd, 1000);
  assert.equal(t.priceUsd, 2);
  assert.equal(t.createdAt, 100);
  assert.equal(t.sellsH1, 6);
  assert.deepEqual(t.websites, ['https://y.test']);
  assert.equal(mergePairs('ethereum', POOR, []), null);
});

test('radar: ontdekt, wacht 24 uur, filtert, controleert en meldt alleen 🟡', async () => {
  const { ctx, state, set, sent } = setup();
  state.profiles = [GOOD, SCAM, POOR].map((address) => ({ chain: 'ethereum', address, source: 'test', createdAt: null }));
  set(GOOD);
  set(SCAM, { symbol: 'BAD' });
  set(POOR, { liquidityUsd: 100 });
  state.security.set(SCAM, { ...CLEAN, is_honeypot: '1' });

  const now = Date.now();
  assert.deepEqual(await ctx.discovery.run(now), { seen: 3, candidates: 0, judged: 0, notified: 0, measured: 0 }, 'nog geen 24 uur gezien');
  const later = now + 25 * HOUR;
  const result = await ctx.discovery.run(later);
  assert.equal(result.seen, 0);
  assert.equal(result.candidates, 2);
  assert.equal(result.judged, 2);
  assert.equal(result.notified, 1);

  const o = ctx.discovery.overview();
  assert.equal(o.counts.afgekeurd, 1);
  assert.match(o.rejected[0].reason, /Liquiditeit te laag/);
  assert.deepEqual(o.judged.map((t) => t.verdict).sort(), ['interessant', 'oplichting']);
  const [text] = sent('radar_token');
  assert.match(text, /🟡 Interessant om te volgen: NEW/);
  assert.match(text, /meeste nieuwe tokens[\s\S]*Geen financieel advies/);
  await ctx.discovery.run(later + HOUR);
  assert.equal(sent('radar_token').length, 1, 'niet nog eens');

  // Na 1 dag gemeten; verdwijnt het paar, dan telt dat als -100%.
  state.market.delete(GOOD);
  assert.equal((await ctx.discovery.run(later + DAY + HOUR)).measured, 1);
  assert.equal(ctx.discovery.overview().outcomes[0].median, -100);
});

test('radar: bij een uitgevallen bron wordt niets afgekeurd', async () => {
  const { ctx, state, set } = setup();
  state.profiles = [{ chain: 'ethereum', address: GOOD, source: 'test', createdAt: null }];
  set(GOOD);
  const now = Date.now();
  await ctx.discovery.run(now);
  state.fail = true;
  await ctx.discovery.run(now + 25 * HOUR);
  assert.deepEqual(ctx.discovery.overview().counts, { wacht: 1 });
});

test('leren: slechte 🟡-resultaten maken de drempels strenger, nooit losser dan de config', () => {
  const bad = Array(20).fill(-80);
  assert.equal(tuneStrictness(bad, 1).strictness, 1.25);
  assert.equal(tuneStrictness(Array(20).fill(20), 1).strictness, 1);
  assert.equal(tuneStrictness(Array(20).fill(20), 1.25).strictness, 1);
  assert.equal(tuneStrictness(Array(5).fill(-80), 1).changed, false);
  const { ctx } = setup();
  for (let i = 0; i < 20; i++) ctx.db.prepare('INSERT INTO radar_outcomes VALUES (?, ?, 7, ?, -90)').run('ethereum', `0x${i}`, Date.now());
  assert.equal(ctx.discovery.learn().changed, true);
  assert.equal(ctx.discovery.overview().strictness, 1.25);
  assert.equal(ctx.db.prepare("SELECT COUNT(*) AS n FROM learning_log WHERE status = 'radar'").get().n, 1);
});

// ── Hype-modus ──

const post = (over) => ({ id: `p${Math.random()}`, kind: 'rss', source: 'a', author: null, title: 'Trump announces official meme coin launch', text: '', url: 'https://nieuws.test/1', ts: Date.now() - HOUR, weight: 1, sentiment: 0, strength: 0, coins: [], noise: null, ...over });

test('aankondiging: twee bronnen of het officiële account; contract alleen als er precies één adres is', () => {
  const names = [{ name: 'Trump', bluesky: ['trump.bsky.social'] }];
  assert.equal(findAnnouncements([post({})], names).length, 0, 'één bron is te weinig');
  assert.equal(findAnnouncements([post({}), post({ source: 'b' })], names)[0].sources, 2);
  assert.equal(findAnnouncements([post({ kind: 'bluesky', author: 'trump.bsky.social', title: null, text: 'Our official token launches now' })], names)[0].fromOfficial, true);
  assert.equal(findAnnouncements([post({ title: 'Trump speaks about tariffs' }), post({ source: 'b', title: 'Trumpet token launch' })], names).length, 0);
  assert.equal(officialAddress([`Contract: ${GOOD}`, `nogmaals ${GOOD}`]), GOOD);
  assert.equal(officialAddress([`${GOOD} of ${SCAM}`]), null);
  assert.equal(officialAddress(['geen adres, enkel eenheelanglangwoordzondercijfersofhoofdletters']), null);
});

test('lancering: melding met officieel contract en nep-versies, of eerlijk "niet te bepalen"', async () => {
  const { ctx, state, sent } = setup();
  ctx.pulseRepo.savePosts([post({}), post({ source: 'b' })], Date.now());
  state.search = [{ chain: 'ethereum', address: FAKE, symbol: 'NEW', name: 'Nep', liquidityUsd: 10, createdAt: null }];
  assert.equal((await ctx.hype.detect()).found, 1);
  assert.match(sent('hype_launch')[0], /niet met zekerheid te bepalen\. Ik raad niets aan[\s\S]*mogelijk nep[\s\S]*bots/);
  assert.equal((await ctx.hype.detect()).found, 0, 'niet twee keer');

  const official = setup();
  official.ctx.config.scoring.hype.names = [{ name: 'Trump', aliases: [], domains: ['trump.example'], bluesky: [] }];
  official.ctx.pulseRepo.savePosts([post({}), post({ source: 'b' })], Date.now());
  official.state.page = `<p>Contract address: ${GOOD}</p>`;
  official.state.search = [{ chain: 'ethereum', address: GOOD, symbol: 'NEW', name: 'x', liquidityUsd: 1 }, { chain: 'ethereum', address: FAKE, symbol: 'NEW', name: 'y', liquidityUsd: 1 }];
  await official.ctx.hype.detect();
  const a = official.ctx.hype.overview().announcements[0];
  assert.equal(a.official.address, GOOD);
  assert.equal(a.official.creatorPct, 2);
  assert.deepEqual(a.fakes.map((f) => f.address), [FAKE]);
  assert.match(official.sent('hype_launch')[0], /Unlock-schema: geen gratis bron/);
});

test('verkoopsignalen: trailing stop, liquiditeit, volume, verkoopdruk, makers, aandacht en unlock', () => {
  const now = Date.now();
  const s = (min, over) => ({ ts: now - min * 60_000, priceUsd: 10, volumeH1: 100_000, buysH1: 100, sellsH1: 80, liquidityUsd: 1_000_000, creatorPct: 20, top10Pct: 40, mentions: 20, ...over });
  const calm = [s(120), s(90), s(75), s(30), s(0)];
  const token = { highUsd: 10, trailPct: 20, entryUsd: 5, unlockDate: null };
  assert.deepEqual(sellSignals({ token, samples: calm, cfg: hypeCfg, now }), []);
  const bad = [...calm.slice(0, 4), s(0, { priceUsd: 7, volumeH1: 10_000, buysH1: 20, sellsH1: 200, liquidityUsd: 500_000, creatorPct: 10, top10Pct: 40, mentions: 2 })];
  const kinds = sellSignals({ token: { ...token, unlockDate: new Date(now + DAY).toISOString().slice(0, 10) }, samples: bad, cfg: hypeCfg, now }).map((x) => x.kind);
  assert.deepEqual(kinds, ['trailing_stop', 'liquiditeit', 'volume', 'verkoopdruk', 'creatorPct', 'aandacht', 'unlock']);
  assert.deepEqual(launchShape([s(60, { priceUsd: 1 }), s(30, { priceUsd: 10 }), s(0, { priceUsd: 2 })], now - 60 * 60_000), { peakAfterH: 0.5, maxDrawdownPct: 80 });
  assert.equal(suggestTrail(Array(5).fill({ maxDrawdownPct: 80 }), 20), 15);
  assert.equal(suggestTrail(Array(4).fill({ maxDrawdownPct: 80 }), 20), 20);
});

test('hype-modus: maximaal enkele tokens, alarm bij de trailing stop, vanzelf eruit na 14 dagen', async () => {
  const { ctx, set, state, sent } = setup();
  set(GOOD);
  const now = Date.now();
  const id = await ctx.hype.follow({ chain: 'ethereum', address: GOOD }, now);
  assert.equal(await ctx.hype.follow({ chain: 'ethereum', address: GOOD }, now), id, 'niet dubbel');
  await assert.rejects(ctx.hype.follow({ chain: 'ethereum', address: POOR }), /geen handelspaar/);
  assert.deepEqual(await ctx.hype.tick(now), { active: 0, alerts: 0 });
  ctx.hype.setHype(id, true, now);
  ctx.hype.setPosition(id, { entryPrice: 0.9, currency: 'EUR', trailPct: 20 }, now);
  assert.equal(ctx.hype.overview().tokens[0].entryUsd, 1);

  set(GOOD, { priceUsd: 2 });
  await ctx.hype.tick(now + 60_000);
  set(GOOD, { priceUsd: 1.5 });
  assert.equal((await ctx.hype.tick(now + 120_000)).alerts, 1);
  assert.equal((await ctx.hype.tick(now + 180_000)).alerts, 0, 'niet om de paar minuten opnieuw');
  assert.match(sent('hype_sell')[0], /25% onder[\s\S]*sinds je aankoop[\s\S]*alles verkopen, een deel winst nemen, of je stop verstrakken/);
  for (let i = 4; i < 12; i++) await ctx.hype.tick(now + i * 60_000);

  state.market.delete(GOOD);
  await ctx.hype.tick(now + 20 * 60_000);
  assert.equal(ctx.hype.overview().tokens[0].hype, true, 'zonder koers gebeurt er niets');
  await ctx.hype.tick(now + 15 * DAY);
  assert.equal(ctx.hype.overview(now + 15 * DAY).tokens[0].hype, false);
  assert.equal(ctx.hype.overview().history[0].maxDrawdownPct, 25);
  assert.equal(sent('hype_end').length, 1);

  const addresses = ['a', 'b', 'c', 'd'].map((c) => `0x${c.repeat(40)}`);
  addresses.forEach((a) => set(a));
  const ids = [];
  for (const a of addresses) ids.push(await ctx.hype.follow({ chain: 'ethereum', address: a }));
  ids.slice(0, 3).forEach((x) => ctx.hype.setHype(x, true));
  assert.throws(() => ctx.hype.setHype(ids[3], true), /Maximaal 3/);
  ctx.hype.unfollow(ids[0]);
  ctx.hype.setHype(ids[3], true);
  assert.throws(() => ctx.hype.unfollow(999), /Onbekend/);
});

// ── API ──

let server;
let base;
let env;
before(async () => {
  env = setup();
  env.set(GOOD);
  env.ctx.usersRepo.create('rawen', await hashPassword('een-heel-sterk-wachtwoord', 4));
  server = createApp(env.ctx).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('API: login en CSRF verplicht, volgen met één klik, invoer gecontroleerd', async () => {
  for (const p of ['/discovery', '/tokens']) assert.equal((await fetch(`${base}/api${p}`)).status, 401, p);
  const res = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'rawen', password: 'een-heel-sterk-wachtwoord' }) });
  const { csrfToken } = await res.json();
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const call = async (p, method = 'GET', body, token = csrfToken) => {
    const r = await fetch(`${base}/api${p}`, { method, headers: { cookie, ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { 'x-csrf-token': token } : {}) }, body: body && JSON.stringify(body) });
    return { status: r.status, ...(await r.json()) };
  };
  const follow = { chain: 'ethereum', address: GOOD, source: 'radar' };
  assert.equal((await call('/tokens', 'POST', follow, null)).status, 403);
  assert.equal((await call('/tokens', 'POST', { chain: 'ethereum', address: 'niets' })).status, 400);
  const added = await call('/tokens', 'POST', follow);
  assert.equal(added.tokens[0].official, 'onbekend');
  const { id } = added.tokens[0];
  assert.equal((await call(`/tokens/${id}/hype`, 'PUT', { on: true })).tokens[0].hype, true);
  assert.equal((await call(`/tokens/${id}/position`, 'PUT', { entryPrice: -1 })).status, 400);
  assert.equal((await call(`/tokens/${id}/position`, 'PUT', { entryPrice: 1, currency: 'USD', trailPct: 18 })).tokens[0].trailPct, 18);
  assert.equal((await call('/tokens/999', 'DELETE')).status, 404);
  assert.equal((await call('/discovery/run', 'POST', undefined, null)).status, 403);
  assert.equal((await call('/discovery/run', 'POST')).status, 202);
  assert.ok((await call('/discovery')).rules.minAgeHours);
});

test('nieuwe pagina’s staan in de offline shell', () => {
  const sw = fs.readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  for (const f of ['components/tokens', 'pages/discovery', 'pages/hype']) assert.ok(sw.includes(`/js/${f}.js`), f);
});
