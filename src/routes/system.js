import fs from 'node:fs/promises';
import os from 'node:os';
import { Router } from 'express';

async function diskInfo(dir) {
  try {
    const s = await fs.statfs(dir);
    const total = s.blocks * s.bsize;
    const free = s.bavail * s.bsize;
    return { totalBytes: total, freeBytes: free, usedPct: total ? Math.round(((total - free) / total) * 1000) / 10 : null };
  } catch {
    return null;
  }
}

/** Publieke /health: minimaal, geen gevoelige info. */
export function createHealthHandler({ db, ollama, startedAt }) {
  return async (req, res) => {
    let dbOk = false;
    try {
      dbOk = db.prepare('SELECT 1').pluck().get() === 1;
    } catch {
      dbOk = false;
    }
    const o = await ollama.status();
    const body = {
      status: dbOk ? (o.up ? 'ok' : 'degraded') : 'down',
      db: dbOk ? 'ok' : 'down',
      ollama: o.up ? 'ok' : 'down',
      uptimeSec: Math.round((Date.now() - startedAt) / 1000),
      time: new Date().toISOString(),
    };
    res.set('Cache-Control', 'no-store').status(dbOk ? 200 : 503).json(body);
  };
}

/** Uitgebreide systeeminformatie, enkel na login. */
export function createSystemRouter({ env, ollama, aiQueue, scheduler, heartbeatsRepo, startedAt }) {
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
    });
  });
  return router;
}
