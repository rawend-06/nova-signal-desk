// Fase 8: zelflerend systeem — narekenen, leren met veiligheidsregels, walk-forward, versies/terugzetten,
// feedback en de API/pagina-gegevens.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/auth/password.js';
import { loadConfigFiles } from '../src/config/files.js';
import { normalizeResult } from '../src/core/agentContract.js';
import trendline from '../src/agents/trendline.js';
import sentinel from '../src/agents/sentinel.js';
import { buildSignals } from '../src/scoring/engine.js';
import { analyzeTimeframe, combineTimeframes, scoreFromFactors, combineTfScores } from '../src/analysis/technical.js';
import { marketPhase, multiplierFor, inheritedMultiplier, segmentLabel } from '../src/learning/segments.js';
import { simulateScore } from '../src/learning/features.js';
import { ranks, rankCorrelation, tStat } from '../src/learning/stats.js';
import { learn, thin, measure } from '../src/learning/learner.js';
import { changeSentence } from '../src/learning/explain.js';
import { createChatContext } from '../src/chat/context.js';
import { agent, makeContext } from './helpers.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const config = loadConfigFiles();
const scoring = config.scoring;
const L = scoring.learning;

// Deterministische "random" (mulberry32), zodat de tests altijd hetzelfde doen.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const feat = (radar, pulse, over = {}) => ({
  v: 1, type: 'groot', phase: 'stijgend', btcTrend: 0.5,
  agents: { radar: { s: radar, c: 0.5, w: 1 }, pulse: { s: pulse, c: 0.5, w: 1 } },
  risk: null, info: {}, ...over,
});

/**
 * Gemeten signalen: 5 munten, om de 73 u een signaal (overleeft het uitdunnen).
 * `ret(radar, pulse, i, n)` bepaalt het latere rendement.
 */
function dataset({ n = 200, seed = 7, ret, start = Date.UTC(2026, 0, 1) }) {
  const r = rng(seed);
  const coins = ['BTC', 'ETH', 'SOL', 'XRP', 'ADA'];
  return Array.from({ length: n }, (_, i) => {
    const radar = Math.round(r() * 200 - 100);
    const pulse = Math.round(r() * 200 - 100);
    return {
      signalId: i + 1,
      coin: coins[i % coins.length],
      ts: start + Math.floor(i / coins.length) * 73 * HOUR,
      advice: 'WACHTEN',
      features: feat(radar, pulse),
      returnPct: ret(radar, pulse, i, n) + (r() - 0.5) * 6,
      maxDownPct: -r() * 10,
    };
  });
}
const START = { id: 1, params: { multipliers: {} } };

// ── Segmenten en statistiek ──

test('marktfase uit de BTC-trend; opzoeken gaat van specifiek naar algemeen', () => {
  assert.equal(marketPhase(1), 'stijgend');
  assert.equal(marketPhase(0.5), 'stijgend');
  assert.equal(marketPhase(0), 'zijwaarts');
  assert.equal(marketPhase(-0.5), 'dalend');
  assert.equal(marketPhase(null), null);
  const p = { multipliers: { alle: { 'agent.pulse': 0.9 }, meme: { 'agent.pulse': 0.8 }, 'meme|dalend': { 'agent.pulse': 0.7 } } };
  assert.equal(multiplierFor(p, 'meme', 'dalend', 'agent.pulse'), 0.7);
  assert.equal(multiplierFor(p, 'meme', 'stijgend', 'agent.pulse'), 0.8);
  assert.equal(multiplierFor(p, 'groot', 'dalend', 'agent.pulse'), 0.9);
  assert.equal(multiplierFor(p, 'groot', null, 'agent.radar'), 1);
  assert.equal(inheritedMultiplier(p, 'meme|stijgend', 'agent.pulse'), 0.8, 'een nieuw segment start van zijn ouder');
  assert.equal(segmentLabel('meme|dalend'), 'meme coins in een dalende markt');
  assert.equal(segmentLabel('groot|zijwaarts'), 'grote munten in een zijwaartse markt');
});

test('rangcorrelatie: gelijke waarden, perfect, omgekeerd en geen variatie', () => {
  assert.deepEqual(ranks([10, 20, 20, 5]), [2, 3.5, 3.5, 1]);
  assert.equal(rankCorrelation([1, 2, 3, 4], [10, 20, 30, 1000]), 1, 'rangen: een uitschieter telt niet zwaarder');
  assert.equal(rankCorrelation([1, 2, 3, 4], [4, 3, 2, 1]), -1);
  assert.equal(rankCorrelation([1, 1, 1, 1], [1, 2, 3, 4]), null);
  assert.ok(tStat(0.3, 100) > 3);
  assert.equal(tStat(null, 100), 0);
});

// ── Narekenen ──

test('scoreFromFactors en combineTfScores geven dezelfde score als de analyse zelf', () => {
  const candles = Array.from({ length: 260 }, (_, i) => {
    const close = 100 + i * 0.4 + Math.sin(i / 4) * 4;
    return { time: i * DAY, open: close - 0.3, high: close + 2, low: close - 2, close, volume: 10 + (i % 7) };
  });
  const a = analyzeTimeframe(candles, '1d');
  const b = analyzeTimeframe(candles.slice(0, 200).map((c) => ({ ...c, close: c.close * 0.9 })), '4h');
  assert.equal(scoreFromFactors(a.factors), a.score);
  assert.equal(combineTfScores({ '1d': a.score, '4h': b.score }).score, combineTimeframes({ '1d': a, '4h': b }).score);
  const w = analyzeTimeframe(candles, '1d', { weights: { trend: 0.6, macd: 0 } });
  assert.equal(w.score, scoreFromFactors(a.factors, { trend: 0.6, macd: 0 }));
});

function candleSet(base, drift, now) {
  const mk = (tfMs, n, d) =>
    Array.from({ length: n }, (_, i) => {
      const close = base * (1 + d * i + Math.sin(i / 5) * 0.03);
      return { time: now - (n - i) * tfMs, open: close * 0.998, high: close * 1.02, low: close * 0.98, close, volume: 100 + ((i * 37) % 50) };
    });
  return { '1d': mk(DAY, 260, drift), '4h': mk(4 * HOUR, 260, drift / 3), '1h': mk(HOUR, 260, -drift / 5) };
}

test('een signaal narekenen met het model waarmee het gemaakt is, geeft exact dezelfde eindscore', async () => {
  const now = Date.UTC(2026, 10, 1);
  const sets = { BTC: candleSet(60000, 0.002, now), DOGE: candleSet(0.2, -0.001, now) };
  const candles = { get: (sym, tf) => sets[sym]?.[tf] ?? [] };
  const model = {
    id: 5,
    version: 'v5',
    params: {
      multipliers: {
        alle: { 'agent.radar': 1.1, 'trend.macd': 0.8, 'risk.volatility': 1.2 },
        meme: { 'agent.trendline': 0.9, 'trend.trend': 1.1, 'risk.meme': 0.5 },
        'groot|stijgend': { 'trend.momentum': 1.25 },
      },
    },
  };
  const results = {};
  for (const m of [model, { id: 1, version: 'v1', params: { multipliers: {} } }]) {
    const ctx = { coins: ['BTC', 'DOGE'], config, now, candles, model: m };
    const tl = normalizeResult(await trendline.run(ctx));
    const radar = normalizeResult({
      coins: { BTC: { score: 20, confidence: 0.4 }, DOGE: { score: -35, confidence: 0.3 } },
      meta: { market: { BTC: { price: 60000, cap: 1.2e12, vol: 3e10, ch24: 1 }, DOGE: { price: 0.2, cap: 3e10, vol: 2e8, ch24: -18 } }, global: { fearGreed: 85 } },
    });
    const sen = normalizeResult(await sentinel.run({ ...ctx, pulse: null, results: { radar, trendline: tl, pulse: null } }));
    results[m.version] = buildSignals({
      results: { radar, trendline: tl, sentinel: sen },
      weights: { radar: 1, trendline: 1.3, sentinel: 1 },
      coinsConfig: config.coins.coins,
      scoring,
      model: m,
    });
  }
  const learned = results.v5;
  assert.equal(learned.length, 2);
  for (const s of learned) {
    assert.equal(s.modelVersion, 'v5');
    assert.ok(s.features.agents.trendline.tf['1d'], 'Trendline-factoren per timeframe bewaard');
    assert.equal(simulateScore(s.features, model.params, scoring).score, s.score, `${s.coin}: zelfde score als de echte engine`);
    const plain = results.v1.find((x) => x.coin === s.coin);
    assert.equal(simulateScore(plain.features, {}, scoring).score, plain.score, `${s.coin}: ook zonder aanpassingen`);
  }
  assert.equal(learned.find((s) => s.coin === 'DOGE').features.type, 'meme');
  assert.ok(learned.some((s) => s.score !== results.v1.find((x) => x.coin === s.coin).score), 'het model verandert echt iets');
});

// ── Leren ──

test('uitdunnen: per munt hoogstens één signaal per horizon', () => {
  const rows = Array.from({ length: 24 * 10 }, (_, i) => ({ coin: 'BTC', ts: i * HOUR }));
  assert.equal(thin(rows, 72).length, 4);
  assert.equal(thin([...rows, { coin: 'ETH', ts: 5 * HOUR }], 72).length, 5);
});

test('te weinig data → niets aanpassen', () => {
  const r = learn({ samples: dataset({ n: 20, ret: (a) => a / 10 }), current: START, scoring });
  assert.equal(r.status, 'te_weinig_data');
  assert.equal(r.params, undefined);
});

test('voorspellende agent weegt zwaarder, misleidende lichter — maximaal ±10 % en alleen na een betere toets', () => {
  const samples = dataset({ ret: (radar, pulse) => 0.08 * radar - 0.04 * pulse });
  const r = learn({ samples, current: START, scoring });
  assert.equal(r.status, 'overgenomen', r.message);
  assert.ok(r.metrics.newIc > r.metrics.oldIc, 'nieuw model scoort beter op de toets');
  assert.ok(r.metrics.train + r.metrics.test <= samples.length);
  const all = r.params.multipliers.alle;
  assert.ok(all['agent.radar'] > 1 && all['agent.radar'] <= 1.1 + 1e-9, `radar ${all['agent.radar']}`);
  assert.ok(all['agent.pulse'] < 1 && all['agent.pulse'] >= 0.9 - 1e-9, `pulse ${all['agent.pulse']}`);
  for (const c of r.changes) assert.ok(Math.abs(c.to / c.from - 1) <= L.maxStep + 1e-9, `${c.knob} max. ±10 %`);
  assert.ok(r.insights.alle.knobs['agent.radar'].verdict === 'voorspellend');
  assert.equal(r.insights['meme|dalend'].n, 0);
  assert.ok(r.params.dataUntil >= samples.at(-1).ts - 1);
  assert.match(changeSentence(r.changes.find((c) => c.knob === 'agent.pulse')), /Sentiment .* averechts .* minder/);
});

test('walk-forward: een voorstel dat op nieuwe data slechter scoort, wordt afgewezen', () => {
  // Eerst helpt Radar, in de nieuwste periode werkt hij omgekeerd.
  const samples = dataset({ ret: (radar, pulse, i, n) => (i < n * 0.7 ? 0.08 : -0.08) * radar });
  const r = learn({ samples, current: START, scoring });
  assert.equal(r.status, 'afgewezen', r.message);
  assert.equal(r.params, null);
  assert.ok(r.rejectedParams.multipliers.alle['agent.radar'] > 1);
  assert.ok(r.metrics.newIc <= r.metrics.oldIc);
});

test('na een aanpassing pas opnieuw leren met genoeg nieuwe metingen', () => {
  const samples = dataset({ ret: (radar) => 0.08 * radar });
  const r = learn({ samples, current: { id: 2, params: { multipliers: {}, dataUntil: samples.at(-5).ts } }, scoring });
  assert.equal(r.status, 'wachten');
});

test('een gewicht blijft binnen de grenzen, ook na veel nachten', () => {
  let current = START;
  const samples = dataset({ n: 300, ret: (radar) => 0.1 * radar });
  for (let night = 0; night < 30; night++) {
    const r = learn({ samples, current: { ...current, params: { ...current.params, dataUntil: null } }, scoring });
    if (r.status === 'overgenomen') current = { id: night + 2, params: r.params };
  }
  const m = current.params.multipliers.alle['agent.radar'];
  assert.ok(m <= L.maxMultiplier && m > 1.5, `radar ${m}`);
});

test('feedback telt mee, maar samen nooit zwaarder dan de helft van de echte metingen', () => {
  const rows = dataset({ n: 40, ret: () => 0 }).map((s, i) => ({ ...s, returnPct: i % 2 ? 1 : -1 }));
  const fb = Array.from({ length: 400 }, (_, i) => ({ advice: 'KOPEN OVERWEGEN', vote: 1, features: feat(i % 100, 0), ts: 0 }));
  const without = measure('agent.radar', rows, scoring);
  const withFb = measure('agent.radar', rows, scoring, fb, 0.3);
  assert.equal(withFb.nFeedback, 400);
  assert.ok(withFb.ic > without.ic, 'duim omhoog bij hoge Radar-score maakt Radar voorspellender');
  // Effectief n = 40 echte + hoogstens 20 (de helft) aan feedback.
  assert.ok(Math.abs(withFb.t) <= Math.abs(tStat(withFb.ic, 60)) + 1e-6);
  assert.equal(measure('risk.volatility', rows, scoring, fb, 0.3).nFeedback, 0, 'risico leert enkel van echte dalingen');
});

// ── Dienst, database en API ──

const sigRow = (coin, advice, score, features) => ({
  coin, advice, score, baseScore: score, confidence: 0.5, risk: null, price: 100, horizon: null, levels: null,
  pros: [], cons: [], warnings: [], why: ['x'], contributors: [], modelVersion: 'v1', features,
});

/** Signalen + uitkomsten (72 u) in de database. */
function seed(ctx, samples, runOffset = 1000) {
  samples.forEach((s, i) => {
    const runId = runOffset + i;
    ctx.signalsRepo.saveRun(runId, s.ts, [sigRow(s.coin, s.advice, 0, s.features)]);
    const id = ctx.signalsRepo.forRun(runId)[0].id;
    ctx.outcomesRepo.save({ signalId: id, horizonH: 72, targetTs: s.ts + 72 * HOUR, checkedTs: s.ts + 73 * HOUR, status: 'ok', returnPct: s.returnPct, maxDownPct: s.maxDownPct });
  });
}

let ctx, server, base;
before(async () => {
  ctx = makeContext({
    agents: [
      agent('radar', { run: async () => ({ coins: { BTC: { score: 60, confidence: 0.6 } } }) }),
      agent('pulse', { run: async () => ({ coins: { BTC: { score: -20, confidence: 0.5 } } }) }),
    ],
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
const get = async (path, s) => (await fetch(base + path, { headers: { cookie: s.cookie } })).json();
const send = (method, path, s, body) =>
  fetch(base + path, { method, headers: { cookie: s.cookie, 'X-CSRF-Token': s.csrfToken, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });

test('startmodel v1 bestaat; een ronde bewaart kenmerken en modelversie', async () => {
  assert.equal(ctx.learning.activeModel().version, 'v1');
  const res = await ctx.nova.runRound();
  const [s] = ctx.signalsRepo.forRun(res.runId);
  assert.equal(s.modelVersion, 'v1');
  const raw = ctx.db.prepare('SELECT features_json FROM signals WHERE id = ?').pluck().get(s.id);
  const f = JSON.parse(raw);
  assert.equal(f.type, 'groot');
  assert.deepEqual(Object.keys(f.agents).sort(), ['pulse', 'radar']);
  assert.equal(simulateScore(f, {}, scoring).score, s.score);
});

test('leer-job: nieuw model overgenomen, bewaard en gebruikt in de volgende ronde; samenvatting en chat weten het', async () => {
  seed(ctx, dataset({ ret: (radar, pulse) => 0.08 * radar - 0.04 * pulse }));
  const r = await ctx.learning.run();
  assert.equal(r.status, 'overgenomen', r.message);
  const v = ctx.learningRepo.active();
  assert.equal(v.id, r.modelId);
  assert.equal(v.source, 'leren');
  assert.match(v.summary, /zwaarder|minder/);
  assert.equal(ctx.learning.activeModel().version, `v${v.id}`);

  const res = await ctx.nova.runRound();
  const [s] = ctx.signalsRepo.forRun(res.runId);
  assert.equal(s.modelVersion, `v${v.id}`);
  const radarW = s.contributors.find((c) => c.agent === 'radar').weight;
  assert.ok(radarW > 1 && radarW <= 1.1, `radar-gewicht ${radarW}`);
  assert.ok(ctx.nova.listAgents().find((a) => a.name === 'radar').learned.alle > 1);

  assert.match(ctx.alerts.summaryText(), /Nova heeft iets geleerd: modelversie v\d+/);
  const chat = createChatContext(ctx).build('Wat heb je geleerd?');
  assert.equal(chat.data.geleerd.actieveVersie, `v${v.id}`);
  const logged = ctx.notificationsRepo.recent?.(5) ?? ctx.db.prepare("SELECT * FROM notifications WHERE kind = 'learning'").all();
  assert.ok(logged.length >= 1, 'melding (bewaard; Telegram staat in de test uit)');
});

test('opnieuw leren zonder nieuwe metingen verandert niets; pauze ook niet', async () => {
  const before = ctx.learningRepo.active().id;
  assert.equal((await ctx.learning.run()).status, 'wachten');
  ctx.learning.setPaused(true);
  assert.equal((await ctx.learning.run()).status, 'gepauzeerd');
  ctx.learning.setPaused(false);
  assert.equal(ctx.learningRepo.active().id, before);
});

test('API: overzicht, feedback (validatie) en terugzetten met bevestiging', async () => {
  const s = await login();
  const d = await get('/api/learning', s);
  assert.equal(d.active.source, 'leren');
  assert.ok(d.active.adjustments.length > 0);
  assert.ok(d.versions.length >= 2);
  assert.ok(d.measured.samples > 30);
  assert.ok(d.measured.knobs.some((k) => k.key === 'agent.radar' && k.label.includes('Radar')));
  assert.equal(d.measured.insights.alle.knobs['agent.radar'].verdict, 'voorspellend');
  assert.ok(d.log.length >= 3);

  const sigId = ctx.signalsRepo.forRun(ctx.signalsRepo.latestRunId())[0].id;
  assert.equal((await send('PUT', `/api/feedback/${sigId}`, s, { vote: 2 })).status, 400);
  assert.equal((await send('PUT', `/api/feedback/${sigId}`, s, { vote: 1, comment: 'x'.repeat(281) })).status, 400);
  assert.equal((await send('PUT', '/api/feedback/999999', s, { vote: 1 })).status, 404);
  const ok = await send('PUT', `/api/feedback/${sigId}`, s, { vote: -1, comment: '  Te vroeg  ' });
  assert.equal(ok.status, 200);
  assert.deepEqual((await ok.json()).feedback.comment, 'Te vroeg');
  const coin = await get('/api/coins/BTC', s);
  assert.equal(coin.signal.feedback.vote, -1);
  assert.ok(coin.history.every((h) => 'id' in h && 'feedback' in h));
  assert.equal((await get('/api/learning', s)).feedback.down, 1);
  assert.equal((await send('DELETE', `/api/feedback/${sigId}`, s)).status, 200);
  assert.equal(ctx.learningRepo.feedbackFor(sigId), null);
  // Zonder CSRF-token geen wijziging.
  const noCsrf = await fetch(`${base}/api/feedback/${sigId}`, { method: 'PUT', headers: { cookie: s.cookie, 'Content-Type': 'application/json' }, body: '{"vote":1}' });
  assert.equal(noCsrf.status, 403);

  assert.equal((await send('POST', '/api/learning/versions/1/activate', s, {})).status, 400, 'bevestiging verplicht');
  const active = ctx.learningRepo.active().id;
  assert.equal((await send('POST', `/api/learning/versions/${active}/activate`, s, { confirm: true })).status, 409);
  const rb = await send('POST', '/api/learning/versions/1/activate', s, { confirm: true });
  assert.equal(rb.status, 200);
  const now = ctx.learningRepo.active();
  assert.equal(now.source, 'terugzetten');
  assert.equal(now.parentId, 1);
  assert.deepEqual(now.params.multipliers, {});
  assert.ok(now.params.dataUntil, 'na terugzetten wacht hij op nieuwe metingen');
  assert.equal(ctx.learning.activeModel().version, `v${now.id}`);
  assert.equal((await ctx.learning.run()).status, 'wachten');
  assert.equal((await send('PUT', '/api/learning/pause', s, { paused: 'ja' })).status, 400);
  const run = await send('POST', '/api/learning/run', s);
  assert.equal(run.status, 200);
});

test('configuratie: leer-horizon moet een gemeten horizon zijn', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-cfg-'));
  for (const f of ['coins.yaml', 'accounts.yaml']) fs.copyFileSync(path.join('config', f), path.join(dir, f));
  fs.writeFileSync(path.join(dir, 'scoring.yaml'), 'thresholds: { buy: 35, avoid: -25, minConfidence: 0.45 }\nlearning: { horizonHours: 48 }\n');
  assert.throws(() => loadConfigFiles(dir), /learning.horizonHours/);
  fs.rmSync(dir, { recursive: true, force: true });
});
