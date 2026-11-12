// HTTP-client voor alle gratis databronnen: cache, rate limiting per bron en backoff bij 429/5xx.
//
//  • cache:        antwoorden worden `ttlMs` bewaard (en gelijktijdige identieke verzoeken delen één call)
//  • rate limit:   per bron een minimale tijd tussen twee verzoeken (`minIntervalMs`)
//  • backoff:      bij 429/5xx/netwerkfout opnieuw proberen met stijgende wachttijd (Retry-After wordt
//                  gerespecteerd); een 429 zet de hele bron even op pauze
//  • stale-on-error: faalt de bron, dan mag een verouderd cache-antwoord (`staleOnErrorMs`) dienen,
//                  met `stale: true` zodat de aanroeper dat kan melden
//  • hartslag:     elke echte oproep schrijft "laatst gelukt/mislukt" weg onder `source.<naam>`
//
// Alles is injecteerbaar (fetch, klok, slaap) zodat het zonder netwerk te testen is.

export class HttpError extends Error {
  constructor(message, { status = null, url = null, retryable = false } = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.url = url;
    this.retryable = retryable;
  }
}

const MAX_RETRY_AFTER_MS = 60_000;
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const MAX_CACHE_ENTRIES = 500;

const defaultSleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new Error('Afgebroken'));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => (clearTimeout(t), reject(signal.reason ?? new Error('Afgebroken'))), { once: true });
  });

function parseRetryAfter(value, now) {
  if (!value) return null;
  const secs = Number(value);
  if (Number.isFinite(secs)) return Math.min(MAX_RETRY_AFTER_MS, Math.max(0, secs * 1000));
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.min(MAX_RETRY_AFTER_MS, Math.max(0, date - now())) : null;
}

export function createHttpClient({
  fetchImpl = globalThis.fetch,
  log,
  heartbeats = null,
  now = Date.now,
  sleep = defaultSleep,
  random = Math.random,
  userAgent = 'NovaSignalDesk/0.1 (self-hosted)',
} = {}) {
  const cache = new Map(); // key → { value, fetchedAt, expiresAt }
  const inflight = new Map(); // key → Promise
  const sources = new Map(); // naam → { nextAt }

  function remember(key, value, ttlMs, staleMs) {
    if (cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value); // oudste eruit
    const t = now();
    cache.set(key, { value, fetchedAt: t, expiresAt: t + ttlMs, staleUntil: t + Math.max(ttlMs, staleMs) });
  }

  /** Reserveert een tijdslot voor deze bron en wacht tot het aan de beurt is. */
  async function throttle(source, minIntervalMs, signal) {
    const s = sources.get(source) ?? { nextAt: 0 };
    sources.set(source, s);
    const slot = Math.max(now(), s.nextAt);
    s.nextAt = slot + minIntervalMs; // synchroon: gelijktijdige aanroepers krijgen opeenvolgende slots
    const wait = slot - now();
    if (wait > 0) await sleep(wait, signal);
  }

  async function attempt(url, { source, headers, timeoutMs, signal, minIntervalMs, as }) {
    await throttle(source, minIntervalMs, signal);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new Error(`Time-out na ${timeoutMs} ms`)), timeoutMs);
    const onAbort = () => ctrl.abort(signal.reason);
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const res = await fetchImpl(url, {
        headers: { Accept: as === 'text' ? 'application/xml, text/xml, */*' : 'application/json', 'User-Agent': userAgent, ...headers },
        signal: ctrl.signal,
      });
      if (res.status === 429 || res.status >= 500) {
        const retryAfter = parseRetryAfter(res.headers?.get?.('retry-after'), now);
        throw Object.assign(new HttpError(`${source}: HTTP ${res.status}`, { status: res.status, url, retryable: true }), { retryAfter });
      }
      if (!res.ok) {
        const body = (await res.text().catch(() => '')).slice(0, 200);
        throw new HttpError(`${source}: HTTP ${res.status}${body ? ` — ${body}` : ''}`, { status: res.status, url });
      }
      const text = await res.text();
      if (text.length > MAX_BODY_BYTES) throw new HttpError(`${source}: antwoord te groot`, { url });
      if (as === 'text') return text;
      try {
        return JSON.parse(text);
      } catch {
        throw new HttpError(`${source}: antwoord is geen geldige JSON`, { url, retryable: true });
      }
    } catch (err) {
      if (signal?.aborted) throw signal.reason ?? err;
      if (err instanceof HttpError) throw err;
      // Netwerkfout of eigen time-out: opnieuw proberen.
      throw new HttpError(`${source}: ${ctrl.signal.aborted ? ctrl.signal.reason?.message : err.message}`, { url, retryable: true });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  async function fetchWithRetry(url, opts) {
    const { source, retries } = opts;
    let lastErr;
    for (let i = 0; i <= retries; i++) {
      try {
        return await attempt(url, opts);
      } catch (err) {
        lastErr = err;
        if (!err.retryable || i === retries || opts.signal?.aborted) break;
        const backoff = err.retryAfter ?? Math.round(500 * 2 ** i * (0.75 + random() * 0.5));
        if (err.status === 429) {
          // Hele bron op pauze, niet alleen dit verzoek.
          const s = sources.get(source);
          s.nextAt = Math.max(s.nextAt, now() + backoff);
        }
        log?.warn('Bron gaf een fout, opnieuw proberen', { source, status: err.status, inMs: backoff, attempt: i + 1 });
        await sleep(backoff, opts.signal);
      }
    }
    throw lastErr;
  }

  /**
   * @param {string} url
   * @param {object} opts
   * @param {string} opts.source             naam van de bron (voor rate limit + hartslag), bv. 'binance'
   * @param {number} [opts.ttlMs=0]          hoe lang het antwoord vers is
   * @param {number} [opts.staleOnErrorMs=0] hoe lang een oud antwoord nog mag dienen als de bron faalt
   * @param {number} [opts.minIntervalMs=250]
   * @param {number} [opts.retries=3]
   * @param {number} [opts.timeoutMs=15000]
   * @param {object} [opts.headers]
   * @param {AbortSignal} [opts.signal]
   * @returns {Promise<{ data: any, fromCache: boolean, stale: boolean, fetchedAt: number }>}
   */
  async function getJson(url, opts = {}) {
    const o = { as: 'json', ttlMs: 0, staleOnErrorMs: 0, minIntervalMs: 250, retries: 3, timeoutMs: 15_000, headers: {}, ...opts };
    if (!o.source) throw new Error('getJson: "source" is verplicht.');
    const key = url;
    const hit = cache.get(key);
    const t = now();
    if (hit && hit.expiresAt > t) return { data: hit.value, fromCache: true, stale: false, fetchedAt: hit.fetchedAt };

    let promise = inflight.get(key);
    if (!promise) {
      promise = (async () => {
        const started = now();
        try {
          const data = await fetchWithRetry(url, o);
          remember(key, data, o.ttlMs, o.staleOnErrorMs);
          heartbeats?.ok(`source.${o.source}`, now() - started);
          return { data, fromCache: false, stale: false, fetchedAt: now() };
        } catch (err) {
          if (!o.signal?.aborted) heartbeats?.fail(`source.${o.source}`, err.message);
          const old = cache.get(key);
          if (old && old.staleUntil > now() && o.staleOnErrorMs > 0) {
            log?.warn('Bron faalt, verouderd antwoord gebruikt', { source: o.source, ageSec: Math.round((now() - old.fetchedAt) / 1000) });
            return { data: old.value, fromCache: true, stale: true, fetchedAt: old.fetchedAt };
          }
          throw err;
        } finally {
          inflight.delete(key);
        }
      })();
      inflight.set(key, promise);
    }
    return promise;
  }

  /** Zoals getJson, maar geeft de ruwe tekst terug (bv. RSS/XML). */
  const getText = (url, opts = {}) => getJson(url, { ...opts, as: 'text' });

  return { getJson, getText, clearCache: () => cache.clear() };
}
