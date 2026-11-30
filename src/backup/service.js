// Back-updienst (fase B): dagelijkse snapshot, retentie, meldingen, en het klaarzetten van een herstel.
import fs from 'node:fs';
import path from 'node:path';
import { SNAPSHOT, listBackups, parseName, planRetention } from './files.js';
import { createSnapshot } from './snapshot.js';
import { pendingRestore, stageRestore } from './restore.js';

export const BACKUP_TASK = 'backup.dagelijks';
const HOUR = 3_600_000;

export function createBackupService({ db, dbFile, dir, timezone = 'Europe/Brussels', notifier, heartbeatsRepo, log, now = Date.now }) {
  let running = null;

  async function notify(message) {
    try {
      await notifier.notify({ kind: 'backup', ...message });
    } catch (err) {
      // Bij een stukke database kan ook het bewaren van de melding mislukken.
      log.error('Melding over back-up mislukt', { err });
    }
  }

  /** Ruimt oude back-ups op. Alleen aanroepen ná een geslaagde back-up. */
  function prune() {
    const files = listBackups(dir);
    // Snapshots van vandaag en gisteren blijven altijd: anders zou een handmatige back-up (bv. nadat er
    // iets misging) meteen de goede kopie van die nacht verdringen.
    const recent = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone }).format(now() - 24 * HOUR);
    const fresh = new Set(files.filter((f) => f.kind === SNAPSHOT && f.day >= recent).map((f) => f.name));
    const remove = planRetention(files).remove.filter((name) => !fresh.has(name));
    for (const name of remove) fs.rmSync(path.join(dir, name), { force: true });
    // Restanten van een onderbroken back-up (bv. stroomuitval).
    for (const name of fs.readdirSync(dir)) {
      if (!/\.db\.tmp(-wal|-shm|-journal)?$/.test(name)) continue;
      const file = path.join(dir, name);
      const stat = fs.statSync(file, { throwIfNoEntry: false });
      if (stat && now() - stat.mtimeMs > HOUR) fs.rmSync(file, { force: true });
    }
    return remove;
  }

  /** Eén back-up + controle + opruimen. Gooit bij mislukking (en meldt dat). Nooit twee tegelijk. */
  function run() {
    if (running) return running;
    running = (async () => {
      try {
        const snap = await createSnapshot(db, dir, { timezone, now: now() });
        let removed = [];
        try {
          removed = prune();
        } catch (err) {
          log.warn('Oude back-ups opruimen mislukt', { err });
        }
        log.info('Back-up gemaakt', { backup: snap.name, size: snap.size, removed: removed.length });
        return { name: snap.name, size: snap.size, removed };
      } catch (err) {
        await notify({
          key: 'backup:mislukt',
          cooldownMs: 6 * HOUR,
          text: `🔴 Back-up mislukt\n${err.message}\nControleer de vrije schijfruimte en de rechten op de back-upmap.`,
        });
        throw err;
      }
    })().finally(() => {
      running = null;
    });
    return running;
  }

  /** Back-up buiten de planning (knop, inhaalbeurt bij de start): schrijft zelf de hartslag weg. */
  async function runNow() {
    const started = now();
    try {
      const res = await run();
      heartbeatsRepo.ok(BACKUP_TASK, now() - started);
      return res;
    } catch (err) {
      heartbeatsRepo.fail(BACKUP_TASK, err.message);
      throw err;
    }
  }

  const list = () => {
    const files = listBackups(dir);
    const { keep } = planRetention(files);
    return files.map((f) => ({ name: f.name, size: f.size, ts: f.ts, kind: f.kind, retention: keep.get(f.name) ?? null }));
  };

  /** Was de app om 04:00 uit (of is dit de eerste start), dan alsnog een back-up. */
  async function catchUp(maxAgeMs = 26 * HOUR) {
    const newest = list().find((f) => f.kind === SNAPSHOT);
    if (newest && now() - newest.ts < maxAgeMs) return null;
    return runNow();
  }

  /** Pad van een bestaande back-up, of null. Alleen geldige namen, dus nooit een pad buiten de map. */
  function fileFor(name) {
    if (!parseName(name)) return null;
    const file = path.join(dir, name);
    return fs.existsSync(file) ? file : null;
  }

  /** Meldt wat er bij het opstarten hersteld is. */
  async function reportStartup(events) {
    for (const e of events) {
      let text;
      if (e.type === 'restored') {
        text = `🟢 Back-up teruggezet: ${e.backup}${e.safetyCopy ? `\nDe vorige gegevens staan in ${e.safetyCopy}.` : ''}`;
      } else if (e.type === 'restore_failed') {
        text = `🔴 Terugzetten van ${e.backup} mislukt: ${e.error}\nDe huidige database blijft in gebruik.`;
      } else {
        text = `🔴 De database was onbruikbaar (${e.reason}).\nAutomatisch hersteld vanaf ${e.backup}. Wat na dat moment is toegevoegd, ontbreekt.${
          e.corruptDir ? `\nHet oude bestand is bewaard in ${e.corruptDir}.` : ''
        }`;
      }
      if (e.type !== 'restore_failed') text += '\nLog opnieuw in en herstart Litestream: docker compose restart litestream';
      await notify({ key: `backup:herstel:${e.type}:${now()}`, text });
    }
  }

  return {
    dir,
    run,
    runNow,
    catchUp,
    list,
    prune,
    fileFor,
    reportStartup,
    stageRestore: (name) => stageRestore({ dbFile, backupDir: dir, name }),
    pending: () => pendingRestore(dbFile)?.name ?? null,
  };
}
