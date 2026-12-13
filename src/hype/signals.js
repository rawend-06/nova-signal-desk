// Tekenen dat de hype keert (fase 13). Pure functie op de metingen van één token.

const HOUR = 3_600_000;
const nl = (v, d = 0) => v.toLocaleString('nl-BE', { maximumFractionDigits: d });
const max = (list) => (list.length ? Math.max(...list) : null);

/**
 * @param {object} p
 * @param {object} p.token    gevolgd token (highUsd, entryUsd, trailPct, unlockDate)
 * @param {object[]} p.samples  metingen, oud → nieuw; de laatste is nu
 * @param {string|null} p.unlockNews  kop over een unlock die bij dit token hoort
 * @param {object} p.cfg      config.scoring.hype
 * @returns {{ kind: string, text: string }[]}
 */
export function sellSignals({ token, samples, unlockNews = null, cfg, now = Date.now() }) {
  const out = [];
  const last = samples.at(-1);
  if (!last) return out;
  const known = (key) => samples.map((s) => s[key]).filter((v) => v != null);

  if (token.highUsd > 0) {
    const drop = ((token.highUsd - last.priceUsd) / token.highUsd) * 100;
    if (drop >= token.trailPct) out.push({ kind: 'trailing_stop', text: `De koers staat ${nl(drop)}% onder het hoogste punt${token.entryUsd ? ' sinds je aankoop' : ' sinds je dit volgt'}; je trailing stop is ${nl(token.trailPct)}%.` });
  }

  const peakLiquidity = max(known('liquidityUsd'));
  if (peakLiquidity > 0 && last.liquidityUsd != null && last.liquidityUsd <= peakLiquidity * (1 - cfg.liquidityDropPct / 100))
    out.push({ kind: 'liquiditeit', text: `De liquiditeit is ${nl((1 - last.liquidityUsd / peakLiquidity) * 100)}% gezakt. Dat kan een "rug pull" zijn; verkopen wordt moeilijker.` });

  const peakVolume = max(known('volumeH1'));
  const hourAgo = samples.filter((s) => s.ts <= now - HOUR).at(-1);
  if (samples.length >= 5 && hourAgo && peakVolume >= cfg.minVolumeH1Usd && last.volumeH1 != null && last.volumeH1 <= peakVolume * (1 - cfg.volumeDropPct / 100) && last.priceUsd <= hourAgo.priceUsd * 1.01)
    out.push({ kind: 'volume', text: `Het handelsvolume is ${nl((1 - last.volumeH1 / peakVolume) * 100)}% lager dan op de piek en de koers stijgt niet meer.` });

  if (last.sellsH1 >= cfg.minSells && last.sellsH1 >= (last.buysH1 ?? 0) * cfg.sellRatio)
    out.push({ kind: 'verkoopdruk', text: `In het laatste uur ${nl(last.sellsH1)} verkopen tegen ${nl(last.buysH1 ?? 0)} aankopen.` });

  for (const [key, label] of [
    ['creatorPct', 'De makers'],
    ['top10Pct', 'De grootste wallets'],
  ]) {
    const values = known(key);
    if (values.length >= 2 && values[0] - values.at(-1) >= cfg.holderDropPts)
      out.push({ kind: key, text: `${label} hielden ${nl(values[0], 1)}% en nu nog ${nl(values.at(-1), 1)}%: ze verkopen of verplaatsen tokens.` });
  }

  const peakMentions = max(known('mentions'));
  if (peakMentions >= cfg.minMentions && last.mentions != null && last.mentions <= peakMentions * (1 - cfg.mentionDropPct / 100))
    out.push({ kind: 'aandacht', text: `De aandacht zakt: ${last.mentions} vermeldingen in de laatste 6 uur, op de piek ${peakMentions}.` });

  const days = token.unlockDate ? (Date.parse(`${token.unlockDate}T00:00:00Z`) - now) / (24 * HOUR) : null;
  if (days != null && days > -1 && days <= cfg.unlockWarnDays) out.push({ kind: 'unlock', text: `Op ${token.unlockDate.split('-').reverse().join('/')} komen tokens vrij (unlock): er kan veel verkocht worden.` });
  else if (unlockNews) out.push({ kind: 'unlock_nieuws', text: `Nieuws over een unlock: ${unlockNews}` });
  return out;
}

/** Verloop van een lancering: hoogste punt en de diepste daling daarna. */
export function launchShape(samples, started) {
  let peak = 0;
  let peakTs = started;
  let drawdown = 0;
  for (const s of samples) {
    if (s.priceUsd > peak) {
      peak = s.priceUsd;
      peakTs = s.ts;
    } else if (peak > 0) drawdown = Math.max(drawdown, ((peak - s.priceUsd) / peak) * 100);
  }
  return { peakAfterH: (peakTs - started) / HOUR, maxDrawdownPct: drawdown };
}

/** Voorstel voor de standaard trailing stop: hoe dieper lanceringen crashen, hoe strakker (15–25%). */
export function suggestTrail(history, fallback, { minSamples = 5 } = {}) {
  if (history.length < minSamples) return fallback;
  const sorted = history.map((h) => h.maxDrawdownPct).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  return median >= 60 ? 15 : median >= 40 ? 20 : 25;
}
