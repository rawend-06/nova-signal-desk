import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, makeContext, sleep } from './helpers.js';

const coinResult = (score) => ({ coins: { BTC: { score, confidence: 1, pros: ['p'], cons: [], warnings: [] } } });

test('volledige ronde: volgorde, resultaten doorgeven en opslaan', async () => {
  const seen = {};
  const ctx = makeContext({
    agents: [
      agent('radar', { run: async () => coinResult(40) }),
      agent('trendline', {
        dependsOn: ['radar'],
        run: async (c) => {
          seen.trendline = c.results;
          return coinResult(20);
        },
      }),
    ],
  });
  const res = await ctx.nova.runRound();
  assert.equal(res.status, 'ok');
  assert.equal(seen.trendline.radar.coins.BTC.score, 40, 'Trendline krijgt de data van Radar');
  assert.equal(res.summary.coins.BTC.score, 30);
  assert.equal(ctx.runsRepo.resultsFor(res.runId).length, 2);
  assert.equal(ctx.runsRepo.getRun(res.runId).status, 'ok');
});

test('één kapotte agent blokkeert de rest niet', async () => {
  const ctx = makeContext({
    agents: [
      agent('radar', { run: async () => coinResult(50) }),
      agent('pulse', {
        run: async () => {
          throw new Error('bron onbereikbaar');
        },
      }),
      agent('afhankelijk', { dependsOn: ['pulse'], run: async () => coinResult(10) }),
    ],
  });
  const res = await ctx.nova.runRound();
  assert.equal(res.status, 'partial');
  assert.deepEqual(
    res.missing.map((m) => `${m.agent}:${m.status}`).sort(),
    ['afhankelijk:skipped', 'pulse:error'],
  );
  assert.equal(res.summary.coins.BTC.score, 50);
  assert.ok(res.summary.coins.BTC.confidence < 1, 'ontbrekende agents verlagen de betrouwbaarheid');
  const runs = ctx.runsRepo.agentRunsFor(res.runId);
  assert.match(runs.find((r) => r.agent === 'pulse').error, /bron onbereikbaar/);
  assert.match(runs.find((r) => r.agent === 'afhankelijk').error, /pulse/);
});

test('time-out van een agent wordt gemeld', async () => {
  const ctx = makeContext({
    agents: [agent('traag', { timeoutMs: 20, run: () => sleep(500) }), agent('snel', { run: async () => coinResult(5) })],
  });
  const res = await ctx.nova.runRound();
  assert.equal(res.status, 'partial');
  assert.deepEqual(res.missing, [{ agent: 'traag', status: 'timeout' }]);
});

test('uitgeschakelde agent draait niet en afhankelijke agent wordt overgeslagen', async () => {
  let ran = false;
  const ctx = makeContext({
    agents: [
      agent('radar', {
        run: async () => {
          ran = true;
          return coinResult(1);
        },
      }),
      agent('trendline', { dependsOn: ['radar'], run: async () => coinResult(2) }),
    ],
  });
  ctx.nova.updateAgent('radar', { enabled: false });
  const res = await ctx.nova.runRound();
  assert.equal(ran, false);
  assert.equal(res.summary.agents.radar, 'disabled');
  assert.equal(res.summary.agents.trendline, 'skipped');
});

test('gewicht aanpassen beïnvloedt de gecombineerde score', async () => {
  const ctx = makeContext({
    agents: [agent('aa', { run: async () => coinResult(100) }), agent('bb', { run: async () => coinResult(0) })],
  });
  ctx.nova.updateAgent('bb', { weight: 3 });
  const res = await ctx.nova.runRound();
  assert.equal(res.summary.coins.BTC.score, 25); // (1*100 + 3*0) / 4
});

test('agents met usesAI lopen via de AI-wachtrij', async () => {
  const ctx = makeContext({ agents: [agent('ai-agent', { usesAI: true, run: async () => coinResult(1) })] });
  await ctx.nova.runRound();
  assert.equal(ctx.aiQueue.status().completed, 1);
});

test('geen twee rondes tegelijk', async () => {
  const ctx = makeContext({ agents: [agent('traag', { run: () => sleep(30).then(() => coinResult(1)) })] });
  const first = ctx.nova.startRound();
  const second = ctx.nova.startRound();
  assert.equal(second.busy, true);
  await first.done;
});

test('ongeldig resultaat van een agent geeft een fout, geen crash', async () => {
  const ctx = makeContext({ agents: [agent('raar', { run: async () => 'geen object' })] });
  const res = await ctx.nova.runRound();
  assert.equal(res.status, 'failed');
  assert.equal(res.missing[0].status, 'error');
});
