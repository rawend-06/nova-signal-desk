// CSRF-bescherming, Origin-controle, login-rate-limit en een algemene API-rate-limit.
import crypto from 'node:crypto';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

/**
 * Weigert state-wijzigende verzoeken van een vreemde Origin.
 * Browsers sturen de Origin-header altijd mee bij POST/PATCH/DELETE via fetch.
 */
export function originCheck({ publicOrigin = '' } = {}) {
  return (req, res, next) => {
    if (SAFE_METHODS.has(req.method)) return next();
    const origin = req.get('origin');
    if (!origin) return next(); // geen browser (bv. curl); CSRF-token blijft verplicht
    let host;
    try {
      host = new URL(origin).host;
    } catch {
      return res.status(403).json({ error: 'Ongeldige Origin.' });
    }
    const allowed = publicOrigin ? new URL(publicOrigin).host : req.get('host');
    if (host !== allowed) return res.status(403).json({ error: 'Verzoek van een andere website geweigerd.' });
    next();
  };
}

/** Synchronizer-token: elke niet-veilige API-call moet X-CSRF-Token van de sessie meesturen. */
export function csrfProtection({ exempt = [] } = {}) {
  const exemptSet = new Set(exempt);
  return (req, res, next) => {
    if (SAFE_METHODS.has(req.method) || exemptSet.has(req.path)) return next();
    if (!req.session) return res.status(401).json({ error: 'Niet ingelogd.' });
    if (!safeEqual(req.get('x-csrf-token'), req.session.csrfToken))
      return res.status(403).json({ error: 'Ongeldig of ontbrekend CSRF-token. Herlaad de pagina.' });
    next();
  };
}

/**
 * Login-limiet op basis van mislukte pogingen in de database (overleeft herstarts).
 * Per gebruikersnaam: maxAttempts. Per IP: 4× zoveel (meerdere namen proberen).
 */
export function createLoginLimiter({ attemptsRepo, maxAttempts, windowMin }) {
  const windowMs = windowMin * 60 * 1000;
  return {
    check(ip, username) {
      const since = Date.now() - windowMs;
      const byUser = username ? attemptsRepo.failuresByUser(username.toLowerCase(), since) : { n: 0 };
      const byIp = attemptsRepo.failuresByIp(ip, since);
      const blocked = byUser.n >= maxAttempts || byIp.n >= maxAttempts * 4;
      if (!blocked) return { blocked: false };
      const first = Math.min(byUser.n >= maxAttempts ? byUser.first : Infinity, byIp.n >= maxAttempts * 4 ? byIp.first : Infinity);
      const retryAfterSec = Math.max(1, Math.ceil((first + windowMs - Date.now()) / 1000));
      return { blocked: true, retryAfterSec };
    },
    record(ip, username, ok) {
      attemptsRepo.record(ip, username ? username.toLowerCase() : null, ok);
      if (ok) attemptsRepo.clearFailures(username.toLowerCase(), ip);
    },
  };
}

/** Eenvoudige in-memory limiet per IP voor de hele API (bescherming tegen lussen/misbruik). */
export function apiRateLimit({ perMinute = 300 } = {}) {
  const hits = new Map();
  setInterval(() => hits.clear(), 60_000).unref();
  return (req, res, next) => {
    const n = (hits.get(req.ip) ?? 0) + 1;
    hits.set(req.ip, n);
    if (n > perMinute) {
      res.set('Retry-After', '60');
      return res.status(429).json({ error: 'Te veel verzoeken, probeer het zo opnieuw.' });
    }
    next();
  };
}

export function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Niet ingelogd.' });
  next();
}
