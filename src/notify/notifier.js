// Eén plek om meldingen te versturen: dedup (cooldown per sleutel), alles in de database bijgehouden,
// en een mislukte verzending laat de app nooit crashen.

/**
 * @returns {{ notify: (m: { kind: string, key: string, text: string, cooldownMs?: number }) => Promise<'sent'|'failed'|'skipped'|'duplicate'>, configured: boolean }}
 */
export function createNotifier({ telegram, repo, log }) {
  async function notify({ kind, key, text, cooldownMs = 0 }) {
    // Binnen de cooldown nooit twee keer dezelfde melding (mislukte pogingen tellen niet mee: die mag je opnieuw proberen).
    if (cooldownMs > 0 && repo.wasSentSince(key, Date.now() - cooldownMs)) return 'duplicate';
    if (!telegram.configured) {
      // Wel bewaren (met status 'skipped'), zodat je in de app ziet wat er gemeld zou zijn.
      repo.add({ kind, key, status: 'skipped', text });
      return 'skipped';
    }
    try {
      await telegram.send(text);
      repo.add({ kind, key, status: 'sent', text });
      log.info('Melding verstuurd', { kind, key });
      return 'sent';
    } catch (err) {
      repo.add({ kind, key, status: 'failed', text, error: err.message });
      log.warn('Melding versturen mislukt', { kind, key, error: err.message });
      return 'failed';
    }
  }
  return { notify, configured: telegram.configured };
}
