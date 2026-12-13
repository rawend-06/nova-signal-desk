// Beveiliging van je eigen account: tweestapsverificatie en actieve sessies. Alleen na login (+ CSRF).
// Voor elke wijziging aan de tweestapsverificatie moet je je wachtwoord opnieuw invullen, zodat een open
// sessie alleen (bv. een onbeheerde telefoon) niet volstaat.
import { Router } from 'express';
import { z } from 'zod';
import { verifyPassword } from '../auth/password.js';

const password = z.string().min(1, 'Vul je wachtwoord in.').max(200);
const code = z.string().trim().min(1, 'Vul de code in.').max(32);
const StartSchema = z.object({ password }).strict();
const ConfirmSchema = z.object({ code }).strict();
const ReauthSchema = z.object({ password, code }).strict();

export function createSecurityRouter({ usersRepo, sessionsRepo, twoFactor, loginLimiter, log }) {
  const router = Router();

  const parse = (schema, req, res) => {
    const r = schema.safeParse(req.body ?? {});
    if (!r.success) res.status(400).json({ error: r.error.issues[0]?.message ?? 'Ongeldige invoer.' });
    return r.success ? r.data : null;
  };

  /**
   * Controleert wachtwoord (en eventueel een tweede code) opnieuw, met dezelfde limiet als bij het inloggen.
   * Foutcode 400/429 en bewust geen 401: dat zou de app als "uitgelogd" opvatten.
   */
  async function reauth(req, res, data) {
    const attempt = loginLimiter.reserve(req.ip, req.user.username);
    if (attempt.blocked) {
      res.set('Retry-After', String(attempt.retryAfterSec));
      res.status(429).json({ error: `Te veel mislukte pogingen. Probeer opnieuw over ${Math.ceil(attempt.retryAfterSec / 60)} min.` });
      return false;
    }
    const user = usersRepo.findById(req.user.id);
    const ok = (await verifyPassword(data.password, user.password_hash)) && (data.code === undefined || twoFactor.verify(user.id, data.code) !== null);
    if (!ok) {
      log.warn('Herbevestiging mislukt', { ip: req.ip, username: user.username });
      res.status(400).json({ error: data.code === undefined ? 'Dat wachtwoord klopt niet.' : 'Wachtwoord of code klopt niet.' });
      return false;
    }
    attempt.succeed();
    return true;
  }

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
    res.json({ ended: sessionsRepo.deleteOthers(req.user.id, req.sessionIdHash) });
  });

  return router;
}
