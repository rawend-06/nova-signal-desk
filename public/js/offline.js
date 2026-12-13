// Offline dashboard (fase 14): de laatst geladen gegevens blijven op dit toestel, met hun tijdstip.
// Alleen wat op het Dashboard staat (geen portfolio of chat). Uitloggen of een verlopen sessie wist alles.
const KEY = 'nova.offline';

export function saveSnapshot(data) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ts: Date.now(), data }));
  } catch {
    /* opslag vol of geblokkeerd: dan geen offline weergave */
  }
}

export function loadSnapshot() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    return s?.ts && s.data ? s : null;
  } catch {
    return null;
  }
}

export function clearSnapshot() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* niets te wissen */
  }
}

/** Geen netwerk, of de reverse proxy kan de app niet bereiken. */
export const isOffline = (err) => err?.status === 0 || (err?.status >= 502 && err?.status <= 504);
