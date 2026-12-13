// Fase 11: scam-check, positiegrootte, watchlist, dagboek, euro/dollar, belastingoverzicht en weekrapport.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/auth/password.js';
import { analyzeToken } from '../src/scam/analyze.js';
import { positionSize, concentrationWarnings } from '../src/sizing/calculator.js';
import { parseAlert } from '../src/watch/parse.js';
import { findPatterns, reviewTrade } from '../src/journal/evaluate.js';
import { taxReport, toCsv, toLines } from '../src/tax/report.js';
import { createPdf } from '../src/tax/pdf.js';
import { signalMessage } from '../src/notify/alerts.js';
import { loadConfigFiles } from '../src/config/files.js';
import { makeContext } from './helpers.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const RATE = 0.9;
const config = loadConfigFiles();
const coins = config.coins.coins;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const today = Math.floor(Date.now() / DAY) * DAY;

const TOKEN = '0x1111111111111111111111111111111111111111';
const LP = '0x2222222222222222222222222222222222222222';
const CLEAN = {
  is_honeypot: '0', buy_tax: '0', sell_tax: '0', is_mintable: '0', is_open_source: '1',
  lp_holders: [{ address: '0x000000000000000000000000000000000000dead', percent: '0.95' }],
  holders: [{ address: LP, percent: '0.5' }, { address: '0x3333', percent: '0.1' }],
};
const pair = (over = {}) => ({ chain: 'ethereum', address: TOKEN, pairAddress: LP, symbol: 'TEST', name: 'Testtoken', liquidityUsd: 500_000, createdAt: Date.now() - 400 * DAY, ...over });

const security = { value: CLEAN };
const scamSource = {
  search: async () => [pair(), pair({ pairAddress: '0x44', liquidityUsd: 100 })],
  pairs: async () => [pair()],
  security: async () => security.value,
  pools: async () => [],
  contracts: async (id) => (id === 'bitcoin' ? [] : [{ chain: 'ethereum', address: TOKEN }]),
};

function setup() {
  const ctx = makeContext({ sources: { fx: { eurUsdOn: async () => ({ eurPerUsd: RATE }) }, scam: scamSource } });
  ctx.marketRepo.saveGlobal({ ts: Date.now(), eurPerUsd: RATE });
  let tick = 0;
  const price = (coin, usd) => ctx.marketRepo.saveSnapshots(Date.now() + tick++, [{ coin, price: usd, change7dPct: 3, source: 'test' }]);
  let run = 0;
  const signal = (coin, advice, { ts = Date.now() + run } = {}) =>
    ctx.signalsRepo.saveRun(ctx.runsRepo.startRun(`t${run++}`, []), ts, [
      {
        coin, advice, score: 40, baseScore: 40, confidence: 0.7, pros: [], cons: [], warnings: [], why: ['omdat'], contributors: [], modelVersion: 'v1',
        levels: { price: 100, entry: [95, 100], stop: 90, targets: [120], invalidationBelow: 90, invalidationAbove: 110, rewardRisk: 2 },
      },
    ]);
  price('BTC', 100_000);
  price('ETH', 3000);
  price('SOL', 100);
  return { ctx, price, signal };
}

// ── Scam-check ──

test('scam-check: schoon token krijgt nooit "veilig"; rode vlaggen en ontbrekende controles tellen', () => {
  const ok = analyzeToken({ chain: 'ethereum', security: CLEAN, pairs: [pair()], pools: [] });
  assert.equal(ok.level, 'geen_vlaggen');
  assert.equal(ok.score, 0, 'de pool telt niet mee bij de grootste wallets');
  assert.equal(ok.complete, true);
  assert.doesNotMatch(ok.verdict, /is veilig/);

  const honey = analyzeToken({ chain: 'ethereum', security: { ...CLEAN, is_honeypot: '1' }, pairs: [pair()] });
  assert.equal(honey.score, 100);
  assert.equal(honey.level, 'hoog');

  const risky = analyzeToken({
    chain: 'ethereum',
    security: { ...CLEAN, sell_tax: '0.25', is_mintable: '1', lp_holders: [{ address: '0x5', percent: '1' }] },
    pairs: [pair({ createdAt: Date.now() - DAY, liquidityUsd: 5000 })],
  });
  assert.equal(risky.level, 'hoog');
  assert.deepEqual(risky.checks.map((c) => c.level), ['ok', 'bad', 'bad', 'ok', 'bad', 'bad', 'bad']);

  const own = analyzeToken({ chain: 'ethereum', address: TOKEN, security: { ...CLEAN, lp_holders: [{ address: TOKEN, percent: '0.99' }], transfer_pausable: '1', owner_address: '0x0000000000000000000000000000000000000000' }, pairs: [pair()] });
  assert.equal(own.checks.find((c) => c.key === 'lock').level, 'warn');
  assert.match(own.checks.find((c) => c.key === 'owner').text, /eigendom wel opgegeven/);

  const nothing = analyzeToken({ chain: 'ethereum', security: null, pairs: [pair()] });
  assert.equal(nothing.level, 'onbekend');
  assert.equal(nothing.score, null);
  assert.equal(nothing.complete, false);
});

test('scam-check: uitslag wordt bewaard, munt met eigen blockchain heeft geen contract, chat zonder externe namen', async () => {
  const { ctx } = setup();
  const r = await ctx.scam.check({ address: TOKEN });
  assert.equal(r.chain, 'ethereum');
  assert.equal(r.symbol, 'TEST');
  security.value = { ...CLEAN, is_honeypot: '1' };
  assert.equal((await ctx.scam.check({ address: TOKEN, chain: 'ethereum' })).level, 'geen_vlaggen', 'uit de cache');
  assert.equal((await ctx.scam.check({ address: TOKEN, chain: 'ethereum', maxAgeMs: 0 })).level, 'hoog');
  security.value = CLEAN;
  assert.equal((await ctx.scam.search('test')).length, 1, 'één regel per contract');
  assert.equal((await ctx.scam.checkCoin('BTC')).native, true);
  await assert.rejects(ctx.scam.check({ address: 'niets' }), /geen geldig/);
  await assert.rejects(ctx.scam.check({ address: TOKEN, chain: 'solana' }), /past niet/);

  const chat = await ctx.scam.forChat(`is ${TOKEN} te vertrouwen?`);
  assert.equal(chat.length, 1);
  assert.doesNotMatch(JSON.stringify(chat), /Testtoken/);
  assert.deepEqual(await ctx.scam.forChat('hoe gaat het met BTC?', ['BTC']), []);
});

// ── Positiegrootte ──

test('positiegrootte: stop-afstand, risico, meme-grens en concentratie', () => {
  const cfg = config.scoring.sizing;
  const calm = positionSize({ budgetEur: 1000, riskPct: 1, stopPct: 9.5, risk: 0.2, cfg });
  assert.equal(calm.amountEur, 100, '€ 10 verlies bij 9,5% stop + 0,5% kosten');
  assert.ok(Math.abs(calm.lossAtStopEur - 10) < 0.01);
  assert.equal(positionSize({ budgetEur: 1000, riskPct: 1, stopPct: 9.5, risk: 0.9, cfg }).amountEur, 50);
  assert.equal(positionSize({ budgetEur: 1000, riskPct: 10, stopPct: 9.5, risk: 0.2, meme: true, cfg }).amountEur, 50);
  assert.equal(positionSize({ budgetEur: 1000, riskPct: 10, stopPct: 9.5, risk: 0.2, cfg }).amountEur, 250);

  const warnings = concentrationWarnings([{ coin: 'SOL', valueEur: 700 }, { coin: 'DOGE', valueEur: 300 }], coins, cfg);
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /SOL is 70%/);
  assert.match(warnings[1], /meme coins/);
});

// ── Watchlist ──

test('alarm uit een zin herkennen', () => {
  assert.deepEqual(parseAlert('Stuur me een bericht als ETH onder 2200 zakt', coins).alert, { coin: 'ETH', type: 'below', value: 2200, currency: 'EUR' });
  assert.deepEqual(parseAlert('waarschuw me als bitcoin boven $120.000 gaat', coins).alert, { coin: 'BTC', type: 'above', value: 120000, currency: 'USD' });
  assert.deepEqual(parseAlert('meld het als SOL 10% daalt', coins).alert, { coin: 'SOL', type: 'change', value: 10, currency: null });
  assert.equal(parseAlert('stuur een seintje als het advies voor SOL verandert', coins).alert.type, 'signal');
  assert.match(parseAlert('stuur me een bericht als het onder 5 zakt', coins).error, /welke munt/i);
  assert.equal(parseAlert('wat vind je van ETH onder 2200?', coins), null);
});

test('watchlist: prijsalarm gaat één keer af, signaalalarm alleen bij een wissel', async () => {
  const { ctx, price, signal } = setup();
  signal('SOL', 'WACHTEN');
  assert.throws(() => ctx.watch.addAlert({ coin: 'SOL', type: 'above', value: 50, currency: 'USD' }), /al hoger/);
  assert.throws(() => ctx.watch.addAlert({ coin: 'XYZ', type: 'signal' }), /Onbekende munt/);
  ctx.watch.addAlert({ coin: 'SOL', type: 'below', value: 81, currency: 'EUR' }); // € 81 = $ 90
  ctx.watch.addAlert({ coin: 'SOL', type: 'signal' });
  assert.equal((await ctx.watch.run()).notified, 0);
  price('SOL', 88);
  signal('SOL', 'KOPEN OVERWEGEN');
  assert.equal((await ctx.watch.run()).notified, 2);
  assert.equal((await ctx.watch.run()).notified, 0);
  const item = ctx.watch.overview().items[0];
  assert.ok(item.alerts.find((a) => a.type === 'below').triggeredAt);
  const texts = ctx.db.prepare("SELECT kind, text FROM notifications WHERE kind LIKE 'watch%' ORDER BY kind").all();
  assert.equal(texts.length, 2);
  assert.match(texts[1].text, /WACHTEN naar KOPEN OVERWEGEN|onder € 81/);
  assert.throws(() => ctx.watch.rearm(item.alerts.find((a) => a.type === 'below').id), /al lager/);
  ctx.watch.remove('SOL');
  assert.equal(ctx.watch.overview().items.length, 0);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM price_alerts').get().n, 0);
});

test('chat: alarm eerst bevestigen; scam-uitslag staat in het antwoord zonder AI', async () => {
  const { ctx } = setup();
  const { assistantId } = ctx.chat.submit({ message: 'Stuur me een bericht als ETH onder 2000 zakt' });
  const msg = ctx.db.prepare('SELECT content, meta_json FROM chat_messages WHERE id = ?').get(assistantId);
  assert.match(msg.content, /Alarm ETH: koers onder € 2\.000/);
  assert.equal(ctx.watch.overview().items.length, 0, 'nog niets ingesteld');
  await ctx.chat.confirm(assistantId);
  assert.equal(ctx.watch.overview().items[0].alerts[0].source, 'chat');
  await assert.rejects(async () => ctx.chat.confirm(assistantId));
});

// ── Dagboek ──

test('dagboek: terugblik na 7 en 30 dagen en patronen', async () => {
  assert.equal(reviewTrade({ type: 'buy', days: 7, changePct: -8, runUpPct: 15 }).outcome, 'slecht');
  assert.equal(reviewTrade({ type: 'sell', days: 7, changePct: -8 }).outcome, 'goed');
  const many = Array.from({ length: 5 }, () => ({ type: 'buy', runUpPct: 20, note: 'x', reviews: [{ changePct: -5 }] }));
  assert.match(findPatterns(many)[0].text, /vaak na een grote stijging \(5 van 5/);

  const { ctx } = setup();
  ctx.candlesRepo.saveMany('SOL', '1d', Array.from({ length: 60 }, (_, i) => {
    const close = i < 20 ? 100 : 150 - (i - 20);
    return { time: today - (60 - i) * DAY, open: close, high: close, low: close, close, volume: 1 };
  }));
  const id = await ctx.portfolio.addTransaction({ coin: 'SOL', type: 'buy', quantity: 1, price: 150, currency: 'USD', fee: 0, date: iso(today - 39 * DAY) });
  let entry = ctx.journal.overview().entries[0];
  assert.equal(entry.reviews.length, 2);
  assert.ok(entry.reviews.every((r) => r.outcome === 'slecht'));
  assert.ok(entry.runUpPct > 40);
  ctx.journal.setNote(entry.id, 'FOMO');
  entry = ctx.journal.overview().entries[0];
  assert.equal(entry.note, 'FOMO');
  assert.throws(() => ctx.journal.setNote(999, 'x'), /Onbekende/);
  assert.ok(id);
});

// ── Valuta ──

test('euro is standaard; zonder wisselkoers dollar; meldingen en chat rekenen mee', () => {
  const { ctx } = setup();
  assert.equal(ctx.currency.view().code, 'EUR');
  assert.equal(ctx.currency.view().price(100), '90,00 EUR');
  const s = { coin: 'SOL', advice: 'KOPEN OVERWEGEN', score: 40, confidence: 0.7, risk: 0.3, why: [], warnings: [], levels: { entry: [95, 100], stop: 90, targets: [120] } };
  assert.match(signalMessage(s, config.scoring.confidenceLevels, { view: ctx.currency.view() }), /stop 81,00 .*\(EUR\)/);
  ctx.currency.set('USD');
  assert.match(signalMessage(s, config.scoring.confidenceLevels, { view: ctx.currency.view() }), /stop 90 .*\(USD\)/);
  const empty = makeContext();
  assert.equal(empty.currency.view().code, 'USD', 'nog geen wisselkoers');
});

// ── Belasting ──

const TXS = [
  { id: 1, coin: 'SOL', type: 'buy', quantity: 10, price: 100, currency: 'EUR', fee: 5, date: '2025-03-01', eurPerUsd: null },
  { id: 2, coin: 'SOL', type: 'sell', quantity: 4, price: 200, currency: 'USD', fee: 0, date: '2026-05-01', eurPerUsd: 0.5 },
];

test('belasting: resultaat per jaar, CSV zonder formules en een geldige PDF', () => {
  const all = taxReport(TXS);
  assert.deepEqual(all.years, [2026, 2025]);
  const y = taxReport(TXS, 2026);
  assert.equal(y.rows.length, 1);
  assert.equal(y.totals.soldEur, 400);
  assert.ok(Math.abs(y.totals.realizedEur - (400 - 402)) < 1e-9, 'gemiddelde kostprijs met kosten');
  const csv = toCsv(all);
  assert.ok(csv.startsWith('﻿Datum;'));
  assert.match(csv, /01\/05\/2026;Verkoop;SOL;4;100,00000000;0,00;400,00;402,00;-2,00/);
  assert.match(csv, /geen fiscaal advies/);
  assert.match(toCsv({ ...all, rows: [{ ...all.rows[0], coin: '=HYPERLINK(1)' }] }), /'=HYPERLINK/);

  const pdf = createPdf([...toLines(all, '2026-12-13'), ...Array.from({ length: 100 }, () => ({ text: '(haakjes) \\ €' }))]).toString('latin1');
  assert.ok(pdf.startsWith('%PDF-1.4'));
  assert.ok(pdf.endsWith('%%EOF\n'));
  assert.match(pdf, /\/Count 3 /);
  const xref = Number(pdf.match(/startxref\n(\d+)/)[1]);
  assert.equal(pdf.slice(xref, xref + 4), 'xref');
  for (const [i, line] of [...pdf.slice(xref).matchAll(/^(\d{10}) 00000 n /gm)].entries()) assert.ok(pdf.slice(Number(line[1])).startsWith(`${i + 1} 0 obj`));
});

// ── Weekrapport ──

test('weekrapport: bewaard, één keer per week gemeld', async () => {
  const { ctx } = setup();
  await ctx.portfolio.addTransaction({ coin: 'SOL', type: 'buy', quantity: 1, price: 100, currency: 'EUR', fee: 0, date: iso(Date.now()) });
  const report = ctx.weekly.build();
  assert.equal(report.market.total, 3);
  assert.ok(report.portfolio);
  assert.match(ctx.weekly.text(report), /weekrapport[\s\S]*Jouw portfolio deze week[\s\S]*Volgende week[\s\S]*Geen financieel advies/);
  assert.equal(await ctx.weekly.run(), 'skipped');
  assert.equal(ctx.weekly.overview().reports.length, 1);
});

// ── API ──

let server;
let base;
let ctx;
before(async () => {
  ({ ctx } = setup());
  ctx.usersRepo.create('rawen', await hashPassword('een-heel-sterk-wachtwoord', 4));
  server = createApp(ctx).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('API: login en CSRF verplicht, invoer gecontroleerd, downloads werken', async () => {
  for (const p of ['/scam', '/sizing', '/watch', '/journal', '/tax', '/tax/csv', '/weekly']) assert.equal((await fetch(`${base}/api${p}`)).status, 401, p);
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'rawen', password: 'een-heel-sterk-wachtwoord' }),
  });
  const { csrfToken } = await res.json();
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const raw = (p, method = 'GET', body, token = csrfToken) =>
    fetch(`${base}/api${p}`, {
      method,
      headers: { cookie, ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { 'x-csrf-token': token } : {}) },
      body: body && JSON.stringify(body),
    });
  const call = async (...args) => {
    const r = await raw(...args);
    return { status: r.status, ...(await r.json()) };
  };

  assert.equal((await call('/watch/coins/SOL', 'PUT', undefined, null)).status, 403);
  assert.equal((await call('/watch/coins/SOL', 'PUT')).items[0].coin, 'SOL');
  assert.equal((await call('/watch/alerts', 'POST', { coin: 'SOL', type: 'above', value: -1, currency: 'EUR' })).status, 400);
  assert.equal((await call('/watch/alerts', 'POST', { coin: 'SOL', type: 'above', value: 200, currency: 'EUR' })).items[0].alerts.length, 1);
  assert.equal((await call('/watch/alerts/999', 'DELETE')).status, 404);

  assert.equal((await call('/scam/check', 'POST', {})).status, 400);
  assert.equal((await call('/scam/check', 'POST', { address: TOKEN })).result.chain, 'ethereum');
  assert.equal((await call('/scam/search', 'POST', { query: 't' })).status, 400);
  assert.equal((await call('/scam')).recent.length, 1);

  assert.equal((await call('/sizing', 'POST', { coin: 'SOL', budgetEur: 1000, riskPct: 1 })).status, 400, 'geen signaal en geen eigen stop');
  assert.ok((await call('/sizing', 'POST', { coin: 'SOL', budgetEur: 1000, riskPct: 1, stopPct: 9.5 })).result.amountEur > 0);

  assert.equal((await call('/guard')).currency.code, 'EUR');
  assert.equal((await call('/guard/currency', 'PUT', { code: 'GBP' })).status, 400);
  assert.equal((await call('/guard/currency', 'PUT', { code: 'USD' })).currency.code, 'USD');

  assert.equal((await call('/journal/999/note', 'PUT', { note: 'x' })).status, 404);
  assert.match((await call('/tax')).disclaimer, /geen fiscaal advies/);
  const csv = await raw('/tax/csv?year=2026');
  assert.match(csv.headers.get('content-disposition'), /nova-transacties-2026\.csv/);
  const pdf = await raw('/tax/pdf');
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.ok((await pdf.text()).startsWith('%PDF'));
  assert.ok((await call('/weekly')).current.weekStart);
});

test('alle nieuwe pagina’s staan in de offline shell', () => {
  const sw = fs.readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  for (const f of ['components/tabs', 'pages/watchlist', 'pages/scan', 'pages/weekly', 'pages/journal', 'pages/calculator', 'pages/tax']) assert.ok(sw.includes(`/js/${f}.js`), f);
});
