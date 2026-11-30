// Externe tekst (koppen van nieuws, Reddit, Bluesky) is niet-vertrouwde invoer: iemand kan er instructies
// in zetten. Ze mag op het scherm, maar gaat NOOIT naar het taalmodel (prompt injection).
// Sommige redenen en waarschuwingen van agents bevatten zo'n kop; dit filtert ze uit de AI-invoer.

/** Labels waarmee Pulse een geciteerde kop begint, bv. "nieuws (coindesk): …". */
export const QUOTE_LABELS = Object.freeze({ rss: 'nieuws', cryptopanic: 'nieuws', reddit: 'Reddit', bluesky: 'Bluesky', telegram: 'Telegram' });

const QUOTE_RE = new RegExp(`^(?:${[...new Set(Object.values(QUOTE_LABELS))].join('|')}) \\(`, 'i');
const MACRO_RE = /^(Macro-event rond [^:]*):.*$/s; // Sentinel zet hier de kop van het event achter

/** Redenen/waarschuwingen die veilig aan het model gegeven mogen worden. */
export function modelSafe(list) {
  return (list ?? []).filter((r) => !QUOTE_RE.test(r)).map((r) => r.replace(MACRO_RE, '$1'));
}
