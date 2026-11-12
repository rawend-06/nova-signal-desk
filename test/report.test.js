import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allowedNumbers, unknownNumbers, checkText } from '../src/llm/validateOutput.js';
import { coinTemplate, overviewTemplate, coinInput } from '../src/llm/templates.js';
import { createReporter } from '../src/core/reporter.js';
import { createAiQueue } from '../src/core/aiQueue.js';
import { silentLogger } from '../src/core/logger.js';
import { makeContext, agent } from './helpers.js';

// ── Cijfercontrole ──

test('validate: cijfers uit de invoer mogen, in NL- en EN-notatie, ook als procent', () => {
  const allowed = allowedNumbers({ prijs: 65432.1, betr: 0.52, tekst: 'RSI 1h = 74', stop: 0.00001234 });
  assert.deepEqual(unknownNumbers('Koers 65.432,1 en 65,432.1; betrouwbaarheid 52%; RSI 74; stop 0,00001234', allowed), []);
  assert.deepEqual(unknownNumbers('doel 80.000 en 3 redenen, 1–7 dagen', allowed), ['80.000']);
  assert.deepEqual(unknownNumbers('Koers ongeveer 65.400', allowed), []); // afronding binnen 0,6 %
});

test('validate: ander advies, te kort of HTML wordt afgekeurd', () => {
  const allowed = allowedNumbers({ score: 42 });
  assert.deepEqual(checkText('BTC krijgt KOPEN OVERWEGEN met score 42 door de sterke trend.', { allowed, advice: 'KOPEN OVERWEGEN' }), []);
  assert.ok(checkText('Beter VERMIJDEN, score 42, want de trend draait.', { allowed, advice: 'KOPEN OVERWEGEN' }).some((p) => /ander advies/.test(p)));
  assert.ok(checkText('kort', { allowed }).includes('tekst te kort'));
  assert.ok(checkText('<b>vet</b> en nog wat tekst om lang genoeg te zijn', { allowed }).some((p) => /HTML/.test(p)));
});

const sig = (coin, advice, score, over = {}) => ({
  coin, advice, score, baseScore: score, confidence: 0.55, confidenceLevel: 'middel', risk: 0.2, price: 100, horizon: '1–7 dagen',
  levels: { tf: '1d', price: 100, atr: 4, entry: [96, 100], stop: 93, targets: [112, 120], rewardRisk: 2.8, invalidationBelow: 93, invalidationAbove: 112, horizon: '1–7 dagen' },
  pros: ['Trend omhoog op 1d'], cons: ['RSI 1h = 74'], warnings: [], why: [`Eindscore ${score} ≥ 35.`], contributors: [], missing: [], modelVersion: 'v1',
  ...over,
});

test('templates: bevatten advies, niveaus en enkel cijfers uit de invoer', () => {
  const s = sig('BTC', 'KOPEN OVERWEGEN', 48);
  const t = coinTemplate(s).uitleg;
  assert.match(t, /KOPEN OVERWEGEN/);
  assert.match(t, /stop-loss 93/);
  assert.match(t, /vervalt als de koers sluit onder 93/);
  assert.deepEqual(checkText(t, { allowed: allowedNumbers(coinInput(s)), advice: s.advice }), []);
  const avoid = coinTemplate(sig('DOGE', 'VERMIJDEN', -40)).uitleg;
  assert.match(avoid, /sluit boven 112/);
  const ov = overviewTemplate([s, sig('DOGE', 'VERMIJDEN', -40), sig('ETH', 'WACHTEN', 5)], { fearGreed: 61, fearGreedLabel: 'Greed', btcDominance: 57.24 });
  assert.match(ov.samenvatting, /1× KOPEN OVERWEGEN, 1× WACHTEN en 1× VERMIJDEN/);
  assert.match(ov.samenvatting, /Fear & Greed staat op 61/);
  assert.match(ov.kansen, /BTC/);
  assert.match(ov.risicos, /DOGE/);
});

// ── Reporter ──

function fakeOllama(replies, { up = true } = {}) {
  const calls = [];
  return {
    calls,
    status: async () => ({ up, model: 'test', modelInstalled: true }),
    chat: async ({ messages }) => {
      calls.push(messages);
      const user = messages[1].content;
      const next = typeof replies === 'function' ? replies(user, calls.length) : replies.shift();
      if (next instanceof Error) throw next;
      return { content: typeof next === 'string' ? next : JSON.stringify(next), durationMs: 5, model: 'test' };
    },
  };
}

function setupReporter(ollama, signals, runId = 1) {
  const ctx = makeContext();
  ctx.runsRepo; // runs-tabel niet nodig: signalen hebben geen foreign key
  ctx.signalsRepo.saveRun(runId, Date.now(), signals);
  const reporter = createReporter({
    ollama,
    aiQueue: createAiQueue({ timeoutMs: 5000 }),
    signalsRepo: ctx.signalsRepo,
    reportsRepo: ctx.reportsRepo,
    marketRepo: ctx.marketRepo,
    config: ctx.config,
    log: silentLogger,
    heartbeat: ctx.heartbeatsRepo,
  });
  return { ctx, reporter };
}

const goodOverview = { samenvatting: 'De markt is gemengd met een duidelijke kans bij BTC.', kansen: 'BTC heeft een sterke trend en goede niveaus.', risicos: 'DOGE blijft riskant door de zwakke trend.' };

test('reporter: AI-teksten worden gecontroleerd en opgeslagen; WACHTEN zonder wijziging krijgt template', async () => {
  const signals = [sig('BTC', 'KOPEN OVERWEGEN', 48), sig('DOGE', 'VERMIJDEN', -40, { levels: null, horizon: null }), sig('ETH', 'WACHTEN', 5)];
  const ollama = fakeOllama((user) => (user.includes('marktrapport') ? goodOverview : { uitleg: user.includes('"munt":"BTC"') ? 'BTC krijgt KOPEN OVERWEGEN met score 48: de trend op 1d is sterk, stop-loss 93.' : 'DOGE krijgt VERMIJDEN met score -40 door de zwakke trend.' }));
  const { ctx, reporter } = setupReporter(ollama, signals);
  const res = await reporter.generate(1);
  assert.equal(res.ai, 3); // overzicht + BTC + DOGE
  assert.equal(res.template, 1); // ETH
  const reports = ctx.reportsRepo.forRun(1);
  assert.equal(reports.find((r) => r.coin === null).source, 'ai');
  assert.equal(reports.find((r) => r.coin === 'ETH').source, 'template');
  assert.match(reports.find((r) => r.coin === 'BTC').text.uitleg, /stop-loss 93/);
});

test('reporter: verzonnen cijfers → één keer opnieuw, daarna template', async () => {
  const signals = [sig('BTC', 'KOPEN OVERWEGEN', 48)];
  const ollama = fakeOllama((user) => {
    if (user.includes('marktrapport')) return goodOverview;
    return { uitleg: 'BTC krijgt KOPEN OVERWEGEN en gaat zeker naar 150.000 dollar binnenkort.' };
  });
  const { ctx, reporter } = setupReporter(ollama, signals);
  const res = await reporter.generate(1);
  assert.equal(ollama.calls.length, 3); // overzicht + 2 pogingen voor BTC
  assert.match(ollama.calls[2].at(-1).content, /verzonnen cijfers/);
  assert.equal(res.rejected, 1);
  const btc = ctx.reportsRepo.forRun(1).find((r) => r.coin === 'BTC');
  assert.equal(btc.source, 'template');
  assert.match(btc.note, /afgekeurd/);
});

test('reporter: Ollama niet bereikbaar → alles template, met reden', async () => {
  const ollama = fakeOllama([], { up: false });
  const { ctx, reporter } = setupReporter(ollama, [sig('BTC', 'KOPEN OVERWEGEN', 48)]);
  const res = await reporter.generate(1);
  assert.equal(res.ai, 0);
  assert.equal(ollama.calls.length, 0);
  assert.ok(ctx.reportsRepo.forRun(1).every((r) => r.source === 'template' && /niet bereikbaar/.test(r.note)));
});

test('reporter: twee technische fouten na elkaar → rest van de ronde zonder AI', async () => {
  const signals = ['BTC', 'ETH', 'SOL', 'XRP'].map((c) => sig(c, 'KOPEN OVERWEGEN', 50));
  const ollama = fakeOllama(() => new Error('time-out'));
  const { reporter } = setupReporter(ollama, signals);
  const res = await reporter.generate(1);
  assert.equal(ollama.calls.length, 2);
  assert.match(res.aiNote, /tijdelijk uitgeschakeld/);
});

test('reporter: cache — zelfde advies en score bijna gelijk → vorige AI-uitleg hergebruikt', async () => {
  const text = { uitleg: 'BTC krijgt KOPEN OVERWEGEN met score 48: de trend op 1d is sterk.' };
  const ollama = fakeOllama((user) => (user.includes('marktrapport') ? goodOverview : text));
  const { ctx, reporter } = setupReporter(ollama, [sig('BTC', 'KOPEN OVERWEGEN', 48)], 1);
  await reporter.generate(1);
  ctx.signalsRepo.saveRun(2, Date.now(), [sig('BTC', 'KOPEN OVERWEGEN', 50)]);
  const before = ollama.calls.length;
  const res = await reporter.generate(2);
  assert.equal(res.cache, 1);
  assert.equal(ollama.calls.length - before, 1, 'alleen het overzicht opnieuw');
  // Grote verandering → geen cache.
  ctx.signalsRepo.saveRun(3, Date.now(), [sig('BTC', 'KOPEN OVERWEGEN', 70)]);
  assert.equal((await reporter.generate(3)).cache, 0);
  // Andere niveaus (stop-loss) → oude tekst klopt niet meer → geen cache, ook al is de score gelijk.
  const t2 = { uitleg: 'BTC krijgt KOPEN OVERWEGEN met score 70, stop-loss 93.' };
  ctx.reportsRepo.save({ runId: 4, coin: 'BTC', ts: Date.now(), advice: 'KOPEN OVERWEGEN', score: 70, source: 'ai', text: t2 });
  const moved = sig('BTC', 'KOPEN OVERWEGEN', 70);
  moved.levels = { ...moved.levels, stop: 88, invalidationBelow: 88 };
  ctx.signalsRepo.saveRun(5, Date.now(), [moved]);
  assert.equal((await reporter.generate(5)).cache, 0);
});

test('reporter.schedule: nieuwe aanvraag tijdens het schrijven → alleen de nieuwste volgt', async () => {
  let release;
  const gate = new Promise((r) => (release = r));
  const ollama = { status: async () => ({ up: true, modelInstalled: true }), chat: async () => (await gate, { content: JSON.stringify(goodOverview), durationMs: 1, model: 't' }) };
  const { ctx, reporter } = setupReporter(ollama, [sig('ETH', 'WACHTEN', 5)], 1);
  for (const id of [2, 3]) ctx.signalsRepo.saveRun(id, Date.now(), [sig('ETH', 'WACHTEN', 5)]);
  reporter.schedule(1);
  reporter.schedule(2);
  reporter.schedule(3);
  assert.equal(reporter.status().queued, 3);
  release();
  await reporter.idle();
  assert.equal(ctx.reportsRepo.forRun(2).length, 0, 'ronde 2 overgeslagen');
  assert.ok(ctx.reportsRepo.forRun(3).length > 0);
});

// ── Volledige ronde ──

test('Nova: volledige ronde maakt signalen en start het rapport; deelronde niet', async () => {
  const tl = agent('trendline', {
    run: async () => ({
      coins: { BTC: { score: 70, confidence: 0.8, pros: ['Trend omhoog'], cons: [] } },
      meta: { levels: { BTC: { tf: '1d', price: 100, atr: 4, support: [97], resistance: [115, 125] } } },
    }),
  });
  const ctx = makeContext({ agents: [tl] });
  const r = await ctx.nova.runRound({ trigger: 'test' });
  assert.equal(r.summary.coins.BTC.advice, 'KOPEN OVERWEGEN');
  assert.equal(ctx.signalsRepo.forRun(r.runId).length, 1);
  await ctx.reporter.idle();
  assert.equal(ctx.reporter.status().last.runId, r.runId);
  assert.equal(ctx.reportsRepo.forRun(r.runId).length, 2); // overzicht + BTC (template: test-Ollama is down)

  const partial = await ctx.nova.runRound({ trigger: 'test', only: ['trendline'] });
  assert.equal(ctx.signalsRepo.forRun(partial.runId).length, 0);
  assert.equal(partial.summary.coins.BTC.advice, undefined);
});
