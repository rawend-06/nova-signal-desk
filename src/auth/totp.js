// TOTP (RFC 6238): zescijferige codes die om de 30 seconden wisselen, zoals in elke gratis authenticator-app.
// Zelf geschreven met node:crypto (geen extra dependency); getest tegen de voorbeelden uit de RFC.
import crypto from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; // base32 (RFC 4648)
export const STEP_SECONDS = 30;
export const DIGITS = 6;

export function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text) {
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of String(text).toUpperCase().replace(/[\s=]/g, '')) {
    const idx = ALPHABET.indexOf(ch);
    if (idx < 0) throw new Error('Ongeldige base32-tekst');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
      value &= (1 << bits) - 1;
    }
  }
  return Buffer.from(out);
}

/** Nieuwe geheime sleutel (160 bits, zoals de RFC aanraadt), als base32. */
export const generateSecret = () => base32Encode(crypto.randomBytes(20));

export const stepAt = (ms) => Math.floor(ms / 1000 / STEP_SECONDS);

/** De code voor één tijdstap. */
export function totpCode(secret, step, digits = DIGITS) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = crypto.createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = mac[mac.length - 1] & 15;
  const number = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(number % 10 ** digits).padStart(digits, '0');
}

/**
 * Klopt de code (nu, of één stap eerder/later voor een klok die iets afwijkt)?
 * @returns {number|null} de tijdstap waarbij de code hoort, of null
 */
export function matchTotp(secret, code, { now = Date.now(), window = 1 } = {}) {
  const given = String(code ?? '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(given)) return null;
  const current = stepAt(now);
  let found = null;
  for (let d = -window; d <= window; d++) {
    // Altijd alle stappen vergelijken (constante tijd).
    if (crypto.timingSafeEqual(Buffer.from(totpCode(secret, current + d)), Buffer.from(given))) found = current + d;
  }
  return found;
}

/** Link die een authenticator-app op je gsm rechtstreeks opent. */
export function otpauthUri(secret, username, issuer = 'Nova Signal Desk') {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(username)}`;
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SECONDS}`;
}
