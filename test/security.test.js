// Beveiliging: loginlimiet (ook bij gelijktijdige pogingen), sessies, tweestapsverificatie (TOTP) en de
// vaste eisen uit de opdracht (Ollama niet bereikbaar van buitenaf, geheimen niet in git).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import YAML from 'yaml';
import { createApp } from '../src/app.js';
import { hashPassword, checkPasswordStrength } from '../src/auth/password.js';
import { base32Decode, base32Encode, generateSecret, matchTotp, otpauthUri, stepAt, totpCode } from '../src/auth/totp.js';
import { createTwoFactor } from '../src/auth/twoFactor.js';
import { makeContext } from './helpers.js';

const PASSWORD = 'een-heel-sterk-wachtwoord';
const DAY = 864e5;

// ── TOTP ──

test('base32 heen en terug', () => {
  assert.equal(base32Encode(Buffer.from('foobar')), 'MZXW6YTBOI');
  assert.equal(base32Decode('mzxw 6ytb oi').toString(), 'foobar');
  for (let n = 1; n < 40; n++) {
    const b = Buffer.from(Array.from({ length: n }, (_, i) => (i * 37 + n) & 255));
    assert.deepEqual(base32Decode(base32Encode(b)), b);
  }
  assert.throws(() => base32Decode('01!'), /Ongeldige/);
});

test('TOTP volgt de voorbeelden uit RFC 6238', () => {
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  for (const [seconds, expected] of [[59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'], [1234567890, '89005924'], [2000000000, '69279037'], [20000000000, '65353130']])
    assert.equal(totpCode(secret, stepAt(seconds * 1000), 8), expected, String(seconds));
});

test('matchTotp: één stap speling, spaties mogen, rommel niet', () => {
  const secret = generateSecret();
  assert.equal(secret.length, 32);
  const now = 1_800_000_000_000;
  const step = stepAt(now);
  for (const d of [-1, 0, 1]) assert.equal(matchTotp(secret, totpCode(secret, step + d), { now }), step + d);
  assert.equal(matchTotp(secret, totpCode(secret, step + 5), { now }), null);
  const c = totpCode(secret, step);
  assert.equal(matchTotp(secret, `${c.slice(0, 3)} ${c.slice(3)}`, { now }), step);
  for (const bad of ['', '12345', '1234567', 'abcdef', null]) assert.equal(matchTotp(secret, bad, { now }), null);
  assert.match(otpauthUri(secret, 'rawen'), new RegExp(`^otpauth://totp/Nova%20Signal%20Desk:rawen\\?secret=${secret}&issuer=`));
});

test('tweestapsverificatie: verlopen instelling, eenmalige codes en herstelcodes', async () => {
  const ctx = makeContext();
  const id = ctx.usersRepo.create('rawen', await hashPassword(PASSWORD, 4));
  let t = 1_800_000_000_000;
  const tf = createTwoFactor({ usersRepo: ctx.usersRepo, box: ctx.secretBox, now: () => t });
  const { secret } = tf.start(id);
  assert.equal(tf.status(id).enabled, false, 'pas actief na de eerste juiste code');
  assert.match(tf.confirm(id, '000000' === totpCode(secret, stepAt(t)) ? '111111' : '000000').error, /klopt niet/);
  t += 11 * 60_000;
  assert.match(tf.confirm(id, totpCode(secret, stepAt(t))).error, /verlopen/);
  const again = tf.start(id);
  const { recoveryCodes } = tf.confirm(id, totpCode(again.secret, stepAt(t)));
  assert.equal(recoveryCodes.length, 10);
  assert.equal(new Set(recoveryCodes).size, 10);
  assert.equal(tf.verify(id, totpCode(again.secret, stepAt(t))), null, 'de code van het instellen is al gebruikt');
  t += 30_000;
  const code = totpCode(again.secret, stepAt(t));
  assert.equal(tf.verify(id, code), 'totp');
  assert.equal(tf.verify(id, code), null, 'een code werkt maar één keer');
  assert.equal(tf.verify(id, recoveryCodes[0].toUpperCase().replace('-', ' ')), 'recovery');
  assert.equal(tf.verify(id, recoveryCodes[0]), null);
  assert.equal(tf.status(id).recoveryCodesLeft, 9);
  const stored = ctx.db.prepare('SELECT code_hash FROM recovery_codes').pluck().all();
  assert.ok(stored.every((h) => /^[0-9a-f]{64}$/.test(h)), 'enkel hashes in de database');
  tf.disable(id);
  assert.deepEqual(tf.status(id), { enabled: false, readable: true, since: null, recoveryCodesLeft: 0 });
});

// ── Webserver ──

async function start(env = {}) {
  const ctx = makeContext({ env });
  ctx.usersRepo.create('rawen', await hashPassword(PASSWORD, 4));
  const server = createApp(ctx).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (method, path, { session, body, headers = {} } = {}) =>
    fetch(base + path, {
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(session ? { cookie: session.cookie, 'X-CSRF-Token': session.csrfToken } : {}),
        ...headers,
      },
      body: typeof body === 'string' ? body : body && JSON.stringify(body),
    });
  const login = async (extra = {}, headers = {}) => {
    const res = await call('POST', '/api/auth/login', { body: { username: 'rawen', password: PASSWORD, ...extra }, headers });
    const data = await res.json();
    return { status: res.status, ...data, cookie: res.headers.get('set-cookie')?.split(';')[0], setCookie: res.headers.get('set-cookie') };
  };
  return { ctx, server, call, login };
}

let app;
before(async () => {
  app = await start();
});
after(() => app.server.close());

test('loginlimiet houdt ook bij 60 gelijktijdige pogingen', async () => {
  const a = await start();
  const res = await Promise.all(
    Array.from({ length: 60 }, (_, i) => a.call('POST', '/api/auth/login', { body: { username: 'rawen', password: `gok-${i}` } }).then((r) => r.status)),
  );
  assert.equal(res.filter((s) => s === 401).length, 5, 'maar 5 wachtwoorden echt getest');
  assert.equal(res.filter((s) => s === 429).length, 55);
  assert.equal((await a.login()).status, 429);
  a.server.close();
});

test('een vreemd adres kan je niet buitensluiten; een gespreide aanval stopt wel', async () => {
  const a = await start({ TRUST_PROXY: '1' });
  const from = (ip) => ({ 'X-Forwarded-For': ip });
  for (let i = 0; i < 8; i++) await a.login({ password: 'fout' }, from('203.0.113.1'));
  assert.equal((await a.login({ password: 'fout' }, from('203.0.113.1'))).status, 429);
  assert.equal((await a.login({}, from('198.51.100.7'))).status, 200, 'jij komt er nog in');
  // Mijn geslaagde login wist de teller van de aanvaller niet.
  assert.equal((await a.login({}, from('203.0.113.1'))).status, 429);
  for (let n = 2; n <= 10; n++) for (let i = 0; i < 5; i++) await a.login({ password: 'fout' }, from(`203.0.113.${n}`));
  assert.equal((await a.login({ password: 'fout' }, from('203.0.113.99'))).status, 429, '50 pogingen op één naam: dicht');
  a.server.close();
});

test('geslaagde logins tellen niet mee voor de limiet', async () => {
  const a = await start();
  for (let i = 0; i < 12; i++) assert.equal((await a.login()).status, 200);
  a.server.close();
});

test('sessie: maximale levensduur, ook bij dagelijks gebruik', async () => {
  const s = await app.login();
  assert.match(s.setCookie, /Max-Age=604800/);
  const get = () => app.call('GET', '/api/agents', { session: s });
  assert.equal((await get()).status, 200);
  app.ctx.db.prepare('UPDATE sessions SET created_at = ?, expires_at = ?').run(Date.now() - 31 * DAY, Date.now() + DAY);
  assert.equal((await get()).status, 401);
  const near = await app.login();
  app.ctx.db.prepare('UPDATE sessions SET created_at = ?, last_seen_at = 0').run(Date.now() - 29.5 * DAY);
  const res = await app.call('GET', '/api/agents', { session: near });
  assert.equal(res.status, 200);
  const maxAge = Number(res.headers.get('set-cookie').match(/Max-Age=(\d+)/)[1]);
  assert.ok(maxAge <= 0.5 * 86400 + 5, `cookie leeft niet langer dan de sessie mag (${maxAge})`);
});

test('grote inhoud wordt alleen ingelezen voor wie ingelogd is', async () => {
  const big = JSON.stringify({ message: 'x'.repeat(200_000) });
  const anon = await app.call('POST', '/api/chat', { body: big, headers: { cookie: 'nova_sid=verzonnen' } });
  assert.equal(anon.status, 413);
  const s = await app.login();
  const own = await app.call('POST', '/api/chat', { session: s, body: big });
  assert.equal(own.status, 400, 'ingelogd: wel ingelezen, dan afgekeurd door de validatie');
});

test('volledige stroom: instellen, inloggen met code, herstelcode, andere sessies, uitzetten', async () => {
  const a = await start({ LOGIN_MAX_ATTEMPTS: '50' });
  const s = await a.login();
  const other = await a.login();
  const post = (path, body, session = s) => a.call('POST', `/api/security${path}`, { session, body });
  const status = async (session = s) => (await a.call('GET', '/api/security', { session })).json();
  assert.equal((await a.call('GET', '/api/security')).status, 401);
  assert.equal((await a.call('POST', '/api/security/2fa/start', { body: { password: PASSWORD }, headers: { cookie: s.cookie } })).status, 403, 'CSRF verplicht');
  assert.equal((await status()).sessions.length, 2);
  assert.equal((await status()).sessions.filter((x) => x.current).length, 1);

  const wrong = await post('/2fa/start', { password: 'fout' });
  assert.equal(wrong.status, 400, 'geen 401: je blijft ingelogd');
  const { secret, uri } = await (await post('/2fa/start', { password: PASSWORD })).json();
  assert.ok(uri.includes(secret));
  assert.equal((await post('/2fa/confirm', { code: 'abc' })).status, 400);
  const confirmed = await (await post('/2fa/confirm', { code: totpCode(secret, stepAt(Date.now())) })).json();
  assert.equal(confirmed.recoveryCodes.length, 10);
  assert.equal(confirmed.otherSessionsEnded, 1);
  assert.equal((await a.call('GET', '/api/agents', { session: other })).status, 401);
  assert.ok(!JSON.stringify(await status()).includes(secret), 'de sleutel komt nooit meer terug');

  // Inloggen: eerst wachtwoord, dan code. Een onjuist wachtwoord verraadt niet dat er een tweede stap is.
  const noCode = await a.login();
  assert.equal(noCode.status, 401);
  assert.equal(noCode.totpRequired, true);
  assert.equal(noCode.cookie, undefined);
  const badPw = await a.login({ password: 'fout', code: '123456' });
  assert.equal(badPw.totpRequired, undefined);
  assert.equal((await a.login({ code: '000000' })).status, 401);
  const next = totpCode(secret, stepAt(Date.now()) + 1);
  const ok = await a.login({ code: next });
  assert.equal(ok.status, 200);
  assert.equal((await a.login({ code: next })).status, 401, 'dezelfde code niet twee keer');
  const [r1, r2] = confirmed.recoveryCodes;
  const both = await Promise.all([a.login({ code: r1 }), a.login({ code: r1 })]);
  assert.deepEqual(both.map((x) => x.status).sort(), [200, 401], 'herstelcode: ook gelijktijdig maar één keer');

  // Wijzigen vraagt wachtwoord én code.
  assert.equal((await post('/2fa/disable', { password: PASSWORD, code: '000000' })).status, 400);
  assert.equal((await post('/2fa/disable', { password: 'fout', code: r2 })).status, 400);
  assert.equal((await status()).twoFactor.recoveryCodesLeft, 9, 'bij een fout wachtwoord wordt de code niet verbruikt');
  const renewed = await (await post('/2fa/recovery', { password: PASSWORD, code: r2 })).json();
  assert.equal(renewed.recoveryCodes.length, 10);
  assert.equal((await a.login({ code: confirmed.recoveryCodes[2] })).status, 401, 'oude codes vervallen');
  assert.equal((await post('/sessions/end-others')).status, 200);
  assert.equal((await status()).sessions.length, 1);
  assert.equal((await post('/2fa/disable', { password: PASSWORD, code: renewed.recoveryCodes[0] })).status, 200);
  assert.equal((await a.login()).status, 200);
  a.server.close();
});

test('met 2FA blijft raden van de code begrensd', async () => {
  const a = await start();
  const id = a.ctx.usersRepo.findByUsername('rawen').id;
  const { secret } = a.ctx.twoFactor.start(id);
  a.ctx.twoFactor.confirm(id, totpCode(secret, stepAt(Date.now())));
  const res = await Promise.all(Array.from({ length: 20 }, (_, i) => a.login({ code: String(100000 + i) })));
  assert.ok(res.filter((r) => r.status === 429).length >= 15);
  // Alleen het wachtwoord invullen (stap 1) telt niet als mislukte poging.
  a.ctx.db.prepare('DELETE FROM login_attempts').run();
  for (let i = 0; i < 12; i++) assert.equal((await a.login()).totpRequired, true);
  a.server.close();
});

test('herbevestiging met het wachtwoord heeft dezelfde limiet', async () => {
  const a = await start();
  const s = await a.login();
  const codes = [];
  for (let i = 0; i < 7; i++) codes.push((await a.call('POST', '/api/security/2fa/start', { session: s, body: { password: 'fout' } })).status);
  assert.deepEqual(codes, [400, 400, 400, 400, 400, 429, 429]);
  a.server.close();
});

test('wachtwoord: niet langer dan bcrypt kan controleren', () => {
  assert.equal(checkPasswordStrength('abcdefghij'.repeat(7) + 'ab'), null);
  assert.match(checkPasswordStrength('abcdefghij'.repeat(8)), /te lang/);
  assert.match(checkPasswordStrength('é-abcdefg'.repeat(7) + 'ééééé'), /te lang/);
});

test('noodgeval: het script zet 2FA uit zonder het wachtwoord te wijzigen', async () => {
  const os = await import('node:os');
  const path = await import('node:path');
  const { openDatabase, migrate } = await import('../src/db/index.js');
  const { createUsersRepo } = await import('../src/db/repos/users.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-2fa-'));
  const db = openDatabase(path.join(dir, 'nova.db'));
  migrate(db);
  const users = createUsersRepo(db);
  const id = users.create('rawen', 'hash-blijft');
  users.enableTotp(id, generateSecret(), 1, Date.now());
  db.close();
  const out = execFileSync(process.execPath, ['scripts/create-user.js', 'rawen', '--zonder-2fa'], { env: { ...process.env, DATA_DIR: dir }, encoding: 'utf8' });
  assert.match(out, /uitgeschakeld/);
  const check = openDatabase(path.join(dir, 'nova.db'));
  const u = createUsersRepo(check).findByUsername('rawen');
  assert.equal(u.totp_secret, null);
  assert.equal(u.password_hash, 'hash-blijft');
  check.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

// ── Versleutelde 2FA-sleutel en herbevestiging voor back-ups ──

test('secretBox: versleuteld, gebonden aan de plek, sleutelbestand wordt pas bij gebruik gemaakt', async () => {
  const os = await import('node:os');
  const path = await import('node:path');
  const { createSecretBox } = await import('../src/auth/secretBox.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-key-'));
  const keyFile = path.join(dir, 'secret.key');
  const box = createSecretBox({ keyFile });
  assert.equal(box.open('v1:AAAA', 'totp:1'), null);
  assert.equal(fs.existsSync(keyFile), false, 'lezen maakt geen nieuwe sleutel');
  const sealed = box.seal('GEHEIMESLEUTEL', 'totp:1');
  assert.match(sealed, /^v1:/);
  assert.ok(!sealed.includes('GEHEIM'));
  assert.notEqual(box.seal('GEHEIMESLEUTEL', 'totp:1'), sealed, 'elke keer een andere IV');
  assert.equal(Buffer.from(fs.readFileSync(keyFile, 'utf8'), 'base64').length, 32);
  assert.equal(createSecretBox({ keyFile }).open(sealed, 'totp:1'), 'GEHEIMESLEUTEL', 'na een herstart leesbaar');
  assert.equal(box.open(sealed, 'totp:2'), null, 'niet te verplaatsen naar een andere gebruiker');
  assert.equal(box.open(`${sealed.slice(0, -4)}AAA=`, 'totp:1'), null, 'aangepast = geweigerd');
  assert.equal(createSecretBox({ keyFile, key: Buffer.alloc(32, 9) }).open(sealed, 'totp:1'), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('2FA-sleutel staat versleuteld; zonder sleutelbestand werken enkel de herstelcodes', async () => {
  const { createSecretBox } = await import('../src/auth/secretBox.js');
  const ctx = makeContext();
  const id = ctx.usersRepo.create('rawen', await hashPassword(PASSWORD, 4));
  const { secret } = ctx.twoFactor.start(id);
  const pending = ctx.usersRepo.findById(id).totp_pending_secret;
  assert.ok(pending.startsWith('v1:') && !pending.includes(secret));
  const { recoveryCodes } = ctx.twoFactor.confirm(id, totpCode(secret, stepAt(Date.now())));
  const stored = ctx.usersRepo.findById(id).totp_secret;
  assert.ok(stored.startsWith('v1:') && !stored.includes(secret));
  assert.equal(ctx.twoFactor.status(id).readable, true);

  // Zelfde database, andere sleutel (bv. back-up teruggezet op een nieuwe server).
  const lost = createTwoFactor({ usersRepo: ctx.usersRepo, box: createSecretBox({ keyFile: 'n.v.t.', key: Buffer.alloc(32, 1) }) });
  assert.equal(lost.status(id).readable, false);
  assert.equal(lost.status(id).enabled, true, 'niet stilzwijgend uitgeschakeld');
  assert.equal(lost.verify(id, totpCode(secret, stepAt(Date.now()) + 1)), null);
  assert.equal(lost.verify(id, recoveryCodes[0]), 'recovery');
});

test('een leesbare sleutel van eerder wordt bij de start versleuteld en verdwijnt uit het databasebestand', async () => {
  const os = await import('node:os');
  const path = await import('node:path');
  const { openDatabase, migrate } = await import('../src/db/index.js');
  const { createContext } = await import('../src/context.js');
  const { loadConfigFiles } = await import('../src/config/files.js');
  const { silentLogger } = await import('../src/core/logger.js');
  const { testEnv } = await import('./helpers.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-plain-'));
  const file = path.join(dir, 'nova.db');
  const secret = generateSecret();
  const db = openDatabase(file);
  migrate(db);
  const id = Number(db.prepare("INSERT INTO users (username, password_hash, created_at, updated_at) VALUES ('rawen', 'x', 0, 0)").run().lastInsertRowid);
  db.prepare('UPDATE users SET totp_secret = ? WHERE id = ?').run(secret, id);
  const ctx = createContext({ env: testEnv({ DATA_DIR: dir }), config: loadConfigFiles(), db, agents: [], log: silentLogger });
  assert.ok(ctx.usersRepo.findById(id).totp_secret.startsWith('v1:'));
  assert.equal(ctx.twoFactor.verify(id, totpCode(secret, stepAt(Date.now()))), 'totp');
  db.pragma('wal_checkpoint(TRUNCATE)');
  db.close();
  assert.ok(fs.existsSync(path.join(dir, 'secret.key')));
  assert.equal(fs.readFileSync(file).includes(secret), false, 'ook niet in vrije ruimte van het bestand');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('back-up downloaden en terugzetten vraagt met 2FA ook de code', async () => {
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-bk-'));
  const a = await start({ DATA_DIR: dir, BACKUP_DIR: path.join(dir, 'backups') });
  const s = await a.login();
  const id = a.ctx.usersRepo.findByUsername('rawen').id;
  const { secret } = a.ctx.twoFactor.start(id);
  const { recoveryCodes } = a.ctx.twoFactor.confirm(id, totpCode(secret, stepAt(Date.now())));
  const made = await (await a.call('POST', '/api/backups', { session: s, body: {} })).json();
  assert.equal((await (await a.call('GET', '/api/backups', { session: s })).json()).needsCode, true);
  const file = fs.readFileSync(path.join(dir, 'backups', made.name));
  assert.equal(file.includes(secret), false, 'de sleutel staat niet leesbaar in de back-up');
  const ask = (action, body) => a.call('POST', `/api/backups/${made.name}/${action}`, { session: s, body });
  const noCode = await ask('download', { password: PASSWORD });
  assert.equal(noCode.status, 400);
  assert.match((await noCode.json()).error, /code/);
  assert.equal((await ask('download', { password: PASSWORD, code: '000000' })).status, 400);
  assert.equal((await ask('download', { password: 'fout', code: recoveryCodes[0] })).status, 400);
  assert.equal(a.ctx.twoFactor.status(id).recoveryCodesLeft, 10, 'fout wachtwoord verbruikt geen code');
  assert.equal((await ask('restore', { confirm: made.name, password: PASSWORD })).status, 400);
  const next = totpCode(secret, stepAt(Date.now()) + 1);
  assert.equal((await ask('download', { password: PASSWORD, code: next })).status, 200);
  assert.equal((await ask('download', { password: PASSWORD, code: next })).status, 400, 'code niet twee keer');
  for (let i = 0; i < 8; i++) await ask('download', { password: 'fout', code: '000000' });
  assert.equal((await ask('download', { password: PASSWORD, code: recoveryCodes[1] })).status, 429, 'ook hier begrensd');
  a.server.close();
});

// ── Vaste eisen uit de opdracht ──

test('docker-compose: Ollama zonder poorten, app enkel op 127.0.0.1 zonder extra rechten', () => {
  const { services } = YAML.parse(fs.readFileSync('docker-compose.yml', 'utf8'));
  assert.equal(services.ollama.ports, undefined);
  assert.equal(services.ollama.network_mode, undefined);
  assert.equal(services.litestream.ports, undefined);
  assert.ok(services.app.ports.every((p) => p.startsWith('127.0.0.1:')));
  assert.equal(services.app.read_only, true);
  assert.deepEqual(services.app.cap_drop, ['ALL']);
  assert.ok(services.app.security_opt.includes('no-new-privileges:true'));
  assert.match(fs.readFileSync('Dockerfile', 'utf8'), /^USER node$/m);
});

test('geheimen en gegevens staan niet in git', () => {
  const ignore = fs.readFileSync('.gitignore', 'utf8').split(/\r?\n/);
  for (const line of ['.env', '.env.*', 'data/', 'backups/', '*.db', 'secret.key']) assert.ok(ignore.includes(line), line);
  // In het voorbeeldbestand zijn alle sleutels en wachtwoorden leeg.
  for (const line of fs.readFileSync('.env.example', 'utf8').split(/\r?\n/)) {
    const m = line.match(/^(\w*(?:TOKEN|SECRET|PASSWORD|API_KEY|CLIENT_ID)\w*)=(.*)$/);
    if (m) assert.equal(m[2].trim(), '', `${m[1]} moet leeg zijn`);
  }
});
