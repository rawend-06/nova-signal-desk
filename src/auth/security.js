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
 * Login-limiet op basis van mislukte pogingen in de database (overleeft herstarten).
 *  - per IP-adres + gebruikersnaam: maxAttempts
 *  - per IP-adres (meerdere namen proberen): 4× zoveel
 *  - per gebruikersnaam over alle adressen samen (gespreide aanval): 10× zoveel
 * Zo kan één vreemd adres jou niet buitensluiten door expres foute wachtwoorden te sturen.
 *
 * `reserve` telt de poging meteen als mislukt, VOOR het wachtwoord gecontroleerd wordt. Die controle duurt
 * even; zonder reservering kunnen tientallen gelijktijdige pogingen allemaal onder de limiet door.
 */
export function createLoginLimiter({ attemptsRepo, maxAttempts, windowMin }) {
  const windowMs = windowMin * 60 * 1000;

  function check(ip, username) {
    const since = Date.now() - windowMs;
    const name = username.toLowerCase();
    const limits = [
      [attemptsRepo.failuresByPair(ip, name, since), maxAttempts],
      [attemptsRepo.failuresByIp(ip, since), maxAttempts * 4],
      [attemptsRepo.failuresByUser(name, since), maxAttempts * 10],
    ].filter(([f, max]) => f.n >= max);
    if (!limits.length) return { blocked: false };
    const free = Math.max(...limits.map(([f]) => f.first + windowMs));
    return { blocked: true, retryAfterSec: Math.max(1, Math.ceil((free - Date.now()) / 1000)) };
  }

  /**
   * Controleert de limiet en boekt de poging in één synchrone stap.
   * @returns {{ blocked: true, retryAfterSec: number } | { blocked: false, succeed: () => void, release: () => void }}
   *   succeed = juist: de mislukte pogingen van dit adres + deze naam vervallen
   *   release = telt niet mee (bv. wachtwoord juist, tweede code nog niet ingevuld)
   *   niets aanroepen = mislukt
   */
  function reserve(ip, username) {
    const limit = check(ip, username);
    if (limit.blocked) return limit;
    const name = username.toLowerCase();
    const id = attemptsRepo.record(ip, name, false);
    return {
      blocked: false,
      succeed() {
        attemptsRepo.clearFailures(ip, name);
        attemptsRepo.record(ip, name, true);
      },
      release: () => attemptsRepo.remove(id),
    };
  }

  return { check, reserve };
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
