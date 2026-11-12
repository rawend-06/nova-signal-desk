import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateAgentDefinition, normalizeResult, AgentResultError } from '../src/core/agentContract.js';
import { agent } from './helpers.js';

test('geldige agent krijgt standaardwaarden', () => {
  const r = validateAgentDefinition({ name: 'x-agent', description: 'd', icon: 'i', run: async () => ({}) });
  assert.equal(r.ok, true);
  assert.deepEqual(r.agent.dependsOn, []);
  assert.equal(r.agent.usesAI, false);
  assert.equal(r.agent.schedule, null);
  assert.equal(r.agent.defaultWeight, 0.2, 'nieuwe agent start met laag gewicht');
});

test('ongeldige agent geeft duidelijke fouten', () => {
  const r = validateAgentDefinition({ name: 'Foute Naam', run: 'geen functie', dependsOn: 'radar' });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.startsWith('name')));
  assert.ok(r.errors.some((e) => e.startsWith('description')));
  assert.ok(r.errors.some((e) => e.startsWith('run')));
  assert.ok(r.errors.some((e) => e.startsWith('dependsOn')));
});

test('ongeldige cron-planning wordt geweigerd', () => {
  const r = validateAgentDefinition(agent('planner', { schedule: 'elke dag' }));
  assert.equal(r.ok, false);
  assert.match(r.errors[0], /schedule/);
});

test('agent mag niet van zichzelf afhangen', () => {
  const r = validateAgentDefinition(agent('zelf', { dependsOn: ['zelf'] }));
  assert.equal(r.ok, false);
});

test('normalizeResult klemt scores en filtert ongeldige munten', () => {
  const { coins, meta } = normalizeResult({
    coins: {
      btc: { score: 250, confidence: 1.7, pros: ['a', 42, ''], factors: { rsi: 0.3, bad: 'x', inf: Infinity } },
      ETH: { score: -500, confidence: -1 },
      'NIET GELDIG': { score: 1, confidence: 1 },
      SOL: { score: 'abc', confidence: 0.5 },
    },
    meta: { note: 'hallo' },
  });
  assert.deepEqual(Object.keys(coins).sort(), ['BTC', 'ETH']);
  assert.equal(coins.BTC.score, 100);
  assert.equal(coins.BTC.confidence, 1);
  assert.deepEqual(coins.BTC.pros, ['a']);
  assert.deepEqual(coins.BTC.factors, { rsi: 0.3 });
  assert.equal(coins.ETH.score, -100);
  assert.equal(coins.ETH.confidence, 0);
  assert.deepEqual(meta.invalidCoins.sort(), ['NIET GELDIG', 'SOL']);
  assert.equal(meta.note, 'hallo');
});

test('normalizeResult weigert een onbruikbare vorm', () => {
  assert.throws(() => normalizeResult(null), AgentResultError);
  assert.throws(() => normalizeResult({ coins: [] }), AgentResultError);
});
