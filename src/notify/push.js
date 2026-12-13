// Pushmeldingen naar je eigen toestellen (fase 14, punt 4), als alternatief voor of naast Telegram.
// De VAPID-sleutels komen uit .env; zonder die twee maakt de app ze één keer aan in DATA_DIR/vapid.json.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { encryptPayload, generateVapidKeys, validVapidKeys, vapidHeader } from './webpush.js';

// Alleen de bekende pushdiensten van de browsers: zo kan de server nooit naar een willekeurig adres sturen.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/, /\.push\.apple\.com$/];
const TIMEOUT_MS = 10_000;
const MAX_DEVICES = 10;

export function isPushEndpoint(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.username && !u.port && PUSH_HOSTS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}

export const deviceId = (endpoint) => crypto.createHash('sha256').update(endpoint).digest('hex').slice(0, 16);

/** Eerste regel = titel, de rest = tekst (ingekort: een pushbericht mag maar ± 4 kB zijn). */
export function toPayload(text, kind) {
  const [title, ...rest] = String(text).split('\n');
  return {
    title: title.slice(0, 120),
    body: rest.join('\n').trim().slice(0, 900),
    tag: kind,
    url: kind?.startsWith('position') || kind === 'loss_limit' ? '/#/portfolio' : kind === 'weekly' ? '/#/dashboard/weekrapport' : kind?.startsWith('watch') ? '/#/dashboard/watchlist' : kind?.startsWith('radar_token') ? '/#/dashboard/nieuw' : kind?.startsWith('hype') ? '/#/dashboard/hype' : '/#/dashboard',
  };
}

export function createPush({ repo, env, log, fetchImpl = fetch }) {
  let keys = null;

  function loadKeys() {
    if (keys) return keys;
    if (env.VAPID_PUBLIC_KEY || env.VAPID_PRIVATE_KEY) {
      const fromEnv = { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY };
      if (!validVapidKeys(fromEnv)) throw new Error('VAPID_PUBLIC_KEY en VAPID_PRIVATE_KEY in .env horen niet bij elkaar (of één ontbreekt).');
      keys = fromEnv;
      return keys;
    }
    const file = path.join(env.DATA_DIR, 'vapid.json');
    if (fs.existsSync(file)) keys = JSON.parse(fs.readFileSync(file, 'utf8'));
    else {
      keys = generateVapidKeys();
      fs.mkdirSync(env.DATA_DIR, { recursive: true });
      fs.writeFileSync(file, JSON.stringify(keys), { mode: 0o600 });
    }
    return keys;
  }

  const subject = () => env.VAPID_SUBJECT || (env.PUBLIC_ORIGIN.startsWith('https:') ? env.PUBLIC_ORIGIN : 'mailto:admin@example.com');

  async function deliver(sub, payload) {
    const res = await fetchImpl(sub.endpoint, {
      method: 'POST',
      headers: {
        Authorization: vapidHeader(sub.endpoint, loadKeys(), subject()),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: '86400',
        Urgency: 'high',
      },
      body: encryptPayload(Buffer.from(JSON.stringify(payload)), sub),
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // 404/410: het abonnement bestaat niet meer (app verwijderd of meldingen uitgezet).
    if (res.status === 404 || res.status === 410) {
      repo.remove(sub.endpoint);
      return false;
    }
    if (!res.ok) throw new Error(`Pushdienst antwoordde met ${res.status}`);
    repo.markOk(sub.endpoint, Date.now());
    return true;
  }

  /** @returns {Promise<number>} aantal toestellen dat het bericht kreeg; gooit als alle pogingen mislukten */
  async function send(text, kind) {
    const subs = repo.all();
    const results = await Promise.allSettled(subs.map((s) => deliver(s, toPayload(text, kind))));
    const sent = results.filter((r) => r.status === 'fulfilled' && r.value).length;
    const errors = results.filter((r) => r.status === 'rejected');
    for (const e of errors) log?.warn('Pushmelding mislukt', { error: e.reason?.message });
    if (!sent && errors.length) throw new Error(errors[0].reason?.message ?? 'Pushmelding mislukt');
    return sent;
  }

  function subscribe({ endpoint, p256dh, auth, label = null, sessionHash = null }) {
    repo.save({ endpoint, p256dh, auth, label, sessionHash, createdAt: Date.now() });
    // Oudste toestellen vallen af.
    for (const old of repo.all().slice(MAX_DEVICES)) repo.remove(old.endpoint);
  }

  return {
    get configured() {
      return repo.count() > 0;
    },
    publicKey: () => loadKeys().publicKey,
    send,
    subscribe,
    unsubscribe: (endpoint) => repo.remove(endpoint),
    removeDevice(id) {
      const found = repo.all().find((s) => deviceId(s.endpoint) === id);
      if (found) repo.remove(found.endpoint);
      return !!found;
    },
    devices: (sessionHash) => repo.all().map((s) => ({ id: deviceId(s.endpoint), label: s.label, createdAt: s.createdAt, lastOkAt: s.lastOkAt, current: s.sessionHash === sessionHash })),
    removeSession: (sessionHash) => repo.removeSession(sessionHash),
    removeOthers: (sessionHash) => repo.removeOthers(sessionHash),
  };
}
