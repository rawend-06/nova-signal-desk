// Fase 7 (meldingen via Telegram, dagelijkse samenvatting) en de hartslag-bewaking (fase 14, punt 3).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/auth/password.js';
import { createTelegram, redact } from '../src/notify/telegram.js';
import { createNotifier } from '../src/notify/notifier.js';
import { createAlerts, signalMessage, dayKey } from '../src/notify/alerts.js';
import { createMonitor } from '../src/core/monitor.js';
import { createNotificationsRepo } from '../src/db/repos/notifications.js';
import { createScheduler } from '../src/core/scheduler.js';
import { openDatabase, migrate } from '../src/db/index.js';
import { silentLogger } from '../src/core/logger.js';
import { agent, makeContext } from './helpers.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const TOKEN = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw0';

// ── Hulpmiddelen ──

/** Telegram-fetch die alles onthoudt; `fail` laat hem weigeren of onbereikbaar zijn. */
function fakeFetch() {
  const f = {
    calls: [],
    mode: 'ok', // ok | http | net
    fn: async (url, init) => {
      f.calls.push({ url, body: JSON.parse(init.body) });
      if (f.mode === 'net') throw new TypeError('fetch failed', { cause: new Error(`getaddrinfo ENOTFOUND api.telegram.org (${url})`) });
      if (f.mode === 'http') return { ok: false, status: 401, json: async () => ({ description: `Unauthorized ${TOKEN}` }) };
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    },
  };
  return f;
}

function freshRepo() {
  const db = openDatabase(':memory:');
  migrate(db);
  return { db, repo: createNotificationsRepo(db) };
}

const sig = (coin, advice, score, over = {}) => ({
  coin, advice, score, baseScore: score, confidence: 0.6, risk: 0.2, price: 100, horizon: '1–7 dagen',
  levels: { tf: '1d', price: 100, atr: 4, entry: [96, 100], stop: 93, targets: [112, 120], rewardRisk: 2.8, invalidationBelow: 93, invalidationAbove: 112 },
  pros: ['Trend omhoog op 1d'], cons: ['RSI 1h = 74'], warnings: [], why: [], contributors: [], modelVersion: 'v1', ...over,
});

// ── Telegram ──

test('telegram: stuurt platte tekst naar de juiste chat; zonder instellingen een duidelijke fout', async () => {
  const f = fakeFetch();
  const tg = createTelegram({ token: TOKEN, chatId: '12345', fetchImpl: f.fn });
  assert.equal(tg.configured, true);
  await tg.send('hallo');
  assert.match(f.calls[0].url, /\/sendMessage$/);
  assert.equal(f.calls[0].body.chat_id, '12345');
  assert.equal(f.calls[0].body.text, 'hallo');
  assert.equal(f.calls[0].body.parse_mode, undefined, 'geen opmaak: tekst met speciale tekens kan het bericht niet breken');

  const none = createTelegram({});
  assert.equal(none.configured, false);
  await assert.rejects(() => none.send('x'), /niet ingesteld/);
});

test('telegram: het token komt nooit in een foutmelding (HTTP-fout of netwerkfout)', async () => {
  for (const mode of ['http', 'net']) {
    const f = fakeFetch();
    f.mode = mode;
    const tg = createTelegram({ token: TOKEN, chatId: '12345', fetchImpl: f.fn });
    await assert.rejects(
      () => tg.send('x'),
      (err) => {
        assert.ok(!err.message.includes(TOKEN), `token lekt bij ${mode}: ${err.message}`);
        assert.ok(!/\d{9}:AA/.test(err.message));
        return true;
      },
    );
  }
  assert.equal(redact(`bot${TOKEN}/sendMessage`, ''), 'bot[token]/sendMessage');
});

// ── Notifier ──

test('notifier: dezelfde melding binnen de cooldown wordt niet nog eens gestuurd; een mislukte poging telt niet mee', async () => {
  const { repo } = freshRepo();
  const f = fakeFetch();
  const notifier = createNotifier({ telegram: createTelegram({ token: TOKEN, chatId: '1', fetchImpl: f.fn }), repo, log: silentLogger });

  f.mode = 'net';
  assert.equal(await notifier.notify({ kind: 'signal', key: 'k', text: 'a', cooldownMs: HOUR }), 'failed');
  f.mode = 'ok';
  assert.equal(await notifier.notify({ kind: 'signal', key: 'k', text: 'a', cooldownMs: HOUR }), 'sent', 'na een mislukte poging mag het opnieuw');
  assert.equal(await notifier.notify({ kind: 'signal', key: 'k', text: 'a', cooldownMs: HOUR }), 'duplicate');
  assert.equal(await notifier.notify({ kind: 'signal', key: 'andere', text: 'b', cooldownMs: HOUR }), 'sent');
  assert.deepEqual(repo.recent(10).map((r) => r.status).reverse(), ['failed', 'sent', 'sent']);
});

test('notifier: zonder Telegram wordt de melding bewaard als "skipped" (zichtbaar in de app) en niet verstuurd', async () => {
  const { repo } = freshRepo();
  const notifier = createNotifier({ telegram: createTelegram({}), repo, log: silentLogger });
  assert.equal(await notifier.notify({ kind: 'daily', key: 'd', text: 'x', cooldownMs: HOUR }), 'skipped');
  assert.equal(await notifier.notify({ kind: 'daily', key: 'd', text: 'x', cooldownMs: HOUR }), 'duplicate');
  assert.equal(repo.recent(1)[0].status, 'skipped');
});

// ── Signalen, pump & dump en dagelijkse samenvatting ──

function alertsFixture() {
  const f = fakeFetch();
  const ctx = makeContext({ env: { TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_CHAT_ID: '12345' }, telegramFetch: f.fn });
  return { f, ctx };
}

test('meldingen: enkel een NIEUW KOPEN OVERWEGEN-signaal wordt gemeld, niet elke ronde opnieuw', async () => {
  const { f, ctx } = alertsFixture();
  const t = Date.now();
  ctx.signalsRepo.saveRun(1, t - 3 * HOUR, [sig('BTC', 'WACHTEN', 10), sig('ETH', 'VERMIJDEN', -30)]);
  ctx.signalsRepo.saveRun(2, t - 2 * HOUR, [sig('BTC', 'KOPEN OVERWEGEN', 50), sig('ETH', 'WACHTEN', 5)]);
  const r2 = await ctx.alerts.announceRound(2);
  assert.equal(r2.signals, 1);
  assert.equal(f.calls.length, 1);
  const text = f.calls[0].body.text;
  assert.match(text, /BTC: KOPEN OVERWEGEN/);
  assert.match(text, /Score \+50/);
  assert.match(text, /stop 93/);
  assert.match(text, /Geen financieel advies/);

  // Volgende ronde: BTC blijft KOPEN OVERWEGEN → geen nieuwe melding.
  ctx.signalsRepo.saveRun(3, t - HOUR, [sig('BTC', 'KOPEN OVERWEGEN', 52), sig('ETH', 'WACHTEN', 6)]);
  assert.equal((await ctx.alerts.announceRound(3)).signals, 0);
  assert.equal(f.calls.length, 1);

  // BTC valt terug en springt meteen weer omhoog: de cooldown (12 u) voorkomt een tweede melding.
  ctx.signalsRepo.saveRun(4, t, [sig('BTC', 'WACHTEN', 20)]);
  ctx.signalsRepo.saveRun(5, t + 1, [sig('BTC', 'KOPEN OVERWEGEN', 45)]);
  await ctx.alerts.announceRound(4);
  assert.equal((await ctx.alerts.announceRound(5)).signals, 0);
  assert.equal(f.calls.length, 1);
});

test('meldingen: bij VERMIJDEN of risicovolle signalen geen koopmelding; bij een koopsignaal staan de niveaus erin', () => {
  const text = signalMessage(sig('SOL', 'KOPEN OVERWEGEN', 40, { warnings: ['Unlock binnen 5 dagen'], risk: 0.75 }), { medium: 0.4, high: 0.65 });
  assert.match(text, /risico hoog/);
  assert.match(text, /⚠️ Unlock binnen 5 dagen/);
  assert.match(text, /Instapzone 96–100/);
  assert.match(text, /doel 112 \/ 120/);
});

test('meldingen: pump & dump-waarschuwing van Pulse wordt één keer per 24 u gemeld', async () => {
  const { f, ctx } = alertsFixture();
  const runId = ctx.runsRepo.startRun('test', ['pulse']);
  ctx.runsRepo.recordAgentRun({ runId, agent: 'pulse', status: 'ok', durationMs: 5, meta: { pumpDump: ['PEPE'] } });
  ctx.signalsRepo.saveRun(runId, Date.now(), [sig('PEPE', 'VERMIJDEN', -40, { risk: 0.9 })]);
  assert.equal((await ctx.alerts.announceRound(runId)).pumpDump, 1);
  assert.match(f.calls[0].body.text, /PEPE: mogelijke pump & dump/);
  assert.match(f.calls[0].body.text, /geen koopsignaal/);
  assert.equal((await ctx.alerts.announceRound(runId)).pumpDump, 0);
  assert.equal(f.calls.length, 1);
});

test('dagelijkse samenvatting: telt de adviezen, noemt de beste kansen, meldt verouderde analyse; één per dag', async () => {
  const { f, ctx } = alertsFixture();
  const t = Date.now();
  ctx.signalsRepo.saveRun(1, t - 8 * HOUR, [sig('BTC', 'KOPEN OVERWEGEN', 55), sig('ETH', 'WACHTEN', 5), sig('SOL', 'VERMIJDEN', -40), sig('ADA', 'KOPEN OVERWEGEN', 40)]);
  const text = ctx.alerts.summaryText(t);
  assert.match(text, /4 munten: 2× kopen overwegen, 1× wachten, 1× vermijden/);
  assert.ok(text.indexOf('BTC') < text.indexOf('ADA'), 'sterkste score eerst');
  assert.match(text, /laatste analyse is 8 uur oud/);
  assert.match(text, /Geen financieel advies/);

  assert.equal(await ctx.alerts.dailySummary(t), 'sent');
  assert.equal(await ctx.alerts.dailySummary(t + HOUR), 'duplicate', 'dezelfde dag nooit twee keer');
  assert.equal(f.calls.length, 1);

  const empty = makeContext().alerts.summaryText();
  assert.match(empty, /nog geen signalen/);
});

test('dagsleutel gebruikt de tijdzone van de app (niet UTC)', () => {
  const ts = Date.parse('2026-11-12T23:30:00Z'); // 00:30 in Brussel op 13 november
  assert.equal(dayKey(ts, 'Europe/Brussels'), '2026-11-13');
  assert.equal(dayKey(ts, 'UTC'), '2026-11-12');
});

test('planner: het verwachte interval van een taak komt uit de cron-planning', () => {
  const s = createScheduler({ heartbeatsRepo: { ok() {}, fail() {} }, log: silentLogger });
  s.add('kwartier', '*/15 * * * *', () => {});
  s.add('dagelijks', '0 8 * * *', () => {});
  const by = Object.fromEntries(s.list().map((j) => [j.name, j.intervalMs]));
  assert.equal(by.kwartier, 15 * MIN);
  assert.equal(by.dagelijks, 24 * HOUR);
  s.stopAll();
});

// ── Hartslag-bewaking ──

/** Monitor met een nepklok, nepbeats en een nep-Telegram. */
function monitorFixture({ beats = [], jobs = [{ name: 'agent.radar', intervalMs: 15 * MIN }], ollamaUp = true, disk = { usedPct: 40, freeBytes: 50e9 }, settings = {}, repo: sharedRepo, startedAt } = {}) {
  const { db, repo } = sharedRepo ? { db: sharedRepo.db, repo: sharedRepo.repo } : freshRepo();
  const f = fakeFetch();
  const st = { t: 1_000_000_000_000, beats, jobs, ollamaUp, disk, startedAt: startedAt ?? 1_000_000_000_000 - 10 * HOUR };
  const notifier = createNotifier({ telegram: createTelegram({ token: TOKEN, chatId: '1', fetchImpl: f.fn }), repo, log: silentLogger });
  const monitor = createMonitor({
    heartbeatsRepo: { all: () => st.beats },
    repo,
    scheduler: { list: () => st.jobs },
    ollama: { status: async () => (st.ollamaUp ? { up: true, version: '0.5' } : { up: false, error: 'ECONNREFUSED' }) },
    db,
    notifier,
    log: silentLogger,
    dataDir: '.',
    startedAt: st.startedAt,
    settings,
    now: () => st.t,
    diskInfo: async () => st.disk,
  });
  return { st, f, repo, db, monitor, texts: () => f.calls.map((c) => c.body.text) };
}

const beat = (task, over = {}) => ({ task, lastOkAt: null, lastErrorAt: null, lastError: null, failCount: 0, lastDurationMs: 1, ...over });
const levelOf = (checks, key) => checks.find((c) => c.key === key)?.level;

test('bewaking: alles in orde → alle taken en bronnen 🟢 en geen enkele melding', async () => {
  const fx = monitorFixture({ beats: [beat('agent.radar', { lastOkAt: 1_000_000_000_000 - 5 * MIN }), beat('source.binance', { lastOkAt: 1_000_000_000_000 - MIN })] });
  const checks = await fx.monitor.tick();
  for (const c of checks) assert.equal(c.level, 'good', `${c.key}: ${c.detail}`);
  assert.deepEqual(checks.map((c) => c.key).sort(), ['database', 'disk', 'ollama', 'source:binance', 'task:agent.radar']);
  assert.equal(fx.f.calls.length, 0);
});

test('bewaking: taak te laat → eerst 🟠, dan 🔴 met één melding; daarna geen herhaling en één "opgelost"', async () => {
  const fx = monitorFixture({ beats: [beat('agent.radar', { lastOkAt: 1_000_000_000_000 - 30 * MIN })] });
  assert.equal(levelOf(await fx.monitor.tick(), 'task:agent.radar'), 'warn', '30 min bij een taak van 15 min: loopt achter, nog geen alarm');
  assert.equal(fx.f.calls.length, 0);

  fx.st.t += 30 * MIN; // nu 60 min geleden > 2 × 15 + 10 = 40 min
  assert.equal(levelOf(await fx.monitor.tick(), 'task:agent.radar'), 'bad');
  assert.equal(fx.f.calls.length, 1);
  assert.match(fx.texts()[0], /🔴 Probleem: Taak agent\.radar/);
  assert.match(fx.texts()[0], /verwacht om de 15 min/);

  for (let i = 0; i < 5; i++) {
    fx.st.t += MIN;
    await fx.monitor.tick();
  }
  assert.equal(fx.f.calls.length, 1, 'maximaal één melding per probleem');

  fx.st.beats = [beat('agent.radar', { lastOkAt: fx.st.t - MIN })];
  fx.st.t += MIN;
  assert.equal(levelOf(await fx.monitor.tick(), 'task:agent.radar'), 'good');
  assert.equal(fx.f.calls.length, 2);
  assert.match(fx.texts()[1], /🟢 Opgelost: Taak agent\.radar/);

  fx.st.t += MIN;
  await fx.monitor.tick();
  assert.equal(fx.f.calls.length, 2, 'en ook de "opgelost" komt maar één keer');
  assert.equal(fx.repo.states().length, 0, 'toestand opgeruimd');
});

test('bewaking: na een herstart van de app komt er geen tweede melding voor hetzelfde probleem', async () => {
  const fx = monitorFixture({ beats: [beat('agent.radar', { lastOkAt: 1_000_000_000_000 - 3 * HOUR })] });
  await fx.monitor.tick();
  assert.equal(fx.f.calls.length, 1);

  // "Herstart": nieuwe monitor, dezelfde database.
  const again = monitorFixture({ beats: fx.st.beats, repo: { db: fx.db, repo: fx.repo } });
  again.st.startedAt = fx.st.t - 20 * MIN; // de app draait pas 20 min; de taak is nog steeds te laat (laatst gelukt 3 u geleden)
  await again.monitor.tick();
  assert.equal(again.f.calls.length, 0, 'geen dubbele melding');
});

test('bewaking: net na een start (of na lange stilstand) krijgen taken eerst de tijd om te lopen', async () => {
  // Laatst gelukt 3 u geleden, maar de app draait pas 2 minuten: nog geen alarm.
  const fx = monitorFixture({ beats: [beat('agent.radar', { lastOkAt: 1_000_000_000_000 - 3 * HOUR })], startedAt: 1_000_000_000_000 - 2 * MIN });
  const checks = await fx.monitor.tick();
  assert.equal(levelOf(checks, 'task:agent.radar'), 'good');
  assert.equal(fx.f.calls.length, 0);
});

test('bewaking: een taak die nooit gelukt is, krijgt na de marge een melding (niet meteen)', async () => {
  const fx = monitorFixture({ beats: [], startedAt: 1_000_000_000_000 - 5 * MIN });
  assert.equal(levelOf(await fx.monitor.tick(), 'task:agent.radar'), 'good');
  fx.st.t += 40 * MIN; // 45 min na de start > 40 min
  assert.equal(levelOf(await fx.monitor.tick(), 'task:agent.radar'), 'bad');
  assert.match(fx.texts()[0], /nog nooit gelukt/);
});

test('bewaking: databron faalt → 🟠, pas na de ingestelde tijd 🔴 + melding; herstel geeft "opgelost"', async () => {
  const t0 = 1_000_000_000_000;
  const fx = monitorFixture({
    jobs: [],
    settings: { sourceFailMinutes: 30 },
    beats: [beat('source.coingecko', { lastOkAt: t0 - 10 * MIN, lastErrorAt: t0 - MIN, lastError: 'HTTP 429', failCount: 3 })],
  });
  assert.equal(levelOf(await fx.monitor.tick(), 'source:coingecko'), 'warn');
  assert.equal(fx.f.calls.length, 0);

  fx.st.t += 25 * MIN; // 35 min sinds de laatste goede ophaling > 30
  fx.st.beats = [beat('source.coingecko', { lastOkAt: t0 - 10 * MIN, lastErrorAt: fx.st.t - MIN, lastError: 'HTTP 429', failCount: 9 })];
  assert.equal(levelOf(await fx.monitor.tick(), 'source:coingecko'), 'bad');
  assert.match(fx.texts()[0], /Bron coingecko/);
  assert.match(fx.texts()[0], /HTTP 429/);

  fx.st.beats = [beat('source.coingecko', { lastOkAt: fx.st.t, lastErrorAt: fx.st.t - 5 * MIN, failCount: 0 })];
  await fx.monitor.tick();
  assert.match(fx.texts().at(-1), /Opgelost: Bron coingecko/);
  assert.equal(fx.f.calls.length, 2);
});

test('bewaking: Ollama die even niet reageert geeft geen alarm; langer dan de grens wel (één keer), herstel geeft "opgelost"', async () => {
  const fx = monitorFixture({ jobs: [], ollamaUp: false, settings: { ollamaMinutes: 5 } });
  assert.equal(levelOf(await fx.monitor.tick(), 'ollama'), 'warn');
  fx.st.t += 3 * MIN;
  assert.equal(levelOf(await fx.monitor.tick(), 'ollama'), 'warn');
  assert.equal(fx.f.calls.length, 0);

  fx.st.t += 3 * MIN; // 6 min onbereikbaar
  assert.equal(levelOf(await fx.monitor.tick(), 'ollama'), 'bad');
  assert.equal(fx.f.calls.length, 1);
  assert.match(fx.texts()[0], /Ollama/);
  fx.st.t += MIN;
  await fx.monitor.tick();
  assert.equal(fx.f.calls.length, 1);

  fx.st.ollamaUp = true;
  fx.st.t += MIN;
  await fx.monitor.tick();
  assert.match(fx.texts()[1], /Opgelost: Ollama/);
});

test('bewaking: Ollama die binnen de grens terugkomt geeft nooit een melding', async () => {
  const fx = monitorFixture({ jobs: [], ollamaUp: false, settings: { ollamaMinutes: 5 } });
  await fx.monitor.tick();
  fx.st.t += 2 * MIN;
  fx.st.ollamaUp = true;
  await fx.monitor.tick();
  assert.equal(fx.f.calls.length, 0);
  assert.equal(fx.repo.states().length, 0);
});

test('bewaking: schijf bijna vol → melding; met een kleine marge terug naar groen', async () => {
  const fx = monitorFixture({ jobs: [], settings: { diskPct: 90 }, disk: { usedPct: 93, freeBytes: 7e9 } });
  assert.equal(levelOf(await fx.monitor.tick(), 'disk'), 'bad');
  assert.match(fx.texts()[0], /Schijfruimte/);
  assert.match(fx.texts()[0], /93% gebruikt/);

  fx.st.disk = { usedPct: 89, freeBytes: 11e9 }; // net onder de grens: nog niet "opgelost" (marge van 2 punten)
  fx.st.t += MIN;
  assert.equal(levelOf(await fx.monitor.tick(), 'disk'), 'bad');
  assert.equal(fx.f.calls.length, 1);

  fx.st.disk = { usedPct: 70, freeBytes: 30e9 };
  fx.st.t += MIN;
  await fx.monitor.tick();
  assert.match(fx.texts()[1], /Opgelost: Schijfruimte/);
});

test('bewaking: weinig vrije ruimte in bytes geeft ook alarm, ook bij een lage percentage-grens', async () => {
  const fx = monitorFixture({ jobs: [], disk: { usedPct: 50, freeBytes: 100 * 1048576 } });
  assert.equal(levelOf(await fx.monitor.tick(), 'disk'), 'bad');
});

test('bewaking: als Telegram niet bereikbaar is wordt later opnieuw geprobeerd (niet elke minuut) en daarna nog steeds maar één keer gemeld', async () => {
  const fx = monitorFixture({ jobs: [], disk: { usedPct: 95, freeBytes: 5e9 } });
  fx.f.mode = 'net';
  await fx.monitor.tick();
  assert.equal(fx.f.calls.length, 1, 'eerste poging mislukt');
  fx.st.t += MIN;
  await fx.monitor.tick();
  assert.equal(fx.f.calls.length, 1, 'binnen 5 minuten geen nieuwe poging');
  fx.f.mode = 'ok';
  fx.st.t += 5 * MIN;
  await fx.monitor.tick();
  assert.equal(fx.f.calls.length, 2, 'na de pauze lukt het');
  fx.st.t += 10 * MIN;
  await fx.monitor.tick();
  assert.equal(fx.f.calls.length, 2);
});

test('bewaking: zonder Telegram draait alles door; problemen zijn zichtbaar in de app en worden niet elke minuut herhaald', async () => {
  const { db, repo } = freshRepo();
  const notifier = createNotifier({ telegram: createTelegram({}), repo, log: silentLogger });
  const monitor = createMonitor({
    heartbeatsRepo: { all: () => [] },
    repo,
    scheduler: { list: () => [] },
    ollama: { status: async () => ({ up: true, version: '1' }) },
    db,
    notifier,
    log: silentLogger,
    dataDir: '.',
    diskInfo: async () => ({ usedPct: 99, freeBytes: 1e9 }),
  });
  await monitor.tick();
  await monitor.tick();
  assert.equal(repo.recent(10).filter((r) => r.kind === 'monitor').length, 1);
  assert.equal(monitor.last().find((c) => c.key === 'disk').level, 'bad');
});

test('bewaking: een niet meer bestaande taak laat geen oude toestand achter', async () => {
  const fx = monitorFixture({ beats: [beat('agent.radar', { lastOkAt: 1_000_000_000_000 - 3 * HOUR })] });
  await fx.monitor.tick();
  assert.ok(fx.repo.state('task:agent.radar'));
  fx.st.jobs = [];
  await fx.monitor.tick();
  assert.equal(fx.repo.state('task:agent.radar'), null);
});

test('bewaking: de bewaking controleert zichzelf niet (dat doet een externe ping op /health)', async () => {
  const fx = monitorFixture({ jobs: [{ name: 'bewaking.hartslag', intervalMs: MIN }] });
  const checks = await fx.monitor.tick();
  assert.ok(!checks.some((c) => c.key.includes('bewaking')));
});

// ── API: /health, /api/system, /api/notifications ──

let server, base, ctx, tg;

before(async () => {
  tg = fakeFetch();
  ctx = makeContext({
    agents: [agent('radar')],
    env: { TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_CHAT_ID: '12345' },
    telegramFetch: tg.fn,
  });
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

test('/health: publiek, geeft enkel een aantal problemen (geen details)', async () => {
  const res = await fetch(`${base}/health`);
  const body = await res.json();
  assert.equal(body.problems, 0);
  assert.deepEqual(Object.keys(body).sort(), ['db', 'ollama', 'problems', 'status', 'time', 'uptimeSec']);
});

test('/api/system: bevat de status van alle taken en bronnen met 🟢/🟠/🔴-niveau', async () => {
  ctx.scheduler.add('test.taak', '*/15 * * * *', () => {});
  try {
  ctx.heartbeatsRepo.ok('source.testbron', 12);
  const s = await login();
  const d = await (await fetch(`${base}/api/system`, { headers: { cookie: s.cookie } })).json();
  const keys = d.monitor.checks.map((c) => c.key);
  assert.ok(keys.includes('task:test.taak'));
  assert.ok(keys.includes('source:testbron'));
  assert.ok(keys.includes('ollama') && keys.includes('disk') && keys.includes('database'));
  for (const c of d.monitor.checks) assert.ok(['good', 'warn', 'bad'].includes(c.level));
  assert.ok(d.monitor.checkedAt > 0);
  } finally {
    ctx.scheduler.stopAll();
  }
});

test('/api/notifications: login vereist; testbericht gaat via Telegram; een fout toont geen token', async () => {
  assert.equal((await fetch(`${base}/api/notifications`)).status, 401);
  const s = await login();
  const send = (method, path) =>
    fetch(base + path, { method, headers: { cookie: s.cookie, 'X-CSRF-Token': s.csrfToken, 'Content-Type': 'application/json' }, body: method === 'POST' ? '{}' : undefined });

  const before = tg.calls.length;
  const ok = await send('POST', '/api/notifications/test');
  assert.equal(ok.status, 200);
  assert.equal(tg.calls.length, before + 1);
  assert.match(tg.calls.at(-1).body.text, /testbericht/);

  // Zonder CSRF-token wordt het geweigerd.
  const noCsrf = await fetch(`${base}/api/notifications/test`, { method: 'POST', headers: { cookie: s.cookie, 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(noCsrf.status, 403);

  tg.mode = 'http';
  const bad = await send('POST', '/api/notifications/test');
  assert.equal(bad.status, 502);
  const text = JSON.stringify(await bad.json());
  assert.ok(!text.includes(TOKEN), 'token lekt niet naar de browser');
  tg.mode = 'ok';

  const list = await (await fetch(`${base}/api/notifications`, { headers: { cookie: s.cookie } })).json();
  assert.equal(list.telegram.configured, true);
  assert.ok(list.notifications.length >= 2);
  assert.ok(!JSON.stringify(list).includes(TOKEN));
});

test('/api/notifications/test: zonder Telegram een duidelijke uitleg (400)', async () => {
  const c2 = makeContext();
  c2.usersRepo.create('rawen', await hashPassword('een-heel-sterk-wachtwoord', 4));
  const srv = createApp(c2).listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  try {
    const b = `http://127.0.0.1:${srv.address().port}`;
    const res = await fetch(`${b}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'rawen', password: 'een-heel-sterk-wachtwoord' }) });
    const { csrfToken } = await res.json();
    const cookie = res.headers.get('set-cookie').split(';')[0];
    const r = await fetch(`${b}/api/notifications/test`, { method: 'POST', headers: { cookie, 'X-CSRF-Token': csrfToken, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /TELEGRAM_BOT_TOKEN/);
  } finally {
    srv.close();
  }
});

test('env: een ongeldig Telegram-token of chat-id stopt de app met een duidelijke fout', async () => {
  const { testEnv } = await import('./helpers.js');
  assert.throws(() => testEnv({ TELEGRAM_BOT_TOKEN: 'geen-token' }), /bot-token/);
  assert.throws(() => testEnv({ TELEGRAM_CHAT_ID: 'abc' }), /chat-id/);
  const env = testEnv({ TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_CHAT_ID: '-1001234567890' });
  assert.equal(env.TELEGRAM_CHAT_ID, '-1001234567890');
  assert.equal(testEnv().ANALYSIS_CRON, '0 * * * *', 'volledige analyse elk uur');
  assert.equal(testEnv().DAILY_SUMMARY_CRON, '0 8 * * *');
});
