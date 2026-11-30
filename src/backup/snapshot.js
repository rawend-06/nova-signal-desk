// Eén snapshot maken via de SQLite backup-API (veilig terwijl de database in gebruik is).
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { SNAPSHOT, newName, verifyBackup } from './files.js';

const removeWithSidecars = (file) => {
  for (const suffix of ['', '-wal', '-shm', '-journal']) fs.rmSync(file + suffix, { force: true });
};

/**
 * Kopieert `db` naar een nieuw bestand in `dir`. Het bestand krijgt pas zijn definitieve naam
 * als de integriteitscontrole geslaagd is; een mislukte back-up laat dus niets achter.
 */
export async function createSnapshot(db, dir, { kind = SNAPSHOT, timezone = 'Europe/Brussels', now = Date.now() } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const name = newName(dir, kind, now, timezone);
  const file = path.join(dir, name);
  const tmp = `${file}.tmp`;
  removeWithSidecars(tmp);
  try {
    await db.backup(tmp);
    // De kopie neemt de WAL-modus over; zet ze om zodat een back-up uit precies één bestand bestaat.
    const copy = new Database(tmp);
    try {
      copy.pragma('journal_mode = DELETE');
    } finally {
      copy.close();
    }
    const check = verifyBackup(tmp);
    if (!check.ok) throw new Error(`Controle van de back-up mislukt (${check.error})`);
    fs.renameSync(tmp, file);
  } catch (err) {
    removeWithSidecars(tmp);
    throw err;
  }
  return { name, file, size: fs.statSync(file).size };
}
