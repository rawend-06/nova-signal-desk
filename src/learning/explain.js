// Teksten in gewone taal over wat de leer-job deed (voor de pagina "Wat heb ik geleerd").
// Alles uit de cijfers zelf, zonder AI: geen verzonnen verklaringen.
import { knobLabel, segmentLabel } from './segments.js';

const nl = (v, d = 2) => (v == null ? '—' : Number(v).toLocaleString('nl-BE', { minimumFractionDigits: d, maximumFractionDigits: d }));
const signed = (v) => (v == null ? '—' : Math.abs(v) < 0.005 ? nl(0) : `${v > 0 ? '+' : ''}${nl(v)}`);
const pctChange = (from, to) => Math.round(Math.abs(to / from - 1) * 100);

/** Eén zin per aanpassing, bv. "Sentiment … bleek voor meme coins weinig voorspellend, dus het weegt nu 5 % minder." */
export function changeSentence(c) {
  const label = knobLabel(c.knob);
  const seg = segmentLabel(c.segment);
  const isRisk = c.knob.startsWith('risk.');
  const evidence = `samenhang ${signed(c.ic)} over ${c.n} metingen${c.nFeedback ? ` en ${c.nFeedback}× jouw feedback` : ''}`;
  const more = c.to > c.from;
  const amount = `${pctChange(c.from, c.to)}% ${more ? 'zwaarder' : 'minder'} (×${nl(c.to)})`;
  let why;
  if (c.reason === 'voorspellend')
    why = isRisk ? `voorspelde voor ${seg} goed hoe diep de koers daarna terugviel` : `bleek voor ${seg} voorspellend`;
  else if (c.reason === 'averechts')
    why = isRisk ? `voorspelde voor ${seg} juist kleinere dalingen dan verwacht` : `werkte voor ${seg} eerder averechts`;
  else why = `bleek voor ${seg} weinig voorspellend`;
  return `${label} ${why} (${evidence}), dus het weegt nu ${amount}.`;
}

/** Samenvatting van een leer-run voor de versiegeschiedenis en het logboek. */
export function summaryText(result) {
  const m = result.metrics;
  const lines = [];
  if (result.status === 'overgenomen' || result.status === 'afgewezen') {
    const sorted = [...result.changes].sort((a, b) => Math.abs(b.to / b.from - 1) - Math.abs(a.to / a.from - 1));
    for (const c of sorted.slice(0, 12)) lines.push(changeSentence(c));
    if (sorted.length > 12) lines.push(`… en nog ${sorted.length - 12} kleinere aanpassing(en).`);
    lines.push(
      `Getest op ${m.test} signalen die het nieuwe model niet gezien had: de samenhang tussen score en latere koers ging van ${signed(m.oldIc)} naar ${signed(m.newIc)}` +
        (result.status === 'overgenomen' ? ', dus het nieuwe model is overgenomen.' : ', dus het oude model blijft.'),
    );
  } else lines.push(result.message);
  return lines.join('\n');
}

/** Korte uitleg bij een meting in de factortabel. */
export const VERDICT_TEXT = {
  te_weinig_data: 'te weinig data',
  geen_variatie: 'geen variatie',
  voorspellend: 'voorspellend',
  averechts: 'werkt averechts',
  weinig: 'weinig voorspellend',
};
