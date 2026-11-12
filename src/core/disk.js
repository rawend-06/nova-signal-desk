// Vrije schijfruimte van de datamap (gedeeld door de Systeem-pagina en de bewaking).
import fs from 'node:fs/promises';

export async function diskInfo(dir) {
  try {
    const s = await fs.statfs(dir);
    const total = s.blocks * s.bsize;
    const free = s.bavail * s.bsize;
    return { totalBytes: total, freeBytes: free, usedPct: total ? Math.round(((total - free) / total) * 1000) / 10 : null };
  } catch {
    return null;
  }
}
