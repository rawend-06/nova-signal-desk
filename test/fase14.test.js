// Fase 14: nepgeld-modus, verlieslimiet, pushmeldingen en de PWA.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/auth/password.js';
import { periodBounds } from '../src/guard/limits.js';
import { maxDrawdownPct } from '../src/paper/service.js';
import { isPushEndpoint, toPayload } from '../src/notify/push.js';
import { encryptPayload, generateVapidKeys, validVapidKeys, vapidHeader } from '../src/notify/webpush.js';
import { makeContext } from './helpers.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const RATE = 0.9;
const b64 = (s) => Buffer.from(s, 'base64url');

// ── Web Push ──

test('versleuteling is gelijk aan het voorbeeld uit RFC 8291', () => {
  const body = encryptPayload(
    Buffer.from('When I grow up, I want to be a watermelon'),
    { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
    { salt: b64('DGv6ra1nlYgDCS1FRnbzlw'), privateKey: b64('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw') },
  );
  assert.equal(
    body.toString('base64url'),
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
  );
});

test('VAPID: geldige handtekening voor de pushdienst; verkeerde sleutelparen worden herkend', () => {
  const keys = generateVapidKeys();
  assert.ok(validVapidKeys(keys));
  assert.equal(validVapidKeys({ publicKey: keys.publicKey, privateKey: generateVapidKeys().privateKey }), false);
  const header = vapidHeader('https://fcm.googleapis.com/fcm/send/abc', keys, 'mailto:a@b.be', 1_000_000_000);
  const [, token, k] = header.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.equal(k, keys.publicKey);
  const [head, claims, signature] = token.split('.');
  assert.deepEqual(JSON.parse(b64(claims)), { aud: 'https://fcm.googleapis.com', exp: 1_000_000 + 43_200, sub: 'mailto:a@b.be' });
  const point = b64(keys.publicKey);
  const publicKey = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') }, format: 'jwk' });
  assert.ok(crypto.verify('sha256', Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, b64(signature)));
});

test('alleen bekende pushdiensten; lange berichten worden ingekort', () => {
  for (const ok of ['https://fcm.googleapis.com/fcm/send/x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/x', 'https://db5.notify.windows.com/w/?token=1'])
    assert.ok(isPushEndpoint(ok), ok);
  for (const bad of ['http://fcm.googleapis.com/x', 'https://localhost/x', 'https://192.168.1.1/x', 'https://fcm.googleapis.com.evil.example/x', 'https://fcm.googleapis.com:8443/x', 'https://a@web.push.apple.com/x', 'geen url'])
    assert.equal(isPushEndpoint(bad), false, bad);
  const p = toPayload(`Titel\n${'x'.repeat(3000)}`, 'position_status');
  assert.equal(p.title, 'Titel');
  assert.equal(p.body.length, 900);
  assert.equal(p.url, '/#/portfolio');
});

// ── Opzet ──

const pushed = [];
const pushState = { status: 201 };
const pushFetch = async (url, init) => {
  pushed.push({ url, init });
  return { ok: pushState.status < 300, status: pushState.status };
};
const browser = () => {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return { p256dh: ecdh.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') };
};
const endpoint = (n) => `https://fcm.googleapis.com/fcm/send/${n}`;
const sources = { fx: { eurUsdOn: async () => ({ eurPerUsd: RATE }) } };

function setup() {
  const ctx = makeContext({ sources, pushFetch, env: { VAPID_PUBLIC_KEY: VAPID.publicKey, VAPID_PRIVATE_KEY: VAPID.privateKey } });
  ctx.marketRepo.saveGlobal({ ts: Date.now(), eurPerUsd: RATE });
  let tick = 0;
  const price = (coin, usd) => ctx.marketRepo.saveSnapshots(Date.now() + tick++, [{ coin, price: usd, source: 'test' }]);
  let run = 0;
  const signal = (coin, advice, { ts = Date.now(), stop = 90, score = 50 } = {}) =>
    ctx.signalsRepo.saveRun(ctx.runsRepo.startRun(`t${run++}`, []), ts, [
      {
        coin, advice, score, baseScore: score, confidence: 0.7, pros: ['voor'], cons: ['tegen'], warnings: [], why: ['omdat'], contributors: [], modelVersion: 'v1',
        levels: { price: 100, entry: [95, 100], stop, targets: [120], invalidationBelow: stop, invalidationAbove: 110, rewardRisk: 2 },
      },
    ]);
  price('BTC', 100_000);
  price('SOL', 100);
  return { ctx, price, signal };
}
const VAPID = generateVapidKeys();

// ── Meldingen via push ──

test('melding: push volstaat zonder Telegram; een opgezegd abonnement verdwijnt', async () => {
  const { ctx } = setup();
  assert.equal(await ctx.notifier.notify({ kind: 'test', key: 'a', text: 'Hallo\nwereld' }), 'skipped');
  ctx.push.subscribe({ endpoint: endpoint(1), ...browser() });
  pushed.length = 0;
  pushState.status = 201;
  assert.equal(await ctx.notifier.notify({ kind: 'test', key: 'b', text: 'Hallo\nwereld' }), 'sent');
  assert.equal(pushed[0].url, endpoint(1));
  assert.equal(pushed[0].init.headers['Content-Encoding'], 'aes128gcm');
  assert.match(pushed[0].init.headers.Authorization, /^vapid t=/);
  assert.equal(pushed[0].init.body.includes('Hallo'), false, 'versleuteld');
  pushState.status = 500;
  assert.equal(await ctx.notifier.notify({ kind: 'test', key: 'c', text: 'x' }), 'failed');
  pushState.status = 410;
  await ctx.notifier.notify({ kind: 'test', key: 'd', text: 'x' });
  assert.equal(ctx.push.configured, false);
  pushState.status = 201;
});

// ── Nepgeld ──

test('nepgeld: volgt een koopsignaal met kosten, koopt niet dubbel en verkoopt bij de stop-loss', () => {
  const { ctx, price, signal } = setup();
  signal('SOL', 'KOPEN OVERWEGEN');
  assert.deepEqual(ctx.paper.run(), { bought: 1, sold: 0 });
  assert.deepEqual(ctx.paper.run(), { bought: 0, sold: 0 });
  let a = ctx.paper.overview().auto;
  assert.equal(a.cashEur, 850, '15% van € 1000');
  const [p] = a.positions;
  assert.ok(Math.abs(p.quantity - (150 * 0.999) / (100 * 1.002 * RATE)) < 1e-9, 'kosten en slippage');
  assert.ok(a.totalEur < 1000);
  assert.equal(a.verdict.ready, false);
  assert.match(a.verdict.text, /Nog te vroeg[\s\S]*niet met echt geld/);

  price('SOL', 85); // onder de stop van 90
  assert.equal(ctx.paper.run().sold, 1);
  a = ctx.paper.overview().auto;
  assert.equal(a.positions.length, 0);
  assert.equal(a.trades[0].reason, 'stop');
  assert.ok(a.trades[0].pnlEur < 0);
  assert.equal(a.closedTrades, 1);

  // Hetzelfde koopadvies blijft staan: niet meteen terugkopen.
  price('SOL', 100);
  signal('SOL', 'KOPEN OVERWEGEN');
  assert.equal(ctx.paper.run().bought, 0);
  signal('SOL', 'WACHTEN');
  signal('SOL', 'KOPEN OVERWEGEN');
  assert.equal(ctx.paper.run().bought, 1);
});

test('nepgeld: verkoopt bij VERMIJDEN en bij een dagslot onder het invalidatieniveau; oude signalen en koersen tellen niet', () => {
  const { ctx, price, signal } = setup();
  signal('SOL', 'KOPEN OVERWEGEN', { ts: Date.now() - 10 * HOUR });
  assert.equal(ctx.paper.run().bought, 0, 'signaal te oud');
  signal('SOL', 'KOPEN OVERWEGEN');
  signal('ETH', 'KOPEN OVERWEGEN');
  assert.equal(ctx.paper.run().bought, 0, 'ETH heeft geen koers; SOL zit niet in de laatste ronde');
  signal('SOL', 'KOPEN OVERWEGEN');
  assert.equal(ctx.paper.run().bought, 1);
  signal('SOL', 'VERMIJDEN', { ts: Date.now() + 1000 });
  assert.equal(ctx.paper.run().sold, 1);
  assert.equal(ctx.paper.overview().auto.trades[0].reason, 'vermijden');

  const other = setup();
  const start = Date.now() - 3 * DAY;
  other.ctx.marketRepo.saveSnapshots(start, [{ coin: 'BTC', price: 100_000, source: 'test' }]);
  other.signal('SOL', 'KOPEN OVERWEGEN', { ts: start });
  other.ctx.marketRepo.saveSnapshots(start, [{ coin: 'SOL', price: 100, source: 'test' }]);
  other.ctx.db.prepare("DELETE FROM market_snapshots WHERE coin = 'SOL' AND ts > ?").run(start);
  other.ctx.marketRepo.saveGlobal({ ts: start, eurPerUsd: RATE });
  assert.equal(other.ctx.paper.run({ now: start }).bought, 1);
  other.price('SOL', 95);
  other.ctx.candlesRepo.saveMany('SOL', '1d', [{ time: Math.floor(Date.now() / DAY) * DAY - DAY, open: 95, high: 96, low: 91, close: 89, volume: 1 }]);
  assert.equal(other.ctx.paper.run().sold, 1);
  assert.equal(other.ctx.paper.overview().auto.trades[0].reason, 'invalidatie');
});

test('nepgeld: zelf oefenen, BTC kopen en houden, opnieuw beginnen', () => {
  const { ctx, price } = setup();
  assert.throws(() => ctx.paper.manualTrade({ coin: 'SOL', type: 'buy', amountEur: 5000 }), /in kas/);
  assert.throws(() => ctx.paper.manualTrade({ coin: 'SOL', type: 'sell' }), /geen SOL/);
  assert.throws(() => ctx.paper.manualTrade({ coin: 'ETH', type: 'buy', amountEur: 100 }), /geen actuele koers/);
  ctx.paper.manualTrade({ coin: 'SOL', type: 'buy', amountEur: 500 });
  price('SOL', 200);
  price('BTC', 110_000);
  ctx.paper.manualTrade({ coin: 'SOL', type: 'sell', sharePct: 50 });
  const o = ctx.paper.overview();
  assert.ok(o.oefen.totalEur > 1400);
  assert.equal(o.oefen.positions.length, 1);
  assert.equal(o.oefen.wins, 1);
  assert.ok(Math.abs(o.oefen.btcReturnPct - (((0.999 / 1.002) * 1.1 - 1) * 100)) < 1e-6);
  assert.equal(o.auto.totalEur, 1000, 'de automatische rekening staat er los van');
  ctx.paper.reset('oefen', 2000);
  const fresh = ctx.paper.overview().oefen;
  assert.equal(fresh.totalEur, 2000);
  assert.equal(fresh.trades.length, 0);
  assert.equal(maxDrawdownPct([100, 120, 90, 130]), 25);
});

test('nepgeld-modus staat standaard aan en staat in de koopmelding en samenvatting', () => {
  const { ctx } = setup();
  assert.equal(ctx.paper.mode(), 'nepgeld');
  assert.match(ctx.alerts.summaryText(), /🧪 Nepgeld: € 1\.000/);
  ctx.paper.setMode('echt');
  assert.doesNotMatch(ctx.alerts.summaryText(), /Nepgeld/);
});

// ── Verlieslimiet ──

test('periodes: week begint op maandag, maand op de eerste', () => {
  assert.deepEqual(periodBounds('2026-12-13'), { week: { start: '2026-12-07', next: '2026-12-14' }, month: { start: '2026-12-01', next: '2027-01-01' } });
  assert.equal(periodBounds('2026-12-14').week.start, '2026-12-14');
});

/** Positie van vóór deze maand die gekocht werd aan 100 $ en bij het begin van de periodes 100 $ waard was. */
async function holding(env) {
  const { ctx, price, signal } = env;
  const today = Math.floor(Date.now() / DAY) * DAY;
  ctx.candlesRepo.saveMany('SOL', '1d', Array.from({ length: 45 }, (_, i) => ({ time: today - (45 - i) * DAY, open: 100, high: 101, low: 99, close: 100, volume: 1 })));
  price('SOL', 100);
  await ctx.portfolio.addTransaction({ coin: 'SOL', type: 'buy', quantity: 10, price: 90, currency: 'EUR', fee: 0, date: new Date(today - 40 * DAY).toISOString().slice(0, 10) });
  return { ctx, price, signal };
}

test('verlieslimiet: pauze bij het bereiken, rustige melding, geen koopsignalen, rest blijft werken', async () => {
  const { ctx, price, signal } = await holding(setup());
  ctx.push.subscribe({ endpoint: endpoint(2), ...browser() });
  signal('SOL', 'KOPEN OVERWEGEN', { stop: 50 }); // ruime stop: ook bij 80 $ koopt het nepgeld nog
  pushed.length = 0;
  await ctx.limits.set({ week: { value: 100, unit: 'eur' } });
  assert.equal(ctx.limits.active(), null);
  assert.equal(ctx.shownSignals.history('SOL', 1)[0].advice, 'KOPEN OVERWEGEN');

  price('SOL', 80); // 10 × 20 $ × 0,9 = € 180 verlies
  await ctx.portfolio.check();
  const s = ctx.limits.status();
  assert.ok(Math.abs(s.periods[0].lossEur - 180) < 1e-6);
  assert.ok(Math.abs(s.periods[0].lossPct - 20) < 1e-6);
  assert.match(s.pause.text, /gepauzeerd tot .* week is bereikt/);
  const calm = ctx.db.prepare("SELECT text FROM notifications WHERE kind = 'loss_limit'").all();
  assert.equal(calm.filter((n) => /Even pauze/.test(n.text)).length, 1);

  const shown = ctx.shownSignals.history('SOL', 1)[0];
  assert.equal(shown.advice, 'WACHTEN');
  assert.equal(shown.paused, true);
  assert.equal(shown.levels, null);
  assert.equal(ctx.signalsRepo.history('SOL', 1)[0].advice, 'KOPEN OVERWEGEN', 'het model zelf verandert niet');
  assert.equal(ctx.shownSignals.forRun(ctx.signalsRepo.latestRunId())[0].advice, 'WACHTEN');
  assert.equal(ctx.portfolio.position('SOL').signal.advice, 'WACHTEN');
  assert.match(ctx.alerts.summaryText(), /⏸️ Koopsignalen zijn gepauzeerd[\s\S]*0× kopen overwegen/);
  assert.equal((await ctx.alerts.announceRound(ctx.signalsRepo.latestRunId())).signals, 0);
  assert.equal(ctx.paper.run().bought, 1, 'nepgeld blijft de signalen volgen');
  signal('SOL', 'VERMIJDEN');
  assert.equal(ctx.shownSignals.history('SOL', 1)[0].advice, 'VERMIJDEN', 'verkoopsignalen blijven');

  // Herstel van de koers of een hogere grens heft de pauze niet op.
  price('SOL', 100);
  await ctx.limits.set({ week: { value: 10_000, unit: 'eur' } });
  assert.ok(ctx.limits.active());
  // Volgende week is de pauze voorbij.
  assert.equal(ctx.limits.active(Date.now() + 8 * DAY), null);
});

test('verlieslimiet: percentage per maand; verkeerd ingevoerde transactie verwijderen heft de pauze op', async () => {
  const { ctx } = await holding(setup());
  await ctx.limits.set({ month: { value: 10, unit: 'pct' } });
  assert.equal(ctx.limits.active(), null);
  const typo = await ctx.portfolio.addTransaction({ coin: 'SOL', type: 'buy', quantity: 10, price: 900, currency: 'EUR', fee: 0, date: ctx.portfolio.today() });
  assert.match(ctx.limits.active().text, /maand/);
  await ctx.portfolio.removeTransaction(typo.id);
  assert.equal(ctx.limits.active(), null);
});

test('waarschuwing bij veel trades kort na elkaar, niet bij het invoeren van oude geschiedenis', async () => {
  const { ctx } = setup();
  const add = (date) => ctx.portfolio.addTransaction({ coin: 'SOL', type: 'buy', quantity: 1, price: 100, currency: 'EUR', fee: 0, date });
  for (let i = 0; i < 4; i++) await add('2026-01-10');
  assert.equal(ctx.limits.rapidTrading(), null);
  for (let i = 0; i < 4; i++) await add(ctx.portfolio.today());
  assert.match(ctx.limits.rapidTrading(), /4 trades[\s\S]*pauze/);
  assert.equal(ctx.limits.rapidTrading(Date.now() + 2 * HOUR), null);
});

// ── API en PWA ──

let ctx, server, base;
before(async () => {
  const env = setup();
  ctx = env.ctx;
  env.signal('SOL', 'KOPEN OVERWEGEN');
  ctx.usersRepo.create('rawen', await hashPassword('een-heel-sterk-wachtwoord', 4));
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

test('API: login en CSRF verplicht; nepgeld, limieten, modus en pushtoestellen', async () => {
  for (const p of ['/paper', '/limits', '/guard', '/push']) assert.equal((await fetch(`${base}/api${p}`)).status, 401, p);
  const { cookie, csrfToken } = await login();
  const call = async (p, method = 'GET', body, token = csrfToken) => {
    const res = await fetch(`${base}/api${p}`, {
      method,
      headers: { cookie, ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { 'x-csrf-token': token } : {}) },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, ...(await res.json()) };
  };

  assert.equal((await call('/paper/trades', 'POST', { coin: 'SOL', type: 'buy', amountEur: 100 }, null)).status, 403);
  assert.equal((await call('/paper/trades', 'POST', { coin: 'SOL', type: 'buy', amountEur: 100 })).oefen.positions[0].coin, 'SOL');
  assert.equal((await call('/paper/trades', 'POST', { coin: 'SOL', type: 'buy', amountEur: -1 })).status, 400);
  assert.equal((await call('/paper/reset', 'POST', { account: 'oefen' })).status, 400, 'zonder bevestiging niets wissen');
  assert.equal((await call('/paper/run', 'POST')).auto.positions.length, 1);

  assert.equal((await call('/guard')).mode, 'nepgeld');
  assert.equal((await call('/guard/mode', 'PUT', { mode: 'echt' })).mode, 'echt');
  assert.equal((await call('/limits', 'PUT', { week: { value: 150, unit: 'pct' } })).status, 400);
  assert.deepEqual((await call('/limits', 'PUT', { week: { value: 50, unit: 'eur' } })).limits, { week: { value: 50, unit: 'eur' }, month: null });

  // Tijdens een pauze tonen de schermen geen koopsignaal.
  assert.equal((await call('/overview')).coins.find((c) => c.coin === 'SOL').advice, 'KOPEN OVERWEGEN');
  ctx.db
    .prepare("INSERT INTO loss_pauses VALUES ('week', ?, ?, 60, 6, 50, 'eur')")
    .run(periodBounds(ctx.portfolio.today()).week.start, Date.now());
  assert.equal((await call('/overview')).coins.find((c) => c.coin === 'SOL').advice, 'WACHTEN');
  assert.equal((await call('/signals')).signals[0].advice, 'WACHTEN');
  const coin = await call('/coins/SOL');
  assert.equal(coin.signal.advice, 'WACHTEN');
  assert.equal(coin.signal.levels, null);
  assert.match((await call('/guard')).pause.text, /gepauzeerd/);

  assert.equal((await call('/push')).publicKey, VAPID.publicKey);
  assert.equal((await call('/push/subscribe', 'POST', { endpoint: 'https://evil.example/x', keys: browser() })).status, 400);
  const added = await call('/push/subscribe', 'POST', { endpoint: endpoint(9), keys: browser(), label: 'Android' });
  assert.equal(added.status, 201);
  assert.equal(added.devices[0].current, true);
  assert.equal(JSON.stringify(added).includes('fcm.googleapis'), false, 'adres niet teruggeven');
  pushed.length = 0;
  assert.equal((await call('/push/test', 'POST', {})).sent, 1);
  await call('/auth/logout', 'POST', {});
  assert.equal(ctx.push.configured, false, 'uitgelogd = geen meldingen meer op dat toestel');
});

test('PWA: manifest met PNG-iconen; de service worker bewaart alle bestanden van de app', () => {
  const pub = path.resolve(import.meta.dirname, '../public');
  const manifest = JSON.parse(fs.readFileSync(path.join(pub, 'manifest.webmanifest'), 'utf8'));
  for (const size of ['192x192', '512x512']) assert.ok(manifest.icons.some((i) => i.sizes === size && i.type === 'image/png'), size);
  for (const icon of manifest.icons) assert.ok(fs.existsSync(path.join(pub, icon.src)), icon.src);

  const sw = fs.readFileSync(path.join(pub, 'sw.js'), 'utf8');
  const shell = [...sw.slice(sw.indexOf('const SHELL'), sw.indexOf('];')).matchAll(/'([^']+)'/g)].map((m) => m[1]);
  for (const file of fs.readdirSync(path.join(pub, 'js'), { recursive: true }).filter((f) => f.endsWith('.js')))
    assert.ok(shell.includes(`/js/${file.replaceAll('\\', '/')}`), `${file} ontbreekt in sw.js`);
  for (const url of shell) if (url !== '/' && !url.startsWith('/vendor/')) assert.ok(fs.existsSync(path.join(pub, url)), url);
  assert.match(sw, /pathname\.startsWith\('\/api\/'\)/, 'privédata nooit in de cache');
});
