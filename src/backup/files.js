// Back-upbestanden: namen, overzicht, retentie en controle.
//
// Namen: nova-2026-11-30_040000.db          gewone snapshot (dagelijks of handmatig)
//        voor-herstel-2026-11-30_121500.db  veiligheidskopie, gemaakt vlak vóór het terugzetten
// De datum komt uit de naam (niet uit de bestandsdatum), zodat kopiëren naar een ander toestel niets verandert.
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

export const SNAPSHOT = 'nova';
export const SAFETY = 'voor-herstel';
const NAME_RE = /^(nova|voor-herstel)-(\d{4}-\d{2}-\d{2})_(\d{6})(?:-(\d{1,3}))?\.db$/;

export function parseName(name) {
  const m = NAME_RE.exec(name);
  return m ? { name, kind: m[1], day: m[2], time: m[3], seq: Number(m[4] ?? 1) } : null;
}

/** Nieuwste eerst. */
const newestFirst = (a, b) => b.day.localeCompare(a.day) || b.time.localeCompare(a.time) || b.seq - a.seq;

/** Een vrije bestandsnaam voor dit moment (in de tijdzone van de app). */
export function newName(dir, kind, ts, timeZone) {
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).format(ts); // "2026-11-30 04:00:00"
  const [day, time] = parts.split(' ');
  const base = `${kind}-${day}_${time.replaceAll(':', '')}`;
  let name = `${base}.db`;
  for (let i = 2; fs.existsSync(path.join(dir, name)); i++) name = `${base}-${i}.db`;
  return name;
}

/** Alle back-ups in de map, nieuwste eerst. Een ontbrekende map = nog geen back-ups. */
export function listBackups(dir) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  const out = [];
  for (const name of names) {
    const info = parseName(name);
    if (!info) continue;
    const stat = fs.statSync(path.join(dir, name), { throwIfNoEntry: false });
    if (stat?.isFile()) out.push({ ...info, size: stat.size, ts: Math.round(stat.mtimeMs) });
  }
  return out.sort(newestFirst);
}

/** ISO-weeknummer ("2026-W49") van een datum "2026-11-30". */
export function isoWeek(day) {
  const d = new Date(`${day}T00:00:00Z`);
  const weekday = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - weekday); // donderdag van dezelfde week bepaalt het jaar
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((d - yearStart) / 864e5 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

/**
 * Bepaalt wat weg mag (pure functie):
 *   • dagelijks: de nieuwste snapshot van elk van de laatste `daily` dagen met een back-up
 *   • wekelijks: de nieuwste snapshot van elk van de `weekly` weken vóór de dagelijkse reeks
 *     (de laatste van een week verlaat de dagelijkse reeks als laatste, dus er gaat niets te vroeg weg)
 *   • veiligheidskopieën: de nieuwste `safety`
 * @returns {{ keep: Map<string, 'dagelijks'|'wekelijks'|'veiligheidskopie'>, remove: string[] }}
 */
export function planRetention(files, { daily = 7, weekly = 4, safety = 3 } = {}) {
  const keep = new Map();
  const sorted = [...files].sort(newestFirst);
  const snapshots = sorted.filter((f) => f.kind === SNAPSHOT);

  const days = new Set();
  for (const f of snapshots) {
    if (days.size >= daily) break;
    if (days.has(f.day)) continue;
    days.add(f.day);
    keep.set(f.name, 'dagelijks');
  }
  const covered = new Set([...days].map(isoWeek)); // weken die de dagelijkse reeks al raakt
  const weeks = new Set();
  for (const f of snapshots) {
    if (weeks.size >= weekly) break;
    const week = isoWeek(f.day);
    if (covered.has(week) || weeks.has(week)) continue;
    weeks.add(week);
    keep.set(f.name, 'wekelijks');
  }
  for (const f of sorted.filter((x) => x.kind === SAFETY).slice(0, safety)) keep.set(f.name, 'veiligheidskopie');

  return { keep, remove: sorted.filter((f) => !keep.has(f.name)).map((f) => f.name) };
}

/** Volledige controle van een back-upbestand: `integrity_check` én het is echt een Nova-database. */
export function verifyBackup(file) {
  let db;
  try {
    db = new Database(file, { readonly: true, fileMustExist: true });
    const rows = db.pragma('integrity_check').map((r) => Object.values(r)[0]);
    if (rows.length !== 1 || rows[0] !== 'ok') return { ok: false, error: `integrity_check: ${rows.slice(0, 3).join('; ')}` };
    const nova = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get();
    if (!nova) return { ok: false, error: 'geen Nova-database' };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    db?.close();
  }
}
