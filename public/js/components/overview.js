// Overzichtstabel van alle munten met sorteren en filteren (fase 6).
import { useMemo, useState } from 'preact/hooks';
import { html, fmtAgo, fmtUsd, fmtPct, priceUnit, tone } from '../lib.js';
import { AdviceBadge, num, pct, riskWord, riskClass } from './signals.js';
import { Term } from './term.js';

const ADVICE_ORDER = { 'KOPEN OVERWEGEN': 0, WACHTEN: 1, VERMIJDEN: 2 };

const FILTERS = [
  { key: 'alle', label: 'Alle', test: () => true },
  { key: 'kopen', label: 'Kopen overwegen', test: (c) => c.advice === 'KOPEN OVERWEGEN' },
  { key: 'wachten', label: 'Wachten', test: (c) => c.advice === 'WACHTEN' },
  { key: 'vermijden', label: 'Vermijden', test: (c) => c.advice === 'VERMIJDEN' },
  { key: 'meme', label: 'Meme coins', test: (c) => c.meme },
  { key: 'groot', label: 'Grote munten', test: (c) => !c.meme },
  { key: 'positief', label: 'Positief sentiment', test: (c) => c.sentiment && c.sentiment.score >= 15 },
];

// Waarde waarop gesorteerd wordt; null (geen data) komt altijd onderaan.
const SORTERS = {
  munt: (c) => c.coin,
  advies: (c) => (c.advice == null ? null : ADVICE_ORDER[c.advice]),
  score: (c) => c.score,
  betrouwbaarheid: (c) => c.confidence,
  risico: (c) => c.risk,
  prijs: (c) => c.price,
  '24u': (c) => c.change24hPct,
  sentiment: (c) => c.sentiment?.score ?? null,
};

/** Pijl voor het sentiment van Pulse (-100 … +100); geen pijl bij te weinig berichten. */
export function SentimentArrow({ s }) {
  if (!s) return html`<span class="muted" title="Te weinig berichten voor een sentiment-score">—</span>`;
  const [arrow, cls, word] = s.score >= 15 ? ['↑', 'pos', 'positief'] : s.score <= -15 ? ['↓', 'neg', 'negatief'] : ['→', 'muted', 'neutraal'];
  return html`<span class=${cls} title=${`Sentiment ${word}: ${num(s.score)} (betrouwbaarheid ${pct(s.confidence)})`}>${arrow} ${num(s.score)}</span>`;
}

export function OverviewTable({ data }) {
  const [filter, setFilter] = useState('alle');
  const [sort, setSort] = useState({ key: 'advies', dir: 1 });
  const [query, setQuery] = useState('');

  const rows = useMemo(() => {
    if (!data) return [];
    const test = FILTERS.find((f) => f.key === filter).test;
    const q = query.trim().toLowerCase();
    const get = SORTERS[sort.key];
    return data.coins
      .filter((c) => test(c) && (!q || c.coin.toLowerCase().includes(q) || c.name.toLowerCase().includes(q)))
      .sort((a, b) => {
        const x = get(a);
        const y = get(b);
        if (x == null && y == null) return a.coin.localeCompare(b.coin);
        if (x == null) return 1;
        if (y == null) return -1;
        const d = typeof x === 'string' ? x.localeCompare(y) : x - y;
        // Bij gelijke waarde (bv. dezelfde adviesklasse): sterkste score eerst.
        return d !== 0 ? d * sort.dir : (b.score ?? -Infinity) - (a.score ?? -Infinity);
      });
  }, [data, filter, sort, query]);

  if (!data) return html`<section class="card"><h2>Alle munten</h2><p class="muted">Laden…</p></section>`;

  const th = (k, children, title) => html`<th
    class="sortable"
    aria-sort=${sort.key === k ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}
    title=${title}
    ><button class="th-btn" onClick=${() => setSort((s) => (s.key === k ? { key: k, dir: -s.dir } : { key: k, dir: k === 'munt' || k === 'advies' || k === 'risico' ? 1 : -1 }))}>
      ${children}${sort.key === k ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}
    </button></th>`;

  const go = (coin) => {
    location.hash = `#/munt/${coin}`;
  };

  return html`<section class="card">
    <h2>Alle munten</h2>
    <p class="muted small">
      Signalen: ${data.signalsTs ? fmtAgo(data.signalsTs) : 'nog geen'} · Koersen: ${data.marketTs ? fmtAgo(data.marketTs) : 'nog geen'} ·
      Sentiment: ${data.pulseTs ? fmtAgo(data.pulseTs) : 'nog geen'}. Tik op een munt voor de grafiek en details.
    </p>
    <div class="filters" role="group" aria-label="Filter">
      ${FILTERS.map((f) => html`<button class=${`chip ${filter === f.key ? 'on' : ''}`} aria-pressed=${filter === f.key} onClick=${() => setFilter(f.key)}>${f.label}</button>`)}
    </div>
    <input class="search" type="search" placeholder="Zoek een munt…" aria-label="Zoek een munt" value=${query} onInput=${(e) => setQuery(e.currentTarget.value)} />
    <div class="table-wrap">
      <table class="overview">
        <thead>
          <tr>
            ${th('munt', 'Munt')}
            ${th('advies', 'Advies')}
            ${th('score', 'Score', 'Eindscore -100 … +100')}
            ${th('betrouwbaarheid', 'Betrouwbaar')}
            ${th('risico', 'Risico')}
            ${th('prijs', `Prijs (${priceUnit()})`)}
            ${th('24u', '24u')}
            ${th('sentiment', 'Sentiment', 'Sentiment uit nieuws en berichten (Pulse)')}
          </tr>
        </thead>
        <tbody>
          ${rows.map(
            (c) => html`<tr class="clickable" onClick=${() => go(c.coin)}>
              <td><a href=${`#/munt/${c.coin}`} onClick=${(e) => e.stopPropagation()}><strong>${c.coin}</strong></a>${c.meme ? html` <span class="badge badge-warn" title="Meme coin: hoger risico">meme</span>` : ''}<div class="muted small">${c.name}</div></td>
              <td><${AdviceBadge} advice=${c.advice} /></td>
              <td class=${c.score > 0 ? 'pos' : c.score < 0 ? 'neg' : ''}>${num(c.score)}</td>
              <td>${c.advice ? html`${c.confidenceLevel} <span class="muted small">${pct(c.confidence)}</span>` : '—'}</td>
              <td class=${riskClass(c.risk)}>${c.risk == null ? '—' : riskWord(c.risk)}</td>
              <td>${fmtUsd(c.price)}</td>
              <td class=${tone(c.change24hPct)}>${fmtPct(c.change24hPct)}</td>
              <td><${SentimentArrow} s=${c.sentiment} /></td>
            </tr>`,
          )}
          ${rows.length === 0 && html`<tr><td colspan="8" class="muted">Geen munten voor dit filter.</td></tr>`}
        </tbody>
      </table>
    </div>
    <p class="muted small">${rows.length} van ${data.coins.length} munten · KOPEN OVERWEGEN vanaf score ${data.thresholds.buy}, VERMIJDEN vanaf ${data.thresholds.avoid}.</p>
    <p class="muted small term-legend">
      Wat betekent …
      <span>score <${Term} k="score" /></span>
      <span>betrouwbaarheid <${Term} k="betrouwbaarheid" /></span>
      <span>risico <${Term} k="risico" /></span>
      <span>sentiment <${Term} k="sentiment" /></span>
      <span>meme coin <${Term} k="meme" /></span>
    </p>
  </section>`;
}
