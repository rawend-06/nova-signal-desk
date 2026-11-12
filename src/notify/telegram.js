// Telegram-melding versturen (alleen verzenden; de app luistert nooit naar berichten, dus geen aanvalsvlak).
// Het token zit in de URL van de Telegram-API: het mag nooit in een foutmelding of log terechtkomen.

const API = 'https://api.telegram.org';
const MAX_LEN = 4000; // Telegram-limiet is 4096

/** Vervangt het token (en alles wat erop lijkt) in een tekst. */
export function redact(text, token) {
  let out = String(text ?? '');
  if (token) out = out.split(token).join('[token]');
  return out.replace(/bot\d{5,}:[\w-]{20,}/g, 'bot[token]');
}

export function createTelegram({ token = '', chatId = '', fetchImpl = fetch, timeoutMs = 10_000, apiBase = API } = {}) {
  const configured = Boolean(token && chatId);

  /** Verstuurt platte tekst. Gooit een Error (zonder token) als het niet lukt. */
  async function send(text) {
    if (!configured) throw new Error('Telegram is niet ingesteld.');
    let res;
    try {
      res = await fetchImpl(`${apiBase}/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: String(text).slice(0, MAX_LEN),
          disable_web_page_preview: true,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new Error(`Telegram onbereikbaar: ${redact(err.cause?.message ?? err.message, token)}`);
    }
    if (!res.ok) {
      let detail = '';
      try {
        detail = (await res.json()).description ?? '';
      } catch {
        /* geen JSON */
      }
      throw new Error(`Telegram weigerde het bericht (HTTP ${res.status}${detail ? `: ${redact(detail, token)}` : ''})`);
    }
  }

  return { configured, send };
}
