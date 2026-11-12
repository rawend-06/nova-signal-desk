import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAiQueue } from '../src/core/aiQueue.js';
import { TimeoutError } from '../src/core/timeout.js';
import { sleep } from './helpers.js';

test('voert nooit twee AI-taken tegelijk uit', async () => {
  const q = createAiQueue();
  let active = 0;
  let maxActive = 0;
  const task = async () => {
    active++;
    maxActive = Math.max(maxActive, active);
    await sleep(10);
    active--;
  };
  await Promise.all([q.enqueue(task), q.enqueue(task), q.enqueue(task)]);
  assert.equal(maxActive, 1);
  assert.equal(q.status().completed, 3);
});

test('hogere prioriteit (lager getal) gaat voor', async () => {
  const q = createAiQueue();
  const order = [];
  const t = (name) => async () => {
    order.push(name);
    await sleep(5);
  };
  const first = q.enqueue(t('eerste'), { priority: 5 }); // start meteen
  const report = q.enqueue(t('rapport'), { priority: 5 });
  const chat = q.enqueue(t('chat'), { priority: 1 });
  await Promise.all([first, report, chat]);
  assert.deepEqual(order, ['eerste', 'chat', 'rapport']);
});

test('time-out breekt de taak af en de wachtrij gaat verder', async () => {
  const q = createAiQueue({ timeoutMs: 20 });
  const slow = q.enqueue(() => sleep(200));
  const next = q.enqueue(async () => 'ok');
  await assert.rejects(slow, TimeoutError);
  assert.equal(await next, 'ok');
});
