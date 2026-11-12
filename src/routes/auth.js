import { Router } from 'express';
import { z } from 'zod';
import { getDummyHash, verifyPassword } from '../auth/password.js';

const LoginSchema = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(200),
});

export function createAuthRouter({ usersRepo, sessions, loginLimiter, log }) {
  const router = Router();

  router.post('/login', async (req, res) => {
    const parsed = LoginSchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: 'Vul gebruikersnaam en wachtwoord in.' });
    const { username, password } = parsed.data;
    const ip = req.ip;

    const limit = loginLimiter.check(ip, username);
    if (limit.blocked) {
      res.set('Retry-After', String(limit.retryAfterSec));
      const min = Math.ceil(limit.retryAfterSec / 60);
      return res
        .status(429)
        .json({ error: `Te veel mislukte pogingen. Probeer opnieuw over ${min} minuut${min === 1 ? '' : 'en'}.` });
    }

    const user = usersRepo.findByUsername(username);
    const ok = await verifyPassword(password, user?.password_hash ?? getDummyHash());
    loginLimiter.record(ip, username, ok && !!user);

    if (!user || !ok) {
      log.warn('Mislukte login', { ip, username });
      return res.status(401).json({ error: 'Ongeldige gebruikersnaam of wachtwoord.' });
    }

    sessions.destroy(req, res, { clearCookie: false }); // sessie-fixatie voorkomen: altijd een nieuwe sessie
    const { csrfToken } = sessions.create(res, user.id, { ip, userAgent: req.get('user-agent') });
    log.info('Ingelogd', { ip, username: user.username });
    res.json({ user: { username: user.username }, csrfToken });
  });

  router.post('/logout', (req, res) => {
    sessions.destroy(req, res);
    res.json({ ok: true });
  });

  router.get('/me', (req, res) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Niet ingelogd.', setupRequired: usersRepo.count() === 0 });
    }
    res.json({ user: { username: req.user.username }, csrfToken: req.session.csrfToken });
  });

  return router;
}
