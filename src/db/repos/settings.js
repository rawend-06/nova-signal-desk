// Kleine instellingen als JSON in de tabel `settings`.
import { parseJson } from '../index.js';

export function createSettingsRepo(db) {
  const get = db.prepare('SELECT value_json FROM settings WHERE key = ?').pluck();
  const set = db.prepare(`INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`);
  return {
    get: (key, fallback = null) => parseJson(get.get(key), fallback),
    set: (key, value) => set.run(key, JSON.stringify(value), Date.now()),
  };
}
