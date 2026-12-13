// Pushmeldingen aan- en uitzetten per toestel (fase 14).
import { Router } from 'express';
import { z } from 'zod';
import { isPushEndpoint } from '../notify/push.js';

const endpoint = z.string().max(1000).refine(isPushEndpoint, 'Onbekende pushdienst.');
const key = (bytes) =>
  z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/, 'Ongeldige sleutel.')
    .refine((v) => Buffer.from(v, 'base64url').length === bytes, 'Ongeldige sleutel.');
const SubscribeSchema = z
  .object({ endpoint, keys: z.object({ p256dh: key(65), auth: key(16) }).strict(), label: z.string().trim().max(80).optional() })
  .strict();
const UnsubscribeSchema = z.object({ endpoint: z.string().max(1000) }).strict();

export function createPushRouter({ push, log }) {
  const router = Router();
  const parse = (schema, req, res) => {
    const r = schema.safeParse(req.body ?? {});
    if (!r.success) res.status(400).json({ error: r.error.issues[0]?.message ?? 'Ongeldige invoer.' });
    return r.success ? r.data : null;
  };

  router.get('/', (req, res) => res.json({ publicKey: push.publicKey(), devices: push.devices(req.sessionIdHash) }));

  router.post('/subscribe', (req, res) => {
    const data = parse(SubscribeSchema, req, res);
    if (!data) return;
    push.subscribe({ endpoint: data.endpoint, ...data.keys, label: data.label || null, sessionHash: req.sessionIdHash });
    res.status(201).json({ devices: push.devices(req.sessionIdHash) });
  });

  router.post('/unsubscribe', (req, res) => {
    const data = parse(UnsubscribeSchema, req, res);
    if (!data) return;
    push.unsubscribe(data.endpoint);
    res.json({ devices: push.devices(req.sessionIdHash) });
  });

  router.delete('/devices/:id', (req, res) => {
    if (!push.removeDevice(String(req.params.id))) return res.status(404).json({ error: 'Onbekend toestel.' });
    res.json({ devices: push.devices(req.sessionIdHash) });
  });

  router.post('/test', async (req, res) => {
    try {
      const sent = await push.send('🔔 Testmelding van Nova\nPushmeldingen werken op dit toestel.', 'test');
      if (!sent) return res.status(409).json({ error: 'Er is nog geen toestel met pushmeldingen.' });
      res.json({ sent });
    } catch (err) {
      log?.warn('Test-pushmelding mislukt', { error: err.message });
      res.status(502).json({ error: 'De pushmelding kon niet verstuurd worden.' });
    }
  });

  return router;
}
