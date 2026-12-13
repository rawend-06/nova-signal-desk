import { Router } from 'express';
import { z } from 'zod';
import { getDummyHash, verifyPassword } from '../auth/password.js';

const LoginSchema = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(200),
  code: z.string().trim().max(32).optional(), // tweede stap: code uit de app of een herstelcode
});

export function createAuthRouter({ usersRepo, sessions, loginLimiter, twoFactor, push, log }) {
  const router = Router();

  router.post('/login', async (req, res) => {
    const parsed = LoginSchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: 'Vul gebruikersnaam en wachtwoord in.' });
    const { username, password, code } = parsed.data;
    const ip = req.ip;

    // De poging telt meteen mee, zodat gelijktijdige pogingen niet onder de limiet door kunnen.
    const attempt = loginLimiter.reserve(ip, username);
    if (attempt.blocked) {
      res.set('Retry-After', String(attempt.retryAfterSec));
      const min = Math.ceil(attempt.retryAfterSec / 60);
      return res
        .status(429)
        .json({ error: `Te veel mislukte pogingen. Probeer opnieuw over ${min} minuut${min === 1 ? '' : 'en'}.` });
    }

    const user = usersRepo.findByUsername(username);
    const ok = await verifyPassword(password, user?.password_hash ?? getDummyHash());

    if (!user || !ok) {
      // Een onbekende naam niet loggen: wie per ongeluk het wachtwoord in dat veld typt, mag niet in de logs belanden.
      log.warn('Mislukte login', { ip, username: user ? user.username : '(onbekende naam)' });
      return res.status(401).json({ error: 'Ongeldige gebruikersnaam of wachtwoord.' });
    }

    if (twoFactor.enabled(user)) {
      if (!code) {
        attempt.release(); // juist wachtwoord, nog geen code: geen mislukte poging
        return res.status(401).json({ error: 'Vul de code uit je authenticator-app in.', totpRequired: true });
      }
      const used = twoFactor.verify(user.id, code);
      if (!used) {
        log.warn('Mislukte login: verkeerde tweede code', { ip, username: user.username });
        return res.status(401).json({ error: 'Die code klopt niet of is al gebruikt.', totpRequired: true });
      }
      if (used === 'recovery') log.warn('Ingelogd met een herstelcode', { ip, username: user.username });
    }
    attempt.succeed();

    sessions.destroy(req, res, { clearCookie: false }); // sessie-fixatie voorkomen: altijd een nieuwe sessie
    const { csrfToken } = sessions.create(res, user.id, { ip, userAgent: req.get('user-agent') });
    log.info('Ingelogd', { ip, username: user.username });
    res.json({ user: { username: user.username }, csrfToken });
  });

  router.post('/logout', (req, res) => {
    // Een uitgelogd toestel krijgt ook geen meldingen meer.
    if (req.sessionIdHash) push.removeSession(req.sessionIdHash);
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
