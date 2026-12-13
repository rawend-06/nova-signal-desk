// Fase B: back-ups (snapshot, controle, retentie, automatisch herstel, terugzetten en de API).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import Database from 'better-sqlite3';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/auth/password.js';
import { openDatabase, migrate } from '../src/db/index.js';
import { createUsersRepo } from '../src/db/repos/users.js';
import { SNAPSHOT, isoWeek, listBackups, newName, parseName, planRetention, verifyBackup } from '../src/backup/files.js';
import { createSnapshot } from '../src/backup/snapshot.js';
import { openWithRecovery, pendingRestore, stageRestore } from '../src/backup/restore.js';
import { BACKUP_TASK, createBackupService } from '../src/backup/service.js';
import { silentLogger } from '../src/core/logger.js';
import { makeContext } from './helpers.js';

const TZ = 'Europe/Brussels';
const HOUR = 3_600_000;

/** Tijdelijke datamap met een gemigreerde database; wordt na de test verwijderd. */
function sandbox(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-backup-'));
  const open = [];
  t.after(() => {
    for (const db of open) if (db.open) db.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const s = { root, dbFile: path.join(root, 'nova.db'), dir: path.join(root, 'backups') };
  s.track = (db) => (open.push(db), db);
  s.create = () => {
    const db = s.track(openDatabase(s.dbFile));
    migrate(db);
    db.exec('CREATE TABLE IF NOT EXISTS probe (v TEXT)');
    return db;
  };
  s.recover = async (over = {}) => {
    const res = await openWithRecovery({ dbFile: s.dbFile, backupDir: s.dir, log: silentLogger, timezone: TZ, ...over });
    s.track(res.db);
    return res;
  };
  return s;
}
const put = (db, v) => db.prepare('INSERT INTO probe (v) VALUES (?)').run(v);
const values = (db) => db.prepare('SELECT v FROM probe ORDER BY rowid').pluck().all();
const garbage = (file) => fs.writeFileSync(file, Buffer.alloc(8192, 'dit is geen database '));

// ── Namen en retentie ──

test('namen: datum en tijd in de tijdzone van de app, uniek, en enkel geldige namen worden herkend', (t) => {
  const s = sandbox(t);
  fs.mkdirSync(s.dir);
  const ts = Date.UTC(2026, 10, 30, 23, 30, 0); // 00:30 de volgende dag in Brussel
  const name = newName(s.dir, SNAPSHOT, ts, TZ);
  assert.equal(name, 'nova-2026-12-01_003000.db');
  fs.writeFileSync(path.join(s.dir, name), '');
  assert.equal(newName(s.dir, SNAPSHOT, ts, TZ), 'nova-2026-12-01_003000-2.db');
  for (const bad of ['nova.db', '../nova-2026-12-01_003000.db', 'nova-2026-12-01_003000.db.tmp', 'andere-2026-12-01_003000.db', 'x/nova-2026-12-01_003000.db']) {
    assert.equal(parseName(bad), null, bad);
  }
  assert.equal(isoWeek('2026-11-30'), '2026-W49');
  assert.equal(isoWeek('2027-01-03'), '2026-W53', 'begin januari kan nog bij het vorige jaar horen');
});

test('retentie: 7 dagelijkse + 4 wekelijkse + 3 veiligheidskopieën; de rest mag weg', () => {
  const files = [];
  for (let i = 0; i < 60; i++) {
    const day = new Date(Date.UTC(2026, 10, 30) - i * 864e5).toISOString().slice(0, 10);
    files.push(parseName(`nova-${day}_040000.db`));
  }
  files.push(parseName('nova-2026-11-30_030000.db')); // tweede (oudere) back-up op dezelfde dag
  for (let i = 1; i <= 5; i++) files.push(parseName(`voor-herstel-2026-10-0${i}_120000.db`));

  const { keep, remove } = planRetention(files);
  const byType = (type) => [...keep].filter(([, v]) => v === type).map(([k]) => k);
  assert.deepEqual(byType('dagelijks'), [30, 29, 28, 27, 26, 25, 24].map((d) => `nova-2026-11-${d}_040000.db`));
  // Daarvoor: de nieuwste (zondag) van elk van de 4 weken die de dagelijkse reeks niet raakt.
  assert.deepEqual(byType('wekelijks'), ['11-22', '11-15', '11-08', '11-01'].map((d) => `nova-2026-${d}_040000.db`));
  assert.deepEqual(byType('veiligheidskopie'), [5, 4, 3].map((d) => `voor-herstel-2026-10-0${d}_120000.db`));
  assert.ok(remove.includes('nova-2026-11-30_030000.db'));
  assert.equal(keep.size + remove.length, files.length);
});

test('retentie over de tijd: na 60 nachten blijven er hooguit 11 snapshots, met minstens 4 weken geschiedenis', () => {
  let files = [];
  for (let i = 0; i < 60; i++) {
    const day = new Date(Date.UTC(2026, 8, 1) + i * 864e5).toISOString().slice(0, 10);
    files.push(parseName(`nova-${day}_040000.db`));
    const { remove } = planRetention(files);
    files = files.filter((f) => !remove.includes(f.name));
  }
  assert.ok(files.length <= 11, `${files.length} bestanden`);
  const days = files.map((f) => f.day).sort();
  const spanDays = (Date.parse(days.at(-1)) - Date.parse(days[0])) / 864e5;
  assert.ok(spanDays >= 28, `slechts ${spanDays} dagen geschiedenis`);
});

// ── Snapshot ──

test('snapshot: bevat ook wat nog in de WAL zit, is één bestand en slaagt voor integrity_check', async (t) => {
  const s = sandbox(t);
  const db = s.create();
  put(db, 'een');
  const snap = await createSnapshot(db, s.dir, { timezone: TZ });
  assert.deepEqual(fs.readdirSync(s.dir), [snap.name], 'geen -wal, -shm of tijdelijke bestanden');
  assert.deepEqual(verifyBackup(snap.file), { ok: true });
  const copy = new Database(snap.file, { readonly: true });
  assert.deepEqual(values(copy), ['een']);
  copy.close();
});

test('controle: een stuk bestand of een vreemde database is geen geldige back-up', (t) => {
  const s = sandbox(t);
  fs.mkdirSync(s.dir);
  const bad = path.join(s.dir, 'nova-2026-01-01_040000.db');
  garbage(bad);
  assert.equal(verifyBackup(bad).ok, false);
  const other = path.join(s.dir, 'nova-2026-01-02_040000.db');
  const o = new Database(other);
  o.exec('CREATE TABLE iets (a)');
  o.close();
  assert.match(verifyBackup(other).error, /geen Nova-database/);
  assert.equal(verifyBackup(path.join(s.dir, 'bestaat-niet.db')).ok, false);
});

// ── Dienst ──

function serviceFor(s, db, over = {}) {
  const sent = [];
  const beats = [];
  const service = createBackupService({
    db,
    dbFile: s.dbFile,
    dir: s.dir,
    timezone: TZ,
    notifier: { notify: async (m) => (sent.push(m), 'sent') },
    heartbeatsRepo: { ok: (task) => beats.push(['ok', task]), fail: (task, e) => beats.push(['fail', task, e]) },
    log: silentLogger,
    ...over,
  });
  return { service, sent, beats };
}

test('dienst: maakt een back-up, ruimt oude op en haalt alleen in als de laatste te oud is', async (t) => {
  const s = sandbox(t);
  const db = s.create();
  fs.mkdirSync(s.dir);
  for (let d = 1; d <= 20; d++) fs.writeFileSync(path.join(s.dir, `nova-2026-01-${String(d).padStart(2, '0')}_040000.db`), 'oud');
  const { service, beats } = serviceFor(s, db);
  const res = await service.runNow();
  assert.ok(res.removed.length > 0);
  assert.ok(listBackups(s.dir).length <= 11);
  assert.ok(listBackups(s.dir).some((f) => f.name === res.name));
  assert.deepEqual(beats, [['ok', BACKUP_TASK]]);
  assert.equal(await service.catchUp(), null, 'recente back-up: niets inhalen');
  const later = serviceFor(s, db, { now: () => Date.now() + 27 * HOUR });
  assert.ok(await later.service.catchUp(), 'ouder dan 26 uur: alsnog maken');
});

test('dienst: een handmatige back-up verdringt de kopie van vannacht niet', async (t) => {
  const s = sandbox(t);
  const { service } = serviceFor(s, s.create());
  const first = await service.runNow();
  const second = await service.runNow();
  assert.deepEqual(second.removed, []);
  assert.deepEqual(listBackups(s.dir).map((f) => f.name), [second.name, first.name]);
  // Twee dagen later blijft alleen de nieuwste van die dag over.
  const later = serviceFor(s, s.create(), { now: () => Date.now() + 48 * HOUR });
  assert.deepEqual((await later.service.runNow()).removed, [first.name]);
});

test('dienst: een mislukte back-up wordt gemeld, laat niets achter en verwijdert geen oude back-ups', async (t) => {
  const s = sandbox(t);
  const db = s.create();
  fs.mkdirSync(s.dir);
  for (let d = 1; d <= 20; d++) fs.writeFileSync(path.join(s.dir, `nova-2026-01-${String(d).padStart(2, '0')}_040000.db`), 'oud');
  const broken = { backup: async () => { throw new Error('disk I/O error'); } };
  const { service, sent, beats } = serviceFor(s, broken);
  await assert.rejects(() => service.runNow(), /disk I\/O error/);
  assert.equal(fs.readdirSync(s.dir).length, 20);
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /Back-up mislukt/);
  assert.equal(sent[0].kind, 'backup');
  assert.ok(sent[0].cooldownMs > 0);
  assert.deepEqual(beats[0].slice(0, 2), ['fail', BACKUP_TASK]);
  db.close();
});

test('dienst: fileFor geeft nooit een pad buiten de back-upmap', async (t) => {
  const s = sandbox(t);
  const { service } = serviceFor(s, s.create());
  const { name } = await service.runNow();
  assert.ok(service.fileFor(name).endsWith(name));
  for (const bad of ['../nova.db', `..\\${name}`, `${name}/..`, 'nova.db', 'nova-2000-01-01_000000.db']) assert.equal(service.fileFor(bad), null, bad);
});

// ── Automatisch herstel ──

test('opstarten: een gezonde database blijft gewoon staan; een eerste installatie start leeg', async (t) => {
  const s = sandbox(t);
  const first = await s.recover();
  assert.deepEqual(first.events, []);
  first.db.close();
  const db = s.create();
  put(db, 'blijft');
  db.close();
  const again = await s.recover();
  assert.deepEqual(again.events, []);
  assert.deepEqual(values(again.db), ['blijft']);
});

test('opstarten: corrupte database → nieuwste GELDIGE back-up; het stukke bestand wordt bewaard', async (t) => {
  const s = sandbox(t);
  const db = s.create();
  put(db, 'oud');
  await createSnapshot(db, s.dir, { timezone: TZ, now: Date.UTC(2026, 0, 1, 3) });
  put(db, 'nieuw');
  db.prepare("INSERT INTO monitor_state (key, bad_since) VALUES ('ollama', 1)").run();
  const good = await createSnapshot(db, s.dir, { timezone: TZ, now: Date.UTC(2026, 0, 2, 3) });
  db.close();
  garbage(path.join(s.dir, 'nova-2026-01-03_040000.db')); // de allernieuwste is ook stuk
  garbage(s.dbFile);

  const res = await s.recover();
  assert.equal(res.events.length, 1);
  assert.equal(res.events[0].type, 'auto');
  assert.equal(res.events[0].backup, good.name);
  assert.deepEqual(values(res.db), ['oud', 'nieuw']);
  assert.equal(res.db.prepare('SELECT COUNT(*) FROM monitor_state').pluck().get(), 0);
  assert.ok(fs.existsSync(path.join(res.events[0].corruptDir, 'nova.db')), 'niets weggegooid');
});

test('opstarten: verdwenen of leeg databasebestand met back-ups → herstellen in plaats van leeg beginnen', async (t) => {
  for (const mode of ['weg', 'leeg']) {
    const s = sandbox(t);
    const db = s.create();
    put(db, mode);
    await createSnapshot(db, s.dir, { timezone: TZ });
    db.close();
    if (mode === 'weg') fs.rmSync(s.dbFile);
    else fs.writeFileSync(s.dbFile, '');
    const res = await s.recover();
    assert.equal(res.events[0]?.type, 'auto', mode);
    assert.deepEqual(values(res.db), [mode]);
  }
});

test('opstarten: corrupt zonder geldige back-up → duidelijke fout en het bestand blijft onaangeroerd', async (t) => {
  const s = sandbox(t);
  garbage(s.dbFile);
  const before = fs.readFileSync(s.dbFile);
  await assert.rejects(() => s.recover(), /geen geldige back-up/);
  assert.deepEqual(fs.readFileSync(s.dbFile), before);
});

test('opstarten: een andere fout dan corruptie (bv. pad is een map) leidt nooit tot herstel', async (t) => {
  const s = sandbox(t);
  const db = s.create();
  await createSnapshot(db, s.dir, { timezone: TZ });
  db.close();
  fs.rmSync(s.dbFile);
  fs.mkdirSync(s.dbFile);
  fs.writeFileSync(path.join(s.dbFile, 'x'), 'x');
  await assert.rejects(() => s.recover());
  assert.ok(fs.statSync(s.dbFile).isDirectory());
  assert.ok(!fs.existsSync(path.join(s.root, 'corrupt')));
});

// ── Terugzetten ──

test('terugzetten: bij de volgende start, met veiligheidskopie van de huidige gegevens en zonder oude sessies', async (t) => {
  const s = sandbox(t);
  const db = s.create();
  createUsersRepo(db).create('ik', 'x');
  db.prepare("INSERT INTO sessions (id_hash, user_id, csrf_token, created_at, expires_at, last_seen_at) VALUES ('h', 1, 'c', 1, 9e15, 1)").run();
  put(db, 'toen');
  const snap = await createSnapshot(db, s.dir, { timezone: TZ, now: Date.UTC(2026, 0, 1, 3) });
  put(db, 'nu');
  stageRestore({ dbFile: s.dbFile, backupDir: s.dir, name: snap.name });
  assert.deepEqual(values(db), ['toen', 'nu'], 'klaarzetten verandert nog niets');
  db.close();

  const res = await s.recover();
  assert.equal(res.events[0].type, 'restored');
  assert.deepEqual(values(res.db), ['toen']);
  assert.equal(res.db.prepare('SELECT COUNT(*) FROM sessions').pluck().get(), 0);
  assert.equal(pendingRestore(s.dbFile), null);
  const safety = new Database(path.join(s.dir, res.events[0].safetyCopy), { readonly: true });
  assert.deepEqual(values(safety), ['toen', 'nu']);
  safety.close();
  const copy = new Database(path.join(s.dir, snap.name), { readonly: true });
  assert.equal(copy.prepare('SELECT COUNT(*) FROM sessions').pluck().get(), 1, 'de back-up zelf blijft ongewijzigd');
  copy.close();
});

test('terugzetten: is de back-up intussen stuk, dan blijft de huidige database en wordt het niet eindeloos herhaald', async (t) => {
  const s = sandbox(t);
  const db = s.create();
  const snap = await createSnapshot(db, s.dir, { timezone: TZ });
  put(db, 'huidig');
  db.close();
  stageRestore({ dbFile: s.dbFile, backupDir: s.dir, name: snap.name });
  garbage(path.join(s.dir, snap.name));
  const res = await s.recover();
  assert.equal(res.events[0].type, 'restore_failed');
  assert.deepEqual(values(res.db), ['huidig']);
  assert.equal(pendingRestore(s.dbFile), null);
});

test('terugzetten: ook als de huidige database corrupt is', async (t) => {
  const s = sandbox(t);
  const db = s.create();
  put(db, 'goed');
  const snap = await createSnapshot(db, s.dir, { timezone: TZ });
  db.close();
  stageRestore({ dbFile: s.dbFile, backupDir: s.dir, name: snap.name });
  garbage(s.dbFile);
  const res = await s.recover();
  assert.deepEqual(res.events.map((e) => e.type), ['restored']);
  assert.ok(res.events[0].corruptDir);
  assert.deepEqual(values(res.db), ['goed']);
});

test('terugzetten: ongeldige of onbestaande namen worden geweigerd', (t) => {
  const s = sandbox(t);
  for (const name of ['../x.db', 'nova.db', 'nova-2000-01-01_000000.db']) {
    assert.throws(() => stageRestore({ dbFile: s.dbFile, backupDir: s.dir, name }), /Ongeldige|bestaat niet/);
  }
  assert.equal(pendingRestore(s.dbFile), null);
});

test('scripts/restore.js: toont de back-ups en zet de nieuwste klaar', async (t) => {
  const s = sandbox(t);
  const db = s.create();
  const snap = await createSnapshot(db, s.dir, { timezone: TZ });
  db.close();
  const run = (...args) =>
    execFileSync(process.execPath, ['scripts/restore.js', ...args], { env: { ...process.env, DATA_DIR: s.root, BACKUP_DIR: s.dir }, encoding: 'utf8', stdio: 'pipe' });
  assert.ok(run().includes(snap.name));
  assert.match(run('--latest'), /Klaargezet/);
  assert.equal(pendingRestore(s.dbFile).name, snap.name);
  assert.throws(() => run('nova-2000-01-01_000000.db'));
});

// ── API ──

test('/api/backups: login, CSRF en wachtwoord vereist; maken, downloaden en terugzetten (met herstart)', async (t) => {
  const s = sandbox(t);
  const ctx = makeContext({ env: { DATA_DIR: s.root } });
  ctx.usersRepo.create('tester', await hashPassword('een-heel-lang-testwachtwoord', 4));
  let restarts = 0;
  const server = createApp(ctx).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  ctx.requestRestart = () => restarts++; // pas na createApp, net zoals in server.js
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api`;

  assert.equal((await fetch(`${base}/backups`)).status, 401);
  assert.equal((await fetch(`${base}/backups/download/verzonnen`)).status, 401);

  const login = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'tester', password: 'een-heel-lang-testwachtwoord' }),
  });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const { csrfToken } = await login.json();
  const get = (p) => fetch(`${base}${p}`, { headers: { cookie } });
  const post = (p, body, csrf = csrfToken) =>
    fetch(`${base}${p}`, { method: 'POST', headers: { cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: JSON.stringify(body) });

  assert.equal((await post('/backups', {}, 'fout')).status, 403);
  const made = await (await post('/backups', {})).json();
  assert.equal(made.ok, true);
  const list = await (await get('/backups')).json();
  assert.equal(list.files[0].name, made.name);
  assert.equal(list.files[0].retention, 'dagelijks');
  assert.equal(list.canRestart, true);

  const password = 'een-heel-lang-testwachtwoord';
  assert.equal((await get(`/backups/${made.name}/download`)).status, 404, 'geen rechtstreekse download meer');
  assert.equal((await post(`/backups/${made.name}/download`, {})).status, 400, 'wachtwoord verplicht');
  const wrong = await post(`/backups/${made.name}/download`, { password: 'fout' });
  assert.equal(wrong.status, 400, 'geen 401: je blijft ingelogd');
  assert.equal((await post('/backups/..%2Fnova.db/download', { password })).status, 404);
  const { url } = await (await post(`/backups/${made.name}/download`, { password })).json();
  const link = url.replace('/api', '');
  const otherLogin = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'tester', password }),
  });
  const otherCookie = otherLogin.headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(`${base}${link}`, { headers: { cookie: otherCookie } })).status, 403, 'link hoort bij één sessie');
  const dl = await get(link);
  assert.equal(dl.status, 200);
  assert.match(dl.headers.get('content-disposition'), new RegExp(`^attachment; filename="?${made.name}"?$`));
  assert.equal(dl.headers.get('cache-control'), 'no-store');
  assert.equal(Buffer.from(await dl.arrayBuffer()).subarray(0, 15).toString(), 'SQLite format 3');
  assert.equal((await get(link)).status, 403, 'een link werkt maar één keer');

  assert.equal((await post(`/backups/${made.name}/restore`, {})).status, 400, 'zonder bevestiging gebeurt er niets');
  assert.equal((await post(`/backups/${made.name}/restore`, { confirm: made.name })).status, 400, 'zonder wachtwoord ook niet');
  assert.equal((await post(`/backups/${made.name}/restore`, { confirm: made.name, password: 'fout' })).status, 400);
  assert.equal((await post('/backups/nova-2000-01-01_000000.db/restore', { confirm: 'nova-2000-01-01_000000.db', password })).status, 404);
  assert.equal(restarts, 0);
  assert.equal(pendingRestore(path.join(s.root, 'nova.db')), null);
  const ok = await (await post(`/backups/${made.name}/restore`, { confirm: made.name, password })).json();
  assert.deepEqual(ok, { ok: true, restarting: true });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(restarts, 1);
  assert.equal(pendingRestore(path.join(s.root, 'nova.db')).name, made.name);
});

test('herstel melden: automatisch herstel en mislukt terugzetten komen in de meldingen', async (t) => {
  const s = sandbox(t);
  const { service, sent } = serviceFor(s, s.create());
  await service.reportStartup([
    { type: 'auto', backup: 'nova-2026-01-01_040000.db', reason: 'file is not a database', corruptDir: '/data/corrupt/x' },
    { type: 'restore_failed', backup: 'nova-2026-01-01_040000.db', error: 'kapot' },
  ]);
  assert.equal(sent.length, 2);
  assert.match(sent[0].text, /Automatisch hersteld/);
  assert.match(sent[1].text, /mislukt/);
});
