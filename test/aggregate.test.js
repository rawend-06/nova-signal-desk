import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aggregateScores } from '../src/scoring/aggregate.js';

test('gewogen gemiddelde met betrouwbaarheid', () => {
  const out = aggregateScores(
    {
      a: { coins: { BTC: { score: 60, confidence: 1 } } },
      b: { coins: { BTC: { score: -20, confidence: 0.5 } } },
    },
    { a: 1, b: 2 },
  );
  // (1*1*60 + 2*0.5*-20) / (1 + 1) = 20 ; betrouwbaarheid = 2 / 3
  assert.equal(out.BTC.score, 20);
  assert.equal(out.BTC.confidence, 0.667);
  assert.deepEqual(out.BTC.missing, []);
});

test('ontbrekende agent verlaagt de betrouwbaarheid maar niet de score', () => {
  const out = aggregateScores({ a: { coins: { ETH: { score: 40, confidence: 1 } } } }, { a: 1, kapot: 1 });
  assert.equal(out.ETH.score, 40);
  assert.equal(out.ETH.confidence, 0.5);
  assert.deepEqual(out.ETH.missing, ['kapot']);
});

test('gewicht 0 telt niet mee', () => {
  const out = aggregateScores(
    { a: { coins: { SOL: { score: 50, confidence: 1 } } }, b: { coins: { SOL: { score: -50, confidence: 1 } } } },
    { a: 1, b: 0 },
  );
  assert.equal(out.SOL.score, 50);
  assert.equal(out.SOL.confidence, 1);
});

test('geen resultaten → leeg object', () => {
  assert.deepEqual(aggregateScores({}, { a: 1 }), {});
});
