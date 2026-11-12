import os from 'node:os';
import { Router } from 'express';
import { diskInfo } from '../core/disk.js';

/** Publieke /health: minimaal, geen gevoelige info. */
export function createHealthHandler({ db, ollama, startedAt, monitor }) {
  return async (req, res) => {
    let dbOk = false;
    try {
      dbOk = db.prepare('SELECT 1').pluck().get() === 1;
    } catch {
      dbOk = false;
    }
    const o = await ollama.status();
    // Aantal problemen uit de bewaking (alleen het aantal: dit endpoint is publiek).
    const problems = monitor?.last()?.filter((c) => c.level === 'bad').length ?? 0;
    const body = {
      status: dbOk ? (o.up && problems === 0 ? 'ok' : 'degraded') : 'down',
      problems,
      db: dbOk ? 'ok' : 'down',
      ollama: o.up ? 'ok' : 'down',
      uptimeSec: Math.round((Date.now() - startedAt) / 1000),
      time: new Date().toISOString(),
    };
    res.set('Cache-Control', 'no-store').status(dbOk ? 200 : 503).json(body);
  };
}

/** Uitgebreide systeeminformatie, enkel na login. */
export function createSystemRouter({ env, ollama, aiQueue, scheduler, heartbeatsRepo, startedAt, monitor }) {
  const router = Router();
  router.get('/', async (req, res) => {
    const mem = process.memoryUsage();
    res.json({
      app: {
        version: process.env.npm_package_version ?? '0.1.0',
        node: process.version,
        uptimeSec: Math.round((Date.now() - startedAt) / 1000),
        rssBytes: mem.rss,
        heapUsedBytes: mem.heapUsed,
      },
      // In een container toont os.totalmem() het geheugen van de host.
      host: { totalMemBytes: os.totalmem(), freeMemBytes: os.freemem(), loadAvg: os.loadavg(), cpus: os.cpus().length },
      disk: await diskInfo(env.DATA_DIR),
      ollama: await ollama.status({ maxAgeMs: 5000 }),
      aiQueue: aiQueue.status(),
      jobs: scheduler.list(),
      scheduleErrors: scheduler.errors(),
      heartbeats: heartbeatsRepo.all(),
      monitor: await monitor.snapshot().then((checks) => ({ checkedAt: monitor.lastAt(), checks })),
    });
  });
  return router;
}
