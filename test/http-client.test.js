import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHttpClient, HttpError } from '../src/sources/http.js';
import { createHeartbeatsRepo } from '../src/db/repos/heartbeats.js';
import { makeContext } from './helpers.js';

/** Nep-fetch met een script van antwoorden; klok en slaap zijn gesimuleerd. */
function setup(responses, { heartbeats } = {}) {
  let t = 1_000_000;
  const sleeps = [];
  const calls = [];
  const queue = [...responses];
  const fetchImpl = async (url) => {
    calls.push({ url, at: t });
    const r = queue.length > 1 ? queue.shift() : queue[0];
    if (r instanceof Error) throw r;
    return {
      status: r.status ?? 200,
      ok: (r.status ?? 200) < 400,
      headers: { get: (k) => r.headers?.[k.toLowerCase()] ?? null },
      text: async () => (typeof r.body === 'string' ? r.body : JSON.stringify(r.body ?? {})),
    };
  };
  const client = createHttpClient({
    fetchImpl,
    heartbeats,
    now: () => t,
    sleep: async (ms) => {
      sleeps.push(ms);
      t += ms;
    },
    random: () => 0.5,
  });
  return { client, calls, sleeps, advance: (ms) => (t += ms), now: () => t };
}

test('geeft JSON terug en cachet binnen de ttl', async () => {
  const { client, calls, advance } = setup([{ body: { a: 1 } }]);
  const r1 = await client.getJson('https://x/y', { source: 's', ttlMs: 1000 });
  assert.deepEqual(r1.data, { a: 1 });
  assert.equal(r1.fromCache, false);
  const r2 = await client.getJson('https://x/y', { source: 's', ttlMs: 1000 });
  assert.equal(r2.fromCache, true);
  assert.equal(calls.length, 1);
  advance(1500);
  await client.getJson('https://x/y', { source: 's', ttlMs: 1000 });
  assert.equal(calls.length, 2);
});

test('gelijktijdige identieke verzoeken delen één call', async () => {
  const { client, calls } = setup([{ body: { a: 1 } }]);
  await Promise.all([1, 2, 3].map(() => client.getJson('https://x/y', { source: 's' })));
  assert.equal(calls.length, 1);
});

test('rate limit: verzoeken aan dezelfde bron krijgen minimaal de interval ertussen', async () => {
  const { client, calls, sleeps } = setup([{ body: {} }]);
  await Promise.all(['a', 'b', 'c'].map((p) => client.getJson(`https://x/${p}`, { source: 's', minIntervalMs: 500 })));
  assert.equal(calls.length, 3);
  // Drie gelijktijdige verzoeken krijgen opeenvolgende tijdsloten (0, 500, 1000 ms vanaf nu).
  // De nep-klok loopt door tijdens de eerste wacht, dus de tweede wacht is nog 500 ms.
  assert.deepEqual(sleeps, [500, 500]);
});

test('429: wacht de Retry-After af en probeert opnieuw', async () => {
  const { client, calls, sleeps } = setup([{ status: 429, headers: { 'retry-after': '7' } }, { body: { ok: true } }]);
  const r = await client.getJson('https://x/y', { source: 's', minIntervalMs: 0 });
  assert.deepEqual(r.data, { ok: true });
  assert.equal(calls.length, 2);
  assert.ok(sleeps.includes(7000));
});

test('5xx en netwerkfouten: exponentiële backoff, daarna een duidelijke fout', async () => {
  const { client, calls, sleeps } = setup([{ status: 503 }]);
  await assert.rejects(client.getJson('https://x/y', { source: 'bron', minIntervalMs: 0, retries: 2 }), (e) => e instanceof HttpError && e.status === 503);
  assert.equal(calls.length, 3);
  assert.deepEqual(sleeps, [500, 1000]); // random() = 0.5 → factor 1
  const net = setup([new Error('ECONNRESET')]);
  await assert.rejects(net.client.getJson('https://x/z', { source: 'bron', minIntervalMs: 0, retries: 1 }), /ECONNRESET/);
});

test('4xx (behalve 429) wordt niet herhaald', async () => {
  const { client, calls } = setup([{ status: 400, body: 'Invalid symbol' }]);
  await assert.rejects(client.getJson('https://x/y', { source: 's', minIntervalMs: 0 }), (e) => e.status === 400 && /Invalid symbol/.test(e.message));
  assert.equal(calls.length, 1);
});

test('ongeldige JSON wordt als fout gemeld', async () => {
  const { client } = setup([{ body: '<html>' }]);
  await assert.rejects(client.getJson('https://x/y', { source: 's', minIntervalMs: 0, retries: 0 }), /geen geldige JSON/);
});

test('stale-on-error: oud antwoord als de bron faalt, gemarkeerd als stale', async () => {
  const { client, advance } = setup([{ body: { v: 1 } }, { status: 500 }]);
  await client.getJson('https://x/y', { source: 's', ttlMs: 100, staleOnErrorMs: 10_000, minIntervalMs: 0, retries: 0 });
  advance(500);
  const r = await client.getJson('https://x/y', { source: 's', ttlMs: 100, staleOnErrorMs: 10_000, minIntervalMs: 0, retries: 0 });
  assert.equal(r.stale, true);
  assert.deepEqual(r.data, { v: 1 });
  advance(60_000); // te oud → toch een fout
  await assert.rejects(client.getJson('https://x/y', { source: 's', ttlMs: 100, staleOnErrorMs: 10_000, minIntervalMs: 0, retries: 0 }));
});

test('hartslag per bron: ok en fout worden vastgelegd', async () => {
  const ctx = makeContext();
  const hb = createHeartbeatsRepo(ctx.db);
  const good = setup([{ body: {} }], { heartbeats: hb });
  await good.client.getJson('https://x/y', { source: 'demo', minIntervalMs: 0 });
  const bad = setup([{ status: 400 }], { heartbeats: hb });
  await assert.rejects(bad.client.getJson('https://x/z', { source: 'demo', minIntervalMs: 0 }));
  const row = hb.all().find((h) => h.task === 'source.demo');
  assert.ok(row.lastOkAt);
  assert.equal(row.failCount, 1);
  assert.match(row.lastError, /HTTP 400/);
});

test('afbreken via AbortSignal stopt direct en telt niet als bronfout', async () => {
  const ctx = makeContext();
  const hb = createHeartbeatsRepo(ctx.db);
  const { client } = setup([{ status: 503 }], { heartbeats: hb });
  const ctrl = new AbortController();
  ctrl.abort(new Error('time-out van de agent'));
  await assert.rejects(client.getJson('https://x/y', { source: 'demo', signal: ctrl.signal }), /time-out van de agent/);
  assert.equal(hb.all().length, 0);
});
