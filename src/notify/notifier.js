// Eén plek om meldingen te versturen (Telegram en/of pushmeldingen): dedup (cooldown per sleutel), alles in de
// database bijgehouden, en een mislukte verzending laat de app nooit crashen.

/**
 * @returns {{ notify: (m: { kind: string, key: string, text: string, cooldownMs?: number }) => Promise<'sent'|'failed'|'skipped'|'duplicate'>, configured: boolean }}
 */
export function createNotifier({ telegram, push = null, repo, log }) {
  async function notify({ kind, key, text, cooldownMs = 0 }) {
    // Binnen de cooldown nooit twee keer dezelfde melding (mislukte pogingen tellen niet mee: die mag je opnieuw proberen).
    if (cooldownMs > 0 && repo.wasSentSince(key, Date.now() - cooldownMs)) return 'duplicate';
    const channels = [];
    if (telegram.configured) channels.push(() => telegram.send(text));
    if (push?.configured) channels.push(() => push.send(text, kind));
    if (!channels.length) {
      // Wel bewaren (met status 'skipped'), zodat je in de app ziet wat er gemeld zou zijn.
      repo.add({ kind, key, status: 'skipped', text });
      return 'skipped';
    }
    // Verstuurd zodra minstens één weg lukt.
    const results = await Promise.allSettled(channels.map((send) => send()));
    const error = results.find((r) => r.status === 'rejected')?.reason?.message;
    if (results.some((r) => r.status === 'fulfilled')) {
      repo.add({ kind, key, status: 'sent', text, ...(error ? { error } : {}) });
      log.info('Melding verstuurd', { kind, key });
      return 'sent';
    }
    repo.add({ kind, key, status: 'failed', text, error });
    log.warn('Melding versturen mislukt', { kind, key, error });
    return 'failed';
  }
  return {
    notify,
    get configured() {
      return telegram.configured || !!push?.configured;
    },
  };
}
