// Gevoelige handelingen (tweestapsverificatie wijzigen, back-up downloaden of terugzetten) vragen opnieuw
// je wachtwoord, en de code uit je app als tweestapsverificatie aanstaat. Een open sessie alleen (bv. een
// onbeheerde telefoon) is dan niet genoeg.
import { z } from 'zod';
import { verifyPassword } from './password.js';

export const passwordField = z.string().min(1, 'Vul je wachtwoord in.').max(200);
export const codeField = z.string().trim().min(1, 'Vul de code in.').max(32);

/**
 * @returns {(req, res, data: {password: string, code?: string}) => Promise<boolean>}
 *   false = het antwoord (400 of 429) is al verstuurd. Bewust geen 401: dat zou de app als "uitgelogd" opvatten.
 */
export function createReauth({ usersRepo, twoFactor, loginLimiter, log }) {
  return async function reauth(req, res, { password, code }) {
    const user = usersRepo.findById(req.user.id);
    const needsCode = twoFactor.enabled(user);
    if (needsCode && !code) {
      res.status(400).json({ error: 'Vul ook de code uit je authenticator-app in.' });
      return false;
    }
    // Zelfde limiet als bij het inloggen, en de poging telt vóór de (trage) controle.
    const attempt = loginLimiter.reserve(req.ip, user.username);
    if (attempt.blocked) {
      res.set('Retry-After', String(attempt.retryAfterSec));
      res.status(429).json({ error: `Te veel mislukte pogingen. Probeer opnieuw over ${Math.ceil(attempt.retryAfterSec / 60)} min.` });
      return false;
    }
    // Eerst het wachtwoord: bij een fout wachtwoord wordt er geen (herstel)code verbruikt.
    const ok = (await verifyPassword(password, user.password_hash)) && (!needsCode || twoFactor.verify(user.id, code) !== null);
    if (!ok) {
      log.warn('Herbevestiging mislukt', { ip: req.ip, username: user.username });
      res.status(400).json({ error: needsCode ? 'Wachtwoord of code klopt niet. Een code werkt maar één keer: wacht zo nodig op de volgende.' : 'Dat wachtwoord klopt niet.' });
      return false;
    }
    attempt.succeed();
    return true;
  };
}
