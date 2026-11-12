// Fase 6: overzicht, muntdetail + grafiekdata, agent-paneel en chat met Nova.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/auth/password.js';
import { conclusionOf } from '../src/core/agentPanel.js';
import { dataAnswer } from '../src/chat/context.js';
import { parseImage } from '../src/routes/chat.js';
import { agent, makeContext, sleep } from './helpers.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const now = Date.now();
const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const tinyPng = Buffer.from([...PNG_HEAD, 1, 2, 3]).toString('base64');

// Ollama met instelbaar gedrag.
const brain = { reply: 'BTC heeft advies WACHTEN met score 12.', fail: false, calls: [] };
const ollama = {
  model: 'test-model',
  visionModel: 'test-vision',
  status: async () => ({ up: true, model: 'test-model', visionModel: 'test-vision', modelInstalled: true }),
  chat: async (p) => {
    brain.calls.push(p);
    if (brain.fail) throw new Error('verbinding geweigerd');
    return { content: brain.reply, durationMs: 5, model: p.model ?? 'test-model' };
  },
};

const sig = (coin, advice, score, over = {}) => ({
  coin, advice, score, baseScore: score, confidence: 0.55, risk: 0.2, price: 100, horizon: '1–7 dagen',
  levels: { tf: '1d', price: 100, atr: 4, entry: [96, 100], stop: 93, targets: [112, 120], rewardRisk: 2.8, invalidationBelow: 93, invalidationAbove: 112 },
  pros: ['Trend omhoog op 1d'], cons: ['RSI 1h = 74'], warnings: [], why: [`Eindscore ${score}.`],
  contributors: [{ agent: 'trendline', score, confidence: 0.6, weight: 1 }], modelVersion: 'v1', ...over,
});

let server, base, ctx;

before(async () => {
  ctx = makeContext({ agents: [agent('radar'), agent('trendline', { dependsOn: ['radar'] })], ollama });
  ctx.usersRepo.create('rawen', await hashPassword('een-heel-sterk-wachtwoord', 4));
  // 1d-candles voor BTC: stijgende lijn met een beetje ruis.
  const candles = Array.from({ length: 260 }, (_, i) => {
    const close = 100 + i * 0.5 + Math.sin(i / 3) * 3;
    return { time: now - (260 - i) * DAY, open: close - 0.5, high: close + 2, low: close - 2, close, volume: 10 };
  });
  ctx.candlesRepo.saveMany('BTC', '1d', candles);
  ctx.marketRepo.saveSnapshots(now, [
    { coin: 'BTC', price: 64000, change24hPct: 1.5, change7dPct: -2, source: 'test' },
    { coin: 'ETH', price: 3200, change24hPct: -0.4, change7dPct: 3, source: 'test' },
  ]);
  ctx.marketRepo.saveGlobal({ ts: now, btcDominance: 55.5, fearGreed: 28, fearGreedLabel: 'Fear' });
  ctx.signalsRepo.saveRun(1, now - 2 * DAY, [sig('BTC', 'VERMIJDEN', -40)]);
  ctx.signalsRepo.saveRun(2, now - DAY, [sig('BTC', 'KOPEN OVERWEGEN', 50)]);
  ctx.signalsRepo.saveRun(3, now - HOUR, [sig('BTC', 'WACHTEN', 12), sig('ETH', 'VERMIJDEN', -35, { risk: 0.8 })]);
  ctx.reportsRepo.save({ runId: 3, coin: 'BTC', ts: now, advice: 'WACHTEN', score: 12, source: 'template', text: { uitleg: 'Uitleg over BTC.' } });
  const runId = ctx.runsRepo.startRun('test', ['radar']);
  ctx.runsRepo.recordAgentRun({ runId, agent: 'pulse', status: 'ok', startedAt: now, finishedAt: now, durationMs: 10 });
  ctx.runsRepo.saveResults(runId, 'pulse', {
    BTC: { score: 25, confidence: 0.5, pros: ['Positief nieuws'], cons: [], warnings: [], factors: { mentions_24h: 40, news_24h: 5 } },
  });
  server = createApp(ctx).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

async function login() {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'rawen', password: 'een-heel-sterk-wachtwoord' }),
  });
  const { csrfToken } = await res.json();
  return { cookie: res.headers.get('set-cookie').split(';')[0], csrfToken };
}
const get = async (path, s) => (await fetch(base + path, { headers: { cookie: s.cookie } })).json();
const send = (method, path, s, body) =>
  fetch(base + path, {
    method,
    headers: { cookie: s.cookie, 'X-CSRF-Token': s.csrfToken, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });

// ── Overzicht ──

test('/api/overview: alle munten, ook zonder signaal; sentiment, prijs en 24u-verandering erbij', async () => {
  const s = await login();
  const o = await get('/api/overview', s);
  assert.equal(o.runId, 3);
  assert.ok(o.coins.length >= 20, 'alle gevolgde munten staan erin');
  const btc = o.coins.find((c) => c.coin === 'BTC');
  assert.equal(btc.advice, 'WACHTEN');
  assert.equal(btc.confidenceLevel, 'middel');
  assert.equal(btc.price, 64000);
  assert.equal(btc.change24hPct, 1.5);
  assert.deepEqual(btc.sentiment, { score: 25, confidence: 0.5 });
  const eth = o.coins.find((c) => c.coin === 'ETH');
  assert.equal(eth.advice, 'VERMIJDEN');
  assert.equal(eth.sentiment, null);
  const doge = o.coins.find((c) => c.coin === 'DOGE');
  assert.equal(doge.advice, null, 'geen signaal → geen verzonnen advies');
  assert.equal(doge.meme, true);
  assert.ok(o.sources.length >= 3);
});

// ── Muntdetail en grafiek ──

test('/api/coins/:coin: signaal, rapport, markt, indicatoren en bijdragen; onbekende munt → 404', async () => {
  const s = await login();
  const d = await get('/api/coins/btc', s);
  assert.equal(d.coin.symbol, 'BTC');
  assert.equal(d.signal.advice, 'WACHTEN');
  assert.equal(d.report.text.uitleg, 'Uitleg over BTC.');
  assert.equal(d.market.price, 64000);
  assert.equal(d.history.length, 3);
  assert.ok(d.technical.indicators.rsi != null, 'RSI uit de 1d-candles');
  assert.equal(d.sentiment.score, 25);
  assert.equal(d.agents[0].agent, 'trendline');
  assert.ok(d.freshness.candles['1d'] > 0);
  assert.equal(d.freshness.candles['1h'], null);
  const eth = await get('/api/coins/ETH', s);
  assert.equal(eth.technical, null, 'geen candles → geen indicatoren (niets verzonnen)');
  assert.equal((await fetch(`${base}/api/coins/NOPE`, { headers: { cookie: s.cookie } })).status, 404);
  assert.equal((await fetch(`${base}/api/coins/b%20c/chart`, { headers: { cookie: s.cookie } })).status, 404);
});

test("/api/coins/:coin/chart: candles, EMA's, niveaus en enkel adviesveranderingen als markering", async () => {
  const s = await login();
  const c = await get('/api/coins/BTC/chart?tf=1d', s);
  assert.equal(c.candles.length, 200);
  // 260 candles in de database: EMA200 bestaat pas vanaf candle 200 (niets schatten ervoor).
  assert.equal(c.ema[200].length, 61);
  assert.ok(c.ema[20].length >= c.ema[50].length && c.ema[50].length >= c.ema[200].length);
  assert.ok(c.levels.support.length + c.levels.resistance.length > 0);
  assert.ok(c.candles.every((x, i, a) => i === 0 || x.time > a[i - 1].time), 'tijden stijgen');
  assert.ok(c.candles[0].time < 1e11, 'seconden, geen milliseconden');
  // VERMIJDEN → KOPEN OVERWEGEN → WACHTEN (niet getoond): twee markeringen
  assert.deepEqual(c.markers.map((m) => m.advice), ['VERMIJDEN', 'KOPEN OVERWEGEN']);
  const empty = await get('/api/coins/ETH/chart?tf=4h', s);
  assert.deepEqual(empty.candles, []);
  assert.match(empty.note, /Nog geen candles/);
  assert.equal((await get('/api/coins/BTC/chart?tf=zzz', s)).tf, '1d', 'ongeldig timeframe → standaard');
});

// ── Agent-paneel ──

test('conclusionOf: samenvatting, niet-gebouwd en leeg', () => {
  const r = (coin, score) => ({ coin, score, confidence: 0.5, warnings: ['w'] });
  const c = conclusionOf([r('A', 40), r('B', -20), r('C', 10)], { status: 'ok' });
  assert.equal(c.n, 3);
  assert.deepEqual(c.bullish.map((x) => x.coin), ['A', 'C']);
  assert.deepEqual(c.bearish.map((x) => x.coin), ['B']);
  assert.match(c.text, /3 munten beoordeeld/);
  assert.match(conclusionOf([], { meta: { status: 'not_implemented' } }).text, /Nog niet gebouwd/);
  assert.match(conclusionOf([], null).text, /Nog niet gedraaid/);
});

test('/api/agents/panel: Nova en elke agent met activiteit en conclusie', async () => {
  const s = await login();
  const p = await get('/api/agents/panel', s);
  assert.deepEqual(p.nova.counts, { 'KOPEN OVERWEGEN': 0, WACHTEN: 1, VERMIJDEN: 1 });
  assert.match(p.nova.conclusion, /1× WACHTEN, 1× VERMIJDEN/);
  assert.deepEqual(p.agents.map((a) => a.name), ['radar', 'trendline']);
  assert.match(p.agents[0].conclusion.text, /Nog niet gedraaid/);
  await send('PATCH', '/api/agents/radar', s, { enabled: false });
  const off = await get('/api/agents/panel', s);
  assert.equal(off.agents[0].activity, 'Staat uit.');
  assert.equal(off.agents[0].conclusion, null);
  await send('PATCH', '/api/agents/radar', s, { enabled: true });
});

// ── Chat ──

test('parseImage: enkel echte PNG/JPEG/WebP tot 4 MB', () => {
  assert.ok(parseImage(`data:image/png;base64,${tinyPng}`).image);
  assert.match(parseImage(`data:image/png;base64,${Buffer.from('geen afbeelding').toString('base64')}`).error, /geen geldige afbeelding/);
  assert.match(parseImage(`data:image/gif;base64,${tinyPng}`).error, /Alleen PNG/);
  assert.match(parseImage('data:image/png;base64,<script>').error, /Alleen PNG/);
  const big = Buffer.concat([Buffer.from(PNG_HEAD), Buffer.alloc(4 * 1024 * 1024)]).toString('base64');
  assert.match(parseImage(`data:image/png;base64,${big}`).error, /groter dan 4 MB/);
});

async function ask(s, message, extra = {}) {
  const res = await send('POST', '/api/chat', s, { message, ...extra });
  const body = await res.json();
  if (res.status !== 202) return { status: res.status, body };
  for (let i = 0; i < 200; i++) {
    const { messages } = await get(`/api/chat?after=${body.userId - 1}`, s);
    const a = messages.find((m) => m.id === body.assistantId);
    if (a.status !== 'pending') return { status: 202, answer: a, messages };
    await sleep(20);
  }
  throw new Error('geen antwoord');
}

test('chat: vraag over een munt krijgt de gegevens van die munt mee en het antwoord wordt bewaard', async () => {
  const s = await login();
  brain.calls.length = 0;
  const r = await ask(s, 'Wat vind je van btc?');
  assert.equal(r.answer.status, 'done');
  assert.equal(r.answer.meta.source, 'ai');
  assert.deepEqual(r.answer.meta.coins, ['BTC']);
  assert.equal(r.answer.content, brain.reply, 'cijfers komen uit de data (12) → geen waarschuwing');
  const user = brain.calls[0].messages.at(-1).content;
  assert.match(user, /"munt":"BTC"/);
  assert.match(user, /VRAAG: Wat vind je van btc\?/);
  assert.match(brain.calls[0].messages[0].content, /UITSLUITEND de gegevens/);
});

test('chat: verzonnen cijfers in het antwoord krijgen een waarschuwing', async () => {
  const s = await login();
  brain.reply = 'BTC gaat naar 99999 volgende week.';
  const r = await ask(s, 'Waar gaat btc heen?');
  brain.reply = 'BTC heeft advies WACHTEN met score 12.';
  assert.match(r.answer.content, /Controle: 99999 komt niet voor/);
  assert.deepEqual(r.answer.meta.unverified, ['99999']);
});

test('chat: Ollama faalt → antwoord uit de gegevens zelf, met uitleg waarom', async () => {
  const s = await login();
  brain.fail = true;
  const r = await ask(s, 'Hoe staat het met ETH?');
  brain.fail = false;
  assert.equal(r.answer.status, 'done');
  assert.equal(r.answer.meta.source, 'data');
  assert.match(r.answer.content, /De AI reageert nu niet \(verbinding geweigerd\)/);
  assert.match(r.answer.content, /ETH: VERMIJDEN \(score -35/);
});

test('chat: bij VERMIJDEN geen instap/stop/doelen in de gegevens voor het model', async () => {
  const s = await login();
  brain.calls.length = 0;
  await ask(s, 'ETH?');
  const user = brain.calls[0].messages.at(-1).content;
  assert.ok(!user.includes('instapzone') && !user.includes('stopLoss'));
  assert.match(user, /oordeelVervaltBoven/);
});

test('chat: geschiedenis gaat mee, afbeelding gebruikt het vision-model en wordt niet bewaard', async () => {
  const s = await login();
  brain.calls.length = 0;
  await ask(s, 'Eerste vraag over BTC');
  await ask(s, 'En de tweede?');
  const second = brain.calls[1].messages;
  assert.ok(second.some((m) => m.role === 'user' && /Eerste vraag/.test(m.content)), 'vorige vraag zit in de geschiedenis');
  assert.ok(second.some((m) => m.role === 'assistant'));

  brain.calls.length = 0;
  const v = await ask(s, 'Wat zie je op deze grafiek?', { image: `data:image/png;base64,${tinyPng}` });
  assert.equal(brain.calls[0].model, 'test-vision');
  assert.deepEqual(brain.calls[0].messages.at(-1).images, [tinyPng]);
  assert.match(brain.calls[0].messages[0].content, /afbeelding/);
  assert.equal(v.answer.meta.image, true);
  assert.match(v.answer.meta.note, /niet gecontroleerd/);
  assert.ok(!JSON.stringify(ctx.chatRepo.latest(100)).includes(tinyPng), 'de afbeelding zelf wordt niet bewaard');
});

test('chat: één vraag tegelijk (tweede krijgt 409)', async () => {
  const s = await login();
  let release;
  const original = ollama.chat;
  ollama.chat = () => new Promise((r) => (release = () => r({ content: 'ok', durationMs: 1, model: 'm' })));
  try {
    const first = await send('POST', '/api/chat', s, { message: 'traag' });
    assert.equal(first.status, 202);
    const second = await send('POST', '/api/chat', s, { message: 'te snel' });
    assert.equal(second.status, 409);
    assert.match((await second.json()).error, /nog bezig/);
  } finally {
    release?.();
    ollama.chat = original;
  }
  for (let i = 0; i < 200 && ctx.chatRepo.hasPending(); i++) await sleep(20);
  assert.equal(ctx.chatRepo.hasPending(), false);
});

test('chat: ongeldige invoer, CSRF, login en wissen', async () => {
  const s = await login();
  assert.equal((await send('POST', '/api/chat', s, { message: '   ' })).status, 400);
  assert.equal((await send('POST', '/api/chat', s, { message: 'x'.repeat(1001) })).status, 400);
  assert.equal((await send('POST', '/api/chat', s, { message: 'hoi', image: 'data:image/png;base64,AAAA' })).status, 400);
  assert.equal((await send('POST', '/api/chat', s, { message: 'hoi', extra: 1 })).status, 400);
  const noCsrf = await fetch(`${base}/api/chat`, { method: 'POST', headers: { cookie: s.cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ message: 'hoi' }) });
  assert.equal(noCsrf.status, 403);
  assert.equal((await fetch(`${base}/api/chat`)).status, 401);
  assert.equal((await send('DELETE', '/api/chat', s)).status, 200);
  assert.deepEqual((await get('/api/chat', s)).messages, []);
});

test('chat: Ollama-status in de antwoorden; dataAnswer zonder gegevens is eerlijk', async () => {
  const s = await login();
  assert.equal((await get('/api/chat', s)).ai.up, true);
  assert.match(dataAnswer({ data: {} }), /nog geen analyse-ronde/);
});

test('chat: een herstart sluit onderbroken antwoorden af', () => {
  const id = ctx.chatRepo.add({ role: 'assistant', status: 'pending' });
  assert.equal(ctx.chatRepo.failPending('Onderbroken.'), 1);
  assert.equal(ctx.chatRepo.after(id - 1)[0].status, 'failed');
});
