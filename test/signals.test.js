import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sentinel, { assessCoin, combineRisk } from '../src/agents/sentinel.js';
import { tradeLevels } from '../src/scoring/tradeLevels.js';
import { buildSignals, ADVICE } from '../src/scoring/engine.js';
import { loadConfigFiles, CONFIG_DIR } from '../src/config/files.js';
import { planExecution } from '../src/core/plan.js';
import { validateAgentDefinition, normalizeResult } from '../src/core/agentContract.js';
import { makeContext, agent } from './helpers.js';

const config = loadConfigFiles();
const S = config.scoring;
const now = Date.UTC(2026, 10, 12, 12);
const DAY = 864e5;

// ── Configuratie ──

test('scoring.yaml: ontbrekende secties krijgen standaardwaarden; foute drempels worden geweigerd', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-cfg-'));
  for (const f of ['coins.yaml', 'accounts.yaml']) fs.copyFileSync(path.join(CONFIG_DIR, f), path.join(dir, f));
  fs.writeFileSync(path.join(dir, 'scoring.yaml'), 'thresholds: { buy: 40, avoid: -30, minConfidence: 0.5 }\n');
  const c = loadConfigFiles(dir).scoring;
  assert.equal(c.thresholds.buy, 40);
  assert.equal(c.risk.penalty, 30);
  assert.equal(c.risk.factors.meme, 0.45);
  assert.deepEqual(c.levels.targetAtr, [2, 3.5]);
  fs.writeFileSync(path.join(dir, 'scoring.yaml'), 'thresholds: { buy: 10, avoid: 20, minConfidence: 0.5 }\n');
  assert.throws(() => loadConfigFiles(dir), /avoid moet lager/);
  fs.rmSync(dir, { recursive: true, force: true });
});

// ── Sentinel ──

test('combineRisk: één groot risico weegt zwaar, meerdere kleine tellen op, nooit boven 1', () => {
  assert.equal(combineRisk({}), 0);
  assert.equal(combineRisk({ a: { value: 1, weight: 0.9 } }), 0.9);
  const many = combineRisk({ a: { value: 0.5, weight: 0.5 }, b: { value: 0.5, weight: 0.5 }, c: { value: 0.5, weight: 0.5 } });
  assert.ok(many > 0.25 && many < 0.6);
  assert.ok(combineRisk({ a: { value: 1, weight: 1 }, b: { value: 1, weight: 1 } }) <= 1);
});

const base = {
  symbol: 'ETH', meme: false,
  market: { price: 3000, cap: 4e11, vol: 2e10, ch24: 1.2 },
  level: { tf: '1d', price: 3000, atr: 60 }, // 2 % per dag
  btcTrend: 0.5, fearGreed: 50, events: [], pumpDump: false, now, cfg: S.risk,
};

test('Sentinel: grote, rustige munt in gezonde markt = laag risico', () => {
  const a = assessCoin(base);
  assert.ok(a.risk < 0.15, `risico ${a.risk}`);
  assert.equal(a.unknown.length, 0);
  assert.ok(a.pros.length > 0);
});

test('Sentinel: meme + klein + volatiel + dalende BTC = hoog risico, met redenen', () => {
  const a = assessCoin({
    ...base, symbol: 'PEPE', meme: true,
    market: { price: 0.00001, cap: 1e8, vol: 1e6, ch24: 22 },
    level: { tf: '1d', price: 0.00001, atr: 0.0000012 }, // 12 %
    btcTrend: -0.8, fearGreed: 88,
  });
  assert.ok(a.risk >= 0.9, `risico ${a.risk}`);
  for (const re of [/Meme/, /Kleine marktkapitalisatie/, /volatiliteit/, /Bitcoin zit in een dalende trend/, /Extreme hebzucht/, /Extreme beweging/])
    assert.ok(a.cons.some((c) => re.test(c)), `reden ${re}`);
});

test('Sentinel: unlock binnenkort en macro-event tellen; oude/verre events niet', () => {
  const events = [
    { kind: 'unlock', coin: 'ETH', eventAt: now + 3 * DAY, title: 'ETH unlock' },
    { kind: 'macro', coin: null, eventAt: now + DAY, title: 'US CPI data' },
    { kind: 'unlock', coin: 'SOL', eventAt: now + 2 * DAY, title: 'andere munt' },
  ];
  const a = assessCoin({ ...base, events });
  assert.ok(a.factors.unlock.value > 0.8);
  assert.equal(a.factors.macro.value, 1);
  assert.ok(a.cons.some((c) => /Token-unlock/.test(c)));
  const far = assessCoin({ ...base, events: [{ kind: 'unlock', coin: 'ETH', eventAt: now + 40 * DAY, title: 'x' }] });
  assert.equal(far.factors.unlock.value, 0);
});

test('Sentinel: ontbrekende data telt niet mee maar wordt gemeld', () => {
  const a = assessCoin({ ...base, market: undefined, level: undefined, btcTrend: null, fearGreed: null, events: null, pumpDump: null });
  assert.deepEqual(a.known, ['meme']);
  assert.ok(a.warnings.some((w) => /zonder data/.test(w)));
});

test('Sentinel.run: werkt zonder Pulse-resultaat en voldoet aan het contract', async () => {
  const ctx = makeContext();
  const res = normalizeResult(
    await sentinel.run({
      coins: ['BTC', 'ETH', 'DOGE'],
      config,
      now,
      pulse: ctx.pulseRepo,
      results: {
        radar: { meta: { market: { BTC: { price: 100000, cap: 2e12, vol: 4e10, ch24: 1 }, DOGE: { price: 0.2, cap: 3e10, vol: 1e9, ch24: -3 } }, global: { fearGreed: 55 } } },
        trendline: { coins: { BTC: { factors: { trend_1d: 0.6 } } }, meta: { levels: { BTC: { tf: '1d', price: 100000, atr: 2500 } } } },
        pulse: null,
      },
    }),
  );
  assert.ok(res.coins.BTC.score <= 0 && res.coins.BTC.score > -30);
  assert.ok(res.coins.DOGE.score < res.coins.BTC.score, 'meme = meer risico');
  assert.equal(res.coins.ETH, undefined, 'zonder enige data geen oordeel');
  assert.equal(res.meta.pulseAvailable, false);
  assert.ok(res.coins.BTC.warnings.some((w) => /Pulse/.test(w)));
});

// ── Optionele afhankelijkheden ──

test('optionalDeps: bepaalt de volgorde, maar trekt de agent niet mee in de ronde', () => {
  const def = (name, over) => validateAgentDefinition(agent(name, over)).agent;
  const map = new Map([['aa', def('aa')], ['bb', def('bb', { optionalDeps: ['aa'] })], ['cc', def('cc')]]);
  assert.deepEqual(planExecution(map, ['aa', 'bb', 'cc']).levels, [['aa', 'cc'], ['bb']]);
  assert.deepEqual(planExecution(map, ['bb']).levels, [['bb']]);
});

test('Nova: falende optionele afhankelijkheid → agent draait toch met results.x = null', async () => {
  let seen;
  const ctx = makeContext({
    agents: [
      agent('aa', { run: async () => { throw new Error('kapot'); } }),
      agent('bb', { optionalDeps: ['aa'], run: async (c) => ((seen = c.results), { coins: {} }) }),
    ],
  });
  const r = await ctx.nova.runRound({ trigger: 'test' });
  assert.equal(r.summary.agents.bb, 'ok');
  assert.deepEqual(seen, { aa: null });
});

// ── Niveaus ──

const L = S.levels;

test('tradeLevels: met steun en weerstand', () => {
  const t = tradeLevels({ tf: '1d', price: 100, atr: 4, support: [95, 80], resistance: [112, 120] }, L);
  assert.deepEqual(t.entry, [96, 100]); // max(steun 95, 100 − 1 ATR)
  assert.equal(t.stop, 93); // steun 95 − 0,5 ATR
  assert.deepEqual(t.targets, [112, 120]);
  assert.equal(t.invalidationBelow, 93);
  assert.equal(t.invalidationAbove, 112);
  assert.equal(t.horizon, '1–7 dagen');
  assert.equal(t.rewardRisk, Math.round(((112 - 98) / (98 - 93)) * 100) / 100);
});

test('tradeLevels: zonder steun/weerstand op ATR; zonder ATR geen niveaus', () => {
  const t = tradeLevels({ tf: '4h', price: 100, atr: 5, support: [], resistance: [] }, L);
  assert.deepEqual(t.entry, [95, 100]);
  assert.equal(t.stop, 90);
  assert.deepEqual(t.targets, [110, 117.5]);
  assert.equal(t.horizon, '1–3 dagen');
  assert.equal(tradeLevels({ price: 100, atr: 0 }, L), null);
  assert.equal(tradeLevels(undefined, L), null);
  // Steun ver onder de koers (> 3 ATR) telt niet.
  assert.equal(tradeLevels({ price: 100, atr: 2, support: [50] }, L).stop, 96);
});

test('tradeLevels: kleine prijzen blijven leesbaar en de stop nooit negatief', () => {
  const t = tradeLevels({ price: 0.00001234, atr: 0.000009 }, L);
  assert.ok(t.stop > 0);
  assert.equal(t.price, 0.00001234);
});

// ── Signaal-engine ──

const coinsConfig = [{ symbol: 'BTC' }, { symbol: 'ETH' }, { symbol: 'DOGE', meme: true }];
const coinRes = (score, confidence, extra = {}) => ({ score, confidence, pros: [`pro ${score}`], cons: [`con ${score}`], warnings: [], factors: {}, ...extra });
const lvl = { tf: '1d', price: 100, atr: 4, support: [97], resistance: [115, 125] };

function scenario({ trend, pulse, risk, levels = lvl, weights = { trendline: 1, pulse: 1, radar: 1, sentinel: 1 } }) {
  return buildSignals({
    results: {
      trendline: { coins: trend == null ? {} : { BTC: coinRes(trend, 0.8) }, meta: { levels: levels ? { BTC: levels } : {} } },
      pulse: { coins: pulse == null ? {} : { BTC: coinRes(pulse, 0.6) } },
      radar: { coins: { BTC: coinRes(trend ?? 0, 0.3) }, meta: { market: { BTC: { price: 100 } } } },
      ...(risk === undefined ? {} : { sentinel: { coins: risk == null ? {} : { BTC: coinRes(-risk * 100, 0.9, { factors: { risk }, cons: ['Hoog risico X'] }) } } }),
    },
    weights,
    coinsConfig,
    scoring: S,
  });
}

test('engine: sterke score + laag risico + goede niveaus = KOPEN OVERWEGEN', () => {
  const [s] = scenario({ trend: 70, pulse: 60, risk: 0.1 });
  assert.equal(s.advice, ADVICE.BUY);
  assert.ok(s.score < s.baseScore, 'risico trekt iets af');
  assert.ok(s.levels && s.levels.rewardRisk >= 1.5);
  assert.ok(s.pros.length <= 3 && s.cons.length <= 3);
  assert.match(s.why[s.why.length - 1], /≥ 35/);
  assert.equal(s.modelVersion, 'v1');
});

test('engine: hoog risico blokkeert KOPEN; zeer hoog risico = VERMIJDEN', () => {
  const [blocked] = scenario({ trend: 90, pulse: 90, risk: 0.75 });
  assert.equal(blocked.advice, ADVICE.WAIT);
  assert.ok(blocked.why.some((w) => /risico 75% ≥ 70%/.test(w)));
  assert.equal(blocked.cons[0], 'Hoog risico X', 'risico-redenen eerst bij hoog risico');
  const [forced] = scenario({ trend: 90, pulse: 90, risk: 0.95 });
  assert.equal(forced.advice, ADVICE.AVOID);
});

test('engine: negatieve score = VERMIJDEN, tussenin = WACHTEN', () => {
  assert.equal(scenario({ trend: -60, pulse: -40, risk: 0.2 })[0].advice, ADVICE.AVOID);
  assert.equal(scenario({ trend: 10, pulse: 5, risk: 0.2 })[0].advice, ADVICE.WAIT);
});

test('engine: zonder technische niveaus of met slecht risico/rendement geen KOPEN', () => {
  const [noLv] = scenario({ trend: 80, pulse: 80, risk: 0.1, levels: null });
  assert.equal(noLv.advice, ADVICE.WAIT);
  assert.ok(noLv.why.some((w) => /geen technische analyse/.test(w)));
  const [badRr] = scenario({ trend: 80, pulse: 80, risk: 0.1, levels: { tf: '1d', price: 100, atr: 4, support: [97], resistance: [101] } });
  assert.equal(badRr.advice, ADVICE.WAIT);
  assert.ok(badRr.why.some((w) => /risico\/rendement/.test(w)));
});

test('engine: ontbrekende Sentinel verlaagt betrouwbaarheid en meldt dat; Sentinel uit = geen aftrek', () => {
  const [withRisk] = scenario({ trend: 50, pulse: 50, risk: 0 });
  const [missing] = scenario({ trend: 50, pulse: 50, risk: null });
  assert.ok(missing.confidence < withRisk.confidence);
  assert.ok(missing.warnings.some((w) => /Sentinel/.test(w)));
  const [off] = scenario({ trend: 50, pulse: 50, weights: { trendline: 1, pulse: 1, radar: 1 } });
  assert.equal(off.score, off.baseScore);
});

test('engine: gewicht van Sentinel schaalt de risico-aftrek', () => {
  const [w1] = scenario({ trend: 50, pulse: 50, risk: 0.5 });
  const [w2] = scenario({ trend: 50, pulse: 50, risk: 0.5, weights: { trendline: 1, pulse: 1, radar: 1, sentinel: 2 } });
  assert.ok(Math.abs(w1.baseScore - w1.score - 15) < 0.2);
  assert.ok(Math.abs(w2.baseScore - w2.score - 30) < 0.2);
});
