// Fase 12 en 13: de radar voor nieuwe munten (/discovery) en gevolgde tokens met hype-modus (/tokens).
import { Router } from 'express';
import { z } from 'zod';
import { TokenError } from '../hype/service.js';
import { CHAINS, isAddress } from '../sources/scam.js';

const chain = z.enum(Object.keys(CHAINS));
const address = z.string().trim().refine(isAddress, 'Dat is geen geldig contractadres.');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ongeldige datum.');

const FollowSchema = z.object({ chain, address, source: z.enum(['radar', 'hype', 'zelf']).default('zelf'), confirmed: z.boolean().default(false), hype: z.boolean().default(false) }).strict();
const HypeSchema = z.object({ on: z.boolean() }).strict();
const PositionSchema = z
  .object({
    entryPrice: z.number().finite().positive('Vul een prijs groter dan 0 in.').max(1e12).nullable().default(null),
    currency: z.enum(['EUR', 'USD']).default('EUR'),
    entryDate: date.nullable().default(null),
    trailPct: z.number().min(5, 'Trailing stop: minstens 5%.').max(60, 'Trailing stop: hoogstens 60%.').nullable().default(null),
    unlockDate: date.nullable().default(null),
  })
  .strict();

function parse(schema, value, res) {
  const r = schema.safeParse(value ?? {});
  if (!r.success) res.status(400).json({ error: r.error.issues[0]?.message ?? 'Ongeldige invoer.' });
  return r.success ? r.data : null;
}

const handle = (fn) => async (req, res, next) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof TokenError) return res.status(err.status).json({ error: err.message });
    next(err);
  }
};
const id = (req) => {
  const n = Number(req.params.id);
  return Number.isInteger(n) && n > 0 ? n : 0;
};

export function createDiscoveryRouter({ discovery, aiQueue }) {
  const router = Router();
  router.get('/', (req, res) => res.json(discovery.overview()));
  // "Nu zoeken": wacht niet op het resultaat (de ronde kan een minuut duren).
  router.post('/run', (req, res) => {
    aiQueue.enqueue(() => discovery.run(), { label: 'radar nieuwe munten' }).catch(() => {});
    res.status(202).json({ started: true });
  });
  return router;
}

export function createTokenRouter({ hype }) {
  const router = Router();
  const send = (res) => res.json(hype.overview());
  router.get('/', (req, res) => send(res));
  router.post('/', handle(async (req, res) => {
    const data = parse(FollowSchema, req.body, res);
    if (!data) return;
    const tokenId = await hype.follow({ chain: data.chain, address: data.address, source: data.source, official: data.confirmed ? 'bevestigd' : 'onbekend' });
    if (data.hype) hype.setHype(tokenId, true);
    send(res);
  }));
  router.delete('/:id', handle((req, res) => {
    hype.unfollow(id(req));
    send(res);
  }));
  router.put('/:id/hype', handle((req, res) => {
    const data = parse(HypeSchema, req.body, res);
    if (!data) return;
    hype.setHype(id(req), data.on);
    send(res);
  }));
  router.put('/:id/position', handle((req, res) => {
    const data = parse(PositionSchema, req.body, res);
    if (!data) return;
    hype.setPosition(id(req), data);
    send(res);
  }));
  return router;
}
