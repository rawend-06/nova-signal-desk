// Beveiliging van je eigen account: tweestapsverificatie en actieve sessies. Alleen na login (+ CSRF).
// Voor elke wijziging aan de tweestapsverificatie moet je je wachtwoord opnieuw invullen, zodat een open
// sessie alleen (bv. een onbeheerde telefoon) niet volstaat.
import { Router } from 'express';
import { z } from 'zod';
import { createReauth, passwordField as password, codeField as code } from '../auth/reauth.js';

const StartSchema = z.object({ password }).strict();
const ConfirmSchema = z.object({ code }).strict();
const ReauthSchema = z.object({ password, code }).strict();

export function createSecurityRouter({ usersRepo, sessionsRepo, twoFactor, loginLimiter, push, log }) {
  const router = Router();

  const parse = (schema, req, res) => {
    const r = schema.safeParse(req.body ?? {});
    if (!r.success) res.status(400).json({ error: r.error.issues[0]?.message ?? 'Ongeldige invoer.' });
    return r.success ? r.data : null;
  };

  const reauth = createReauth({ usersRepo, twoFactor, loginLimiter, log });

  router.get('/', (req, res) => {
    res.json({
      twoFactor: twoFactor.status(req.user.id),
      sessions: sessionsRepo.listForUser(req.user.id).map((s) => ({
        current: s.id_hash === req.sessionIdHash,
        createdAt: s.created_at,
        lastSeenAt: s.last_seen_at,
        ip: s.ip,
        userAgent: s.user_agent,
      })),
    });
  });

  router.post('/2fa/start', async (req, res) => {
    const data = parse(StartSchema, req, res);
    if (!data) return;
    if (twoFactor.status(req.user.id).enabled) return res.status(409).json({ error: 'Tweestapsverificatie staat al aan.' });
    if (!(await reauth(req, res, data))) return;
    res.json(twoFactor.start(req.user.id));
  });

  router.post('/2fa/confirm', (req, res) => {
    const data = parse(ConfirmSchema, req, res);
    if (!data) return;
    if (twoFactor.status(req.user.id).enabled) return res.status(409).json({ error: 'Tweestapsverificatie staat al aan.' });
    const result = twoFactor.confirm(req.user.id, data.code);
    if (result.error) return res.status(400).json({ error: result.error });
    const ended = sessionsRepo.deleteOthers(req.user.id, req.sessionIdHash);
    push.removeOthers(req.sessionIdHash);
    log.info('Tweestapsverificatie ingeschakeld', { ip: req.ip, username: req.user.username });
    res.json({ recoveryCodes: result.recoveryCodes, otherSessionsEnded: ended });
  });

  router.post('/2fa/disable', async (req, res) => {
    const data = parse(ReauthSchema, req, res);
    if (!data) return;
    if (!twoFactor.status(req.user.id).enabled) return res.status(409).json({ error: 'Tweestapsverificatie staat niet aan.' });
    if (!(await reauth(req, res, data))) return;
    twoFactor.disable(req.user.id);
    sessionsRepo.deleteOthers(req.user.id, req.sessionIdHash);
    push.removeOthers(req.sessionIdHash);
    log.warn('Tweestapsverificatie uitgeschakeld', { ip: req.ip, username: req.user.username });
    res.json({ ok: true });
  });

  router.post('/2fa/recovery', async (req, res) => {
    const data = parse(ReauthSchema, req, res);
    if (!data) return;
    if (!twoFactor.status(req.user.id).enabled) return res.status(409).json({ error: 'Tweestapsverificatie staat niet aan.' });
    if (!(await reauth(req, res, data))) return;
    log.info('Nieuwe herstelcodes gemaakt', { ip: req.ip, username: req.user.username });
    res.json({ recoveryCodes: twoFactor.issueRecoveryCodes(req.user.id) });
  });

  router.post('/sessions/end-others', (req, res) => {
    push.removeOthers(req.sessionIdHash);
    res.json({ ended: sessionsRepo.deleteOthers(req.user.id, req.sessionIdHash) });
  });

  return router;
}
