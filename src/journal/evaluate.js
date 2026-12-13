// Trading-dagboek (fase 11, punt 4): terugblik op een aankoop of verkoop, en patronen in je keuzes.
// Vaste regels in code, geen AI: elk oordeel is na te rekenen uit de koersen en het signaal van toen.

export const HORIZONS = [7, 30];
const BIG_MOVE = 10; // % in de week ervoor
const MARGIN = 2; // % waarbinnen we "weinig veranderd" zeggen
const MIN_TRADES = 5;

const nl = (v) => v.toLocaleString('nl-BE', { maximumFractionDigits: 1, signDisplay: 'exceptZero' });

/**
 * @param {object} p
 * @param {'buy'|'sell'} p.type
 * @param {number} p.changePct  koersverandering na `days` dagen
 * @param {number|null} p.runUpPct  verandering in de 7 dagen vóór de transactie
 * @param {string|null} p.advice  signaal van Nova op dat moment
 * @param {boolean} p.hasNote
 */
export function reviewTrade({ type, days, changePct, runUpPct = null, advice = null, hasNote = false }) {
  const buy = type === 'buy';
  const gain = buy ? changePct : -changePct;
  const outcome = gain > MARGIN ? 'goed' : gain < -MARGIN ? 'slecht' : 'neutraal';
  const good = [];
  const bad = [];
  const moved = `De koers ging in ${days} dagen ${nl(changePct)}%.`;
  if (outcome === 'goed') good.push(buy ? `${moved} Je aankoop staat hoger.` : `${moved} Door te verkopen ontliep je die daling.`);
  if (outcome === 'slecht') bad.push(buy ? `${moved} Je kocht vlak voor een daling.` : `${moved} Na je verkoop steeg de koers: die winst liep je mis.`);
  if (buy) {
    if (runUpPct != null && runUpPct >= BIG_MOVE) bad.push(`Je kocht na een stijging van ${nl(runUpPct)}% in de week ervoor (instappen uit angst iets te missen).`);
    if (advice === 'VERMIJDEN') bad.push('Het signaal van Nova stond toen op VERMIJDEN.');
    if (advice === 'KOPEN OVERWEGEN') good.push('Het signaal van Nova stond toen op KOPEN OVERWEGEN.');
  } else if (runUpPct != null && runUpPct <= -BIG_MOVE) bad.push(`Je verkocht na een daling van ${nl(runUpPct)}% in de week ervoor (mogelijk uit paniek).`);
  if (hasNote) good.push('Je noteerde waarom: zo kun je er later van leren.');
  else bad.push('Je noteerde niet waarom.');
  return { outcome, good, bad };
}

/** Patronen over alle transacties: [{ key, text }]. Pas vanaf enkele transacties zegt dit iets. */
export function findPatterns(entries) {
  const buys = entries.filter((e) => e.type === 'buy');
  const sells = entries.filter((e) => e.type === 'sell');
  const out = [];
  const often = (list, total) => total >= MIN_TRADES && list.length / total >= 0.4;
  const after = (list) => {
    const values = list.map((e) => e.reviews.at(-1)?.changePct).filter((v) => v != null);
    return values.length >= 3 ? ` Daarna ging de koers gemiddeld ${nl(values.reduce((a, b) => a + b, 0) / values.length)}%.` : '';
  };
  const chasing = buys.filter((e) => e.runUpPct >= BIG_MOVE);
  if (often(chasing, buys.length)) out.push({ key: 'na_stijging', text: `Je koopt vaak na een grote stijging (${chasing.length} van ${buys.length} aankopen).${after(chasing)}` });
  const against = buys.filter((e) => e.advice === 'VERMIJDEN');
  if (often(against, buys.length)) out.push({ key: 'tegen_advies', text: `Je koopt vaak terwijl het signaal op VERMIJDEN staat (${against.length} van ${buys.length} aankopen).${after(against)}` });
  const dips = buys.filter((e) => e.runUpPct <= -BIG_MOVE);
  if (often(dips, buys.length)) out.push({ key: 'na_daling', text: `Je koopt vaak na een grote daling (${dips.length} van ${buys.length} aankopen).${after(dips)}` });
  const panic = sells.filter((e) => e.runUpPct <= -BIG_MOVE);
  if (often(panic, sells.length)) out.push({ key: 'paniek', text: `Je verkoopt vaak na een grote daling (${panic.length} van ${sells.length} verkopen).${after(panic)}` });
  const silent = entries.filter((e) => !e.note);
  if (often(silent, entries.length)) out.push({ key: 'zonder_reden', text: `Bij ${silent.length} van ${entries.length} transacties staat geen reden. Met een reden erbij kun je later zien wat werkte.` });
  return out;
}

export const enoughForPatterns = (n) => n >= MIN_TRADES;
