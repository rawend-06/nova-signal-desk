// Herstellen. Een database vervangen terwijl de app draait is gevaarlijk, daarom gebeurt dat
// altijd bij het opstarten:
//   1. de gewenste back-up wordt "klaargezet" (knop op de Systeem-pagina of scripts/restore.js),
//   2. de app herstart en zet hem terug vóór de database geopend wordt.
// Is de database bij het opstarten corrupt (of verdwenen), dan gebeurt dat automatisch met de
// nieuwste geldige back-up.
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase, checkIntegrity } from '../db/index.js';
import { SAFETY, SNAPSHOT, listBackups, parseName, verifyBackup } from './files.js';
import { createSnapshot } from './snapshot.js';

const PENDING = 'restore-pending.json';
const SIDECARS = ['', '-wal', '-shm'];
const KEEP_CORRUPT = 3;

/** Alleen deze fouten betekenen "het bestand is stuk". Rechten, volle schijf, enz. mogen NOOIT tot herstel leiden. */
const isCorruption = (err) => /^SQLITE_(CORRUPT|NOTADB)/.test(err?.code ?? '');

const dataDirOf = (dbFile) => path.dirname(dbFile);

/** Zet een back-up klaar om bij de volgende start terug te zetten. Gooit als hij niet bestaat of niet geldig is. */
export function stageRestore({ dbFile, backupDir, name }) {
  if (!parseName(name)) throw new Error('Ongeldige back-upnaam.');
  const file = path.join(backupDir, name);
  if (!fs.existsSync(file)) throw new Error('Deze back-up bestaat niet (meer).');
  const check = verifyBackup(file);
  if (!check.ok) throw new Error(`Deze back-up is niet bruikbaar: ${check.error}`);
  fs.mkdirSync(dataDirOf(dbFile), { recursive: true });
  fs.writeFileSync(path.join(dataDirOf(dbFile), PENDING), JSON.stringify({ name, requestedAt: Date.now() }));
}

export function pendingRestore(dbFile) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dataDirOf(dbFile), PENDING), 'utf8'));
  } catch {
    return null;
  }
}

/** Opent de database en controleert ze. { db } als alles goed is, { corrupt: reden } als het bestand stuk is. */
function tryOpen(dbFile) {
  let db;
  try {
    db = openDatabase(dbFile);
    const check = checkIntegrity(db);
    if (check.ok) return { db };
    db.close();
    return { corrupt: `integriteitscontrole mislukt: ${check.details.slice(0, 3).join('; ')}` };
  } catch (err) {
    db?.close();
    if (isCorruption(err)) return { corrupt: err.message };
    throw err;
  }
}

/** Verplaatst een stukke database (met -wal/-shm) naar data/corrupt/, zodat er niets verloren gaat. */
function moveAside(dbFile, now) {
  const root = path.join(dataDirOf(dbFile), 'corrupt');
  const dir = path.join(root, new Date(now).toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  for (const suffix of SIDECARS) {
    if (fs.existsSync(dbFile + suffix)) fs.renameSync(dbFile + suffix, path.join(dir, path.basename(dbFile) + suffix));
  }
  // De schijf mag niet vollopen met oude stukke kopieën.
  for (const old of fs.readdirSync(root).sort().reverse().slice(KEEP_CORRUPT)) fs.rmSync(path.join(root, old), { recursive: true, force: true });
  return dir;
}

/** Maakt van een back-up een kant-en-klare database naast het doel (nog niet actief). */
function prepareCopy(backupFile, dbFile) {
  const tmp = `${dbFile}.herstel-tmp`;
  for (const suffix of SIDECARS) fs.rmSync(tmp + suffix, { force: true });
  fs.copyFileSync(backupFile, tmp);
  const db = openDatabase(tmp);
  try {
    // Oude sessies (en oude bewakingstoestand) mogen niet terug tot leven komen: opnieuw inloggen.
    for (const table of ['sessions', 'monitor_state', 'push_subscriptions']) {
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)) db.exec(`DELETE FROM ${table}`);
    }
    db.pragma('wal_checkpoint(TRUNCATE)');
  } finally {
    db.close();
  }
  return tmp;
}

function swapIn(tmp, dbFile) {
  for (const suffix of SIDECARS) fs.rmSync(dbFile + suffix, { force: true });
  fs.renameSync(tmp, dbFile);
}

/** Voert een klaargezet herstel uit. De huidige database wordt eerst veiliggesteld. */
async function applyPending({ dbFile, backupDir, name, timezone, now }) {
  if (!parseName(name)) throw new Error('ongeldige back-upnaam');
  const source = path.join(backupDir, name);
  const check = verifyBackup(source);
  if (!check.ok) throw new Error(`back-up ${name} is niet bruikbaar: ${check.error}`);
  const tmp = prepareCopy(source, dbFile);

  let safetyCopy = null;
  let corruptDir = null;
  if (fs.existsSync(dbFile) && fs.statSync(dbFile).size > 0) {
    const current = tryOpen(dbFile);
    if (current.db) {
      try {
        // Lukt de veiligheidskopie niet, dan stoppen we: de huidige gegevens blijven staan.
        safetyCopy = (await createSnapshot(current.db, backupDir, { kind: SAFETY, timezone, now })).name;
      } finally {
        current.db.close();
      }
    } else corruptDir = moveAside(dbFile, now);
  }
  swapIn(tmp, dbFile);
  return { type: 'restored', backup: name, safetyCopy, corruptDir };
}

/** Zet de nieuwste geldige snapshot terug na corruptie of verdwijnen. */
function autoRecover({ dbFile, backupDir, reason, now, log }) {
  let chosen = null;
  for (const f of listBackups(backupDir).filter((x) => x.kind === SNAPSHOT)) {
    const check = verifyBackup(path.join(backupDir, f.name));
    if (check.ok) {
      chosen = f;
      break;
    }
    log.warn('Back-up overgeslagen (niet geldig)', { backup: f.name, error: check.error });
  }
  if (!chosen) {
    throw new Error(`De database is onbruikbaar (${reason}) en er is geen geldige back-up in ${backupDir}. Zie README: "Back-ups".`);
  }
  const tmp = prepareCopy(path.join(backupDir, chosen.name), dbFile);
  const corruptDir = fs.existsSync(dbFile) ? moveAside(dbFile, now) : null;
  swapIn(tmp, dbFile);
  return { type: 'auto', backup: chosen.name, reason, corruptDir };
}

/**
 * Opent de hoofddatabase en herstelt zo nodig.
 * @returns {Promise<{ db: import('better-sqlite3').Database, events: object[] }>}
 *   events: wat er gebeurd is ('restored' | 'restore_failed' | 'auto'), om te melden.
 */
export async function openWithRecovery({ dbFile, backupDir, log, timezone = 'Europe/Brussels', now = Date.now() }) {
  const events = [];

  const pending = pendingRestore(dbFile);
  if (pending) {
    // Eerst het verzoek verwijderen: een mislukt herstel mag niet bij elke start opnieuw geprobeerd worden.
    fs.rmSync(path.join(dataDirOf(dbFile), PENDING), { force: true });
    try {
      const done = await applyPending({ dbFile, backupDir, name: pending.name, timezone, now });
      log.warn('Back-up teruggezet', done);
      events.push(done);
    } catch (err) {
      log.error('Terugzetten van de back-up mislukt; de huidige database blijft in gebruik', { backup: pending.name, err });
      events.push({ type: 'restore_failed', backup: pending.name, error: err.message });
    }
  }

  const stat = fs.statSync(dbFile, { throwIfNoEntry: false });
  // Staat er iets anders op die plek (bv. een map door een verkeerde volume-koppeling), dan niets aanraken.
  if (stat && !stat.isFile()) throw new Error(`${dbFile} is geen bestand. Controleer de datamap (DATA_DIR).`);
  const missing = !stat || stat.size === 0;
  let reason = null;
  if (missing) {
    // Geen database én geen back-ups = gewoon een eerste installatie.
    if (listBackups(backupDir).some((f) => f.kind === SNAPSHOT)) reason = 'het databasebestand ontbreekt of is leeg';
  } else {
    const opened = tryOpen(dbFile);
    if (opened.db) return { db: opened.db, events };
    reason = opened.corrupt;
  }

  if (reason) {
    log.error('Database onbruikbaar, herstellen vanaf de nieuwste geldige back-up', { file: dbFile, reason });
    const done = autoRecover({ dbFile, backupDir, reason, now, log });
    log.warn('Automatisch hersteld', done);
    events.push(done);
  }

  const opened = tryOpen(dbFile);
  if (!opened.db) throw new Error(`Database na herstel nog steeds onbruikbaar: ${opened.corrupt}`);
  return { db: opened.db, events };
}
