// Sessies in SQLite met een willekeurige sessie-ID in een httpOnly-cookie.
// In de database staat enkel de SHA-256-hash van die ID.
import crypto from 'node:crypto';

const TOUCH_INTERVAL_MS = 15 * 60 * 1000;

export const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');
const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    if (!key || key in out) continue;
    try {
      out[key] = decodeURIComponent(part.slice(idx + 1).trim());
    } catch {
      /* ongeldige cookie negeren */
    }
  }
  return out;
}

export function createSessionManager({ sessionsRepo, usersRepo, ttlHours, maxDays = 30, secure }) {
  // __Host- prefix dwingt Secure + Path=/ + geen Domain af (alleen mogelijk over HTTPS).
  const cookieName = secure ? '__Host-nova_sid' : 'nova_sid';
  const ttlMs = ttlHours * 60 * 60 * 1000;
  const maxMs = maxDays * 24 * 60 * 60 * 1000; // ook bij dagelijks gebruik: daarna opnieuw inloggen

  const cookieOptions = (maxAgeMs) => ({
    httpOnly: true,
    secure,
    sameSite: 'strict',
    path: '/',
    maxAge: maxAgeMs,
  });

  function create(res, userId, { ip, userAgent } = {}) {
    const sid = randomToken();
    const csrfToken = randomToken();
    sessionsRepo.create({
      idHash: sha256(sid),
      userId,
      csrfToken,
      expiresAt: Date.now() + Math.min(ttlMs, maxMs),
      ip: ip ?? null,
      userAgent: userAgent ? String(userAgent).slice(0, 200) : null,
    });
    res.cookie(cookieName, sid, cookieOptions(Math.min(ttlMs, maxMs)));
    return { csrfToken };
  }

  /** @param {{ clearCookie?: boolean }} [opts] false als er meteen een nieuwe cookie gezet wordt */
  function destroy(req, res, { clearCookie = true } = {}) {
    if (req.sessionIdHash) sessionsRepo.delete(req.sessionIdHash);
    if (clearCookie) res.clearCookie(cookieName, { ...cookieOptions(0), maxAge: undefined });
    req.session = null;
    req.user = null;
    req.sessionIdHash = null;
  }

  /** Middleware: koppelt req.session en req.user als er een geldige sessie is. */
  function middleware(req, res, next) {
    req.session = null;
    req.user = null;
    req.sessionIdHash = null;
    const sid = parseCookies(req.headers.cookie)[cookieName];
    if (!sid || sid.length > 100) return next();

    const idHash = sha256(sid);
    const row = sessionsRepo.get(idHash);
    const now = Date.now();
    if (!row || row.expires_at < now || row.created_at + maxMs <= now) {
      if (row) sessionsRepo.delete(idHash);
      res.clearCookie(cookieName, { ...cookieOptions(0), maxAge: undefined });
      return next();
    }
    const user = usersRepo.findById(row.user_id);
    if (!user) return next();

    // Glijdende vervaldatum: bij activiteit opnieuw verlengen (max. eens per 15 min).
    if (now - row.last_seen_at > TOUCH_INTERVAL_MS) {
      const life = Math.min(ttlMs, row.created_at + maxMs - now);
      sessionsRepo.touch(idHash, now + life);
      res.cookie(cookieName, sid, cookieOptions(life));
    }
    req.sessionIdHash = idHash;
    req.session = { userId: user.id, csrfToken: row.csrf_token };
    req.user = { id: user.id, username: user.username };
    next();
  }

  return { cookieName, create, destroy, middleware };
}
