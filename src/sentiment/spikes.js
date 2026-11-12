// Mention-spikes en pump & dump-waarschuwing.

const MIN_BASELINE_DAYS = 3; // minder historie = geen betrouwbare vergelijking
const MIN_MENTIONS = 8; // onder dit aantal is een "spike" gewoon toeval

/**
 * Vergelijkt de vermeldingen van de laatste 24 u met het gemiddelde van de voorgaande dagen.
 * @param {number} last24h        aantal vermeldingen (zonder ruis) laatste 24 u
 * @param {number[]} previousDays aantallen van de voorgaande dagen (zonder vandaag)
 * @returns {{ ratio: number|null, baseline: number|null, spike: boolean, enoughHistory: boolean }}
 */
export function mentionSpike(last24h, previousDays) {
  const days = previousDays.filter((n) => Number.isFinite(n));
  if (days.length < MIN_BASELINE_DAYS) return { ratio: null, baseline: null, spike: false, enoughHistory: false };
  const baseline = days.reduce((s, n) => s + n, 0) / days.length;
  const ratio = last24h / Math.max(baseline, 1);
  return {
    ratio: Math.round(ratio * 100) / 100,
    baseline: Math.round(baseline * 10) / 10,
    spike: ratio >= 3 && last24h >= MIN_MENTIONS,
    enoughHistory: true,
  };
}

/**
 * Pump & dump-waarschuwing: plotse hype zonder volume of nieuws.
 * @param {{ spike: boolean, enoughHistory: boolean }} spike
 * @param {{ mentions24h: number, news24h: number, sentiment: number|null }} social
 * @param {number|null} volumeRatio  recent volume t.o.v. gemiddelde (null = onbekend)
 * @returns {{ warn: boolean, reason: string|null }}
 */
export function pumpDumpCheck(spike, social, volumeRatio) {
  // Zonder historie kunnen we geen spike meten; dan tellen alleen veel, uitgesproken positieve posts als hype.
  const hype = spike.spike || (!spike.enoughHistory && social.mentions24h >= 20 && (social.sentiment ?? 0) > 0.5);
  if (!hype || social.news24h > 0) return { warn: false, reason: null };
  if (volumeRatio == null)
    return { warn: true, reason: 'Plotse hype op sociale media zonder nieuws; volume kon niet gecontroleerd worden (mogelijke pump & dump).' };
  if (volumeRatio < 1.5)
    return { warn: true, reason: 'Plotse hype op sociale media zonder nieuws én zonder meer handelsvolume (mogelijke pump & dump).' };
  return { warn: false, reason: null };
}
