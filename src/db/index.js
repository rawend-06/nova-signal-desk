// SQLite-verbinding, pragma's, integriteitscontrole en migraties.
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

export const MIGRATIONS_DIR = path.resolve(import.meta.dirname, 'migrations');

/** Opent (of maakt) de database met veilige standaardinstellingen. */
export function openDatabase(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  try {
    db.pragma('journal_mode = WAL'); // nodig voor Litestream + gelijktijdig lezen
    db.pragma('synchronous = NORMAL');
    db.pragma('foreign_keys = ON');
    db.pragma('busy_timeout = 5000');
  } catch (err) {
    db.close(); // anders blijft een stuk bestand vergrendeld en kan het niet hersteld worden
    throw err;
  }
  return db;
}

/** Snelle integriteitscontrole (bij de start). Back-ups krijgen de volledige `integrity_check`. */
export function checkIntegrity(db, { full = false } = {}) {
  const rows = db.pragma(full ? 'integrity_check' : 'quick_check');
  const values = rows.map((r) => Object.values(r)[0]);
  return { ok: values.length === 1 && values[0] === 'ok', details: values };
}

/**
 * Voert alle nog niet toegepaste migraties uit (bestanden NNN_naam.sql, op volgorde).
 * Elke migratie draait in een transactie: lukt ze niet, dan blijft de database ongewijzigd.
 */
export function migrate(db, { dir = MIGRATIONS_DIR, log } = {}) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at INTEGER NOT NULL
  )`);
  const applied = new Set(db.prepare('SELECT version FROM schema_migrations').pluck().all());
  const files = fs
    .readdirSync(dir)
    .filter((f) => /^\d{3}_[\w-]+\.sql$/.test(f))
    .sort();

  const done = [];
  for (const file of files) {
    const version = Number(file.slice(0, 3));
    if (applied.has(version)) continue;
    const sql = fs.readFileSync(path.join(dir, file), 'utf8');
    db.transaction(() => {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        version,
        file,
        Date.now(),
      );
    })();
    log?.info('Migratie toegepast', { file });
    done.push(file);
  }
  return done;
}

/** Hulpfunctie: JSON veilig parsen uit een kolom. */
export function parseJson(text, fallback = null) {
  if (text == null) return fallback;
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}
