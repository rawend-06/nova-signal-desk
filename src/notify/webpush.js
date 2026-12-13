// Web Push zonder extra dependency: versleuteling volgens RFC 8291 (aes128gcm) en VAPID volgens RFC 8292.
// De test vergelijkt de versleuteling met het voorbeeld uit RFC 8291.
import crypto from 'node:crypto';

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const fromB64u = (s) => Buffer.from(s, 'base64url');
const hkdf = (salt, ikm, info, length) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, length));
const RECORD_SIZE = 4096;

export function generateVapidKeys() {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return { publicKey: b64u(ecdh.getPublicKey()), privateKey: b64u(ecdh.getPrivateKey()) };
}

/** Controleert of de twee sleutels bij elkaar horen (een tikfout in .env geeft anders vage fouten). */
export function validVapidKeys({ publicKey, privateKey }) {
  try {
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.setPrivateKey(fromB64u(privateKey));
    return b64u(ecdh.getPublicKey()) === publicKey;
  } catch {
    return false;
  }
}

/**
 * @param {Buffer} payload  platte tekst
 * @param {{ p256dh: string, auth: string }} keys  van het abonnement van de browser
 * @param {{ salt?: Buffer, privateKey?: Buffer }} [fixed]  alleen voor de test
 */
export function encryptPayload(payload, { p256dh, auth }, fixed = {}) {
  const uaPublic = fromB64u(p256dh);
  const ecdh = crypto.createECDH('prime256v1');
  if (fixed.privateKey) ecdh.setPrivateKey(fixed.privateKey);
  else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);
  const salt = fixed.salt ?? crypto.randomBytes(16);

  const info = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = hkdf(fromB64u(auth), shared, info, 32);
  const key = hkdf(salt, ikm, 'Content-Encoding: aes128gcm\0', 16);
  const nonce = hkdf(salt, ikm, 'Content-Encoding: nonce\0', 12);

  const cipher = crypto.createCipheriv('aes-128-gcm', key, nonce);
  // 0x02 = laatste (en enige) record.
  const body = Buffer.concat([cipher.update(Buffer.concat([payload, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);

  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, body]);
}

/** Authorization-header waarmee de pushdienst kan zien dat het bericht van deze server komt. */
export function vapidHeader(endpoint, { publicKey, privateKey }, subject, now = Date.now()) {
  const point = fromB64u(publicKey);
  const key = crypto.createPrivateKey({
    key: { kty: 'EC', crv: 'P-256', d: privateKey, x: b64u(point.subarray(1, 33)), y: b64u(point.subarray(33, 65)) },
    format: 'jwk',
  });
  const part = (o) => b64u(JSON.stringify(o));
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })}`;
  const signature = crypto.sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${unsigned}.${b64u(signature)}, k=${publicKey}`;
}
