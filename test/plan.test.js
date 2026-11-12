import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planExecution } from '../src/core/plan.js';

const map = (defs) => new Map(Object.entries(defs).map(([name, dependsOn]) => [name, { name, dependsOn }]));

test('plant in niveaus volgens dependsOn', () => {
  const agents = map({ radar: [], pulse: [], trendline: ['radar'], sentinel: ['radar', 'trendline', 'pulse'] });
  const { levels, invalid } = planExecution(agents, [...agents.keys()]);
  assert.deepEqual(levels, [['pulse', 'radar'], ['trendline'], ['sentinel']]);
  assert.deepEqual(invalid, []);
});

test('voegt afhankelijkheden automatisch toe bij een gedeeltelijke ronde', () => {
  const agents = map({ radar: [], pulse: [], trendline: ['radar'] });
  const { levels } = planExecution(agents, ['trendline']);
  assert.deepEqual(levels, [['radar'], ['trendline']]);
});

test('detecteert cycli zonder de rest te blokkeren', () => {
  const agents = map({ a: ['b'], b: ['a'], c: [] });
  const { levels, invalid } = planExecution(agents, ['a', 'b', 'c']);
  assert.deepEqual(levels, [['c']]);
  assert.deepEqual(invalid.map((i) => i.name).sort(), ['a', 'b']);
});

test('markeert onbekende afhankelijkheden', () => {
  const agents = map({ a: ['bestaat-niet'], b: [] });
  const { levels, invalid } = planExecution(agents, ['a', 'b']);
  assert.deepEqual(levels, [['b']]);
  assert.equal(invalid[0].name, 'a');
  assert.match(invalid[0].reason, /bestaat-niet/);
});
