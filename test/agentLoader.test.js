import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadAgents } from '../src/core/agentLoader.js';
import { validateAgentDefinition } from '../src/core/agentContract.js';

test('laadt de vier persona-agents en slaat _template.js over', async () => {
  const { agents, errors } = await loadAgents();
  assert.deepEqual(errors, []);
  assert.deepEqual(agents.map((a) => a.name).sort(), ['pulse', 'radar', 'sentinel', 'trendline']);
});

test('het sjabloon zelf voldoet aan het contract', async () => {
  const mod = await import('../src/agents/_template.js');
  assert.equal(validateAgentDefinition(mod.default).ok, true);
});

test('kapotte of dubbele agent-bestanden komen in errors, de rest laadt gewoon', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-agents-'));
  const ok = "export default { name: 'goed', description: 'd', icon: 'i', run: async () => ({ coins: {} }) };";
  fs.writeFileSync(path.join(dir, 'a-goed.js'), ok);
  fs.writeFileSync(path.join(dir, 'b-dubbel.js'), ok);
  fs.writeFileSync(path.join(dir, 'c-syntax.js'), 'export default {');
  fs.writeFileSync(path.join(dir, 'd-leeg.js'), 'export const x = 1;');
  fs.writeFileSync(path.join(dir, '_genegeerd.js'), 'throw new Error("mag niet geladen worden")');

  const { agents, errors } = await loadAgents(dir);
  assert.deepEqual(agents.map((a) => a.name), ['goed']);
  assert.deepEqual(errors.map((e) => e.file), ['b-dubbel.js', 'c-syntax.js', 'd-leeg.js']);
});
