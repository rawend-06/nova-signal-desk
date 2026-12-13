// Versleutelt geheimen die in de database staan (nu: de sleutel van de tweestapsverificatie) met AES-256-GCM.
// De sleutel staat in een apart bestand naast de database (data/secret.key) en zit dus NIET in de back-ups:
// wie alleen een back-up in handen krijgt, kan er niets mee.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const PREFIX = 'v1:';
const IV_BYTES = 12;
const TAG_BYTES = 16;

/**
 * @param {object} p
 * @param {string} p.keyFile  wordt aangemaakt zodra er voor het eerst iets te versleutelen is
 * @param {Buffer|null} [p.key]  vaste sleutel (tests); dan wordt er geen bestand gebruikt
 */
export function createSecretBox({ keyFile, key = null }) {
  let cached = key;

  function read() {
    const buf = Buffer.from(fs.readFileSync(keyFile, 'utf8').trim(), 'base64');
    if (buf.length !== 32) throw new Error(`Ongeldig sleutelbestand: ${keyFile}`);
    return buf;
  }

  /** @returns {Buffer|null} null als er nog geen sleutel is en `create` uit staat */
  function load({ create }) {
    if (cached) return cached;
    try {
      cached = read();
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
      if (!create) return null;
      fs.mkdirSync(path.dirname(keyFile), { recursive: true });
      try {
        fs.writeFileSync(keyFile, crypto.randomBytes(32).toString('base64'), { flag: 'wx', mode: 0o600 });
      } catch (e) {
        if (e.code !== 'EEXIST') throw e; // intussen door een ander proces gemaakt: die gebruiken
      }
      cached = read();
    }
    return cached;
  }

  return {
    isSealed: (stored) => typeof stored === 'string' && stored.startsWith(PREFIX),

    /** @param {string} context  bindt het geheim aan zijn plek (bv. gebruiker), zodat het niet verwisseld kan worden */
    seal(text, context) {
      const iv = crypto.randomBytes(IV_BYTES);
      const cipher = crypto.createCipheriv('aes-256-gcm', load({ create: true }), iv);
      cipher.setAAD(Buffer.from(context));
      const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
      return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
    },

    /** @returns {string|null} null als het niet te ontsleutelen is (andere of ontbrekende sleutel, aangepast) */
    open(stored, context) {
      if (!this.isSealed(stored)) return null;
      try {
        const k = load({ create: false });
        if (!k) return null;
        const buf = Buffer.from(stored.slice(PREFIX.length), 'base64');
        const decipher = crypto.createDecipheriv('aes-256-gcm', k, buf.subarray(0, IV_BYTES), { authTagLength: TAG_BYTES });
        decipher.setAAD(Buffer.from(context));
        decipher.setAuthTag(buf.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
        return Buffer.concat([decipher.update(buf.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8');
      } catch {
        return null;
      }
    },
  };
}
