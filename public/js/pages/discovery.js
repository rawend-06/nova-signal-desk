// Nieuwe munten (fase 12): alles wat de radar gezien heeft, met de reden waarom iets afgekeurd werd.
import { useEffect, useState } from 'preact/hooks';
import { api, html, fmtAgo, fmtPct } from '../lib.js';
import { short } from '../components/tokens.js';

const BADGE = { oplichting: ['badge-bad', '🔴 Waarschijnlijk oplichting'], hoog_risico: ['badge-warn', '⚠️ Hoog risico'], interessant: ['badge-info', '🟡 Interessant om te volgen'] };
const FILTERS = [
  ['interessant', '🟡 Interessant'],
  [null, 'Alle beoordeelde'],
  ['afgekeurd', 'Genegeerd'],
];
const usd = (v) => `$ ${Math.round(v).toLocaleString('nl-BE')}`;

function Judged({ t, followed, onFollow }) {
  const d = t.data;
  return html`<article class="card">
    <header class="page-head tight">
      <h2>${t.symbol || short(t.address)} <span class="muted small">${t.name ?? ''} · ${t.chain}</span></h2>
      <span class="badge ${BADGE[t.verdict][0]}">${BADGE[t.verdict][1]}</span>
    </header>
    <p class="muted small">Beoordeeld ${fmtAgo(t.checkedAt)} · risicoscore scam-check ${d.scamScore ?? 'onbekend'}</p>
    <h3>Waarom</h3>
    <ul class="small">${d.why.map((w) => html`<li>${w}</li>`)}</ul>
    <h3>Grootste risico's</h3>
    <ul class="small">${d.risks.map((r) => html`<li>${r}</li>`)}</ul>
    <p class="notice warn small">${d.advice}</p>
    <p class="muted small break">Contract: ${t.address}</p>
    <p class="row-actions">
      ${followed
        ? html`<a class="small" href="#/dashboard/watchlist">Staat op je watchlist →</a>`
        : html`<button class="btn btn-sm" onClick=${() => onFollow(t)}>Op watchlist zetten</button>`}
      <a class="small" href=${`https://dexscreener.com/${t.chain}/${t.address}`} target="_blank" rel="noopener noreferrer">Bekijk op DexScreener</a>
    </p>
  </article>`;
}

export function DiscoveryView() {
  const [data, setData] = useState(null);
  const [tokens, setTokens] = useState([]);
  const [filter, setFilter] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  const load = () => api('/discovery').then(setData).catch((e) => setError(e.message));
  useEffect(() => {
    load();
    api('/tokens').then((r) => setTokens(r.tokens)).catch(() => {});
  }, []);
  const follow = async (t) => {
    setError(null);
    try {
      setTokens((await api('/tokens', { method: 'POST', body: { chain: t.chain, address: t.address, source: 'radar' } })).tokens);
    } catch (e) {
      setError(e.message);
    }
  };
  const search = async () => {
    setError(null);
    try {
      await api('/discovery/run', { method: 'POST' });
      setNotice('De radar is gestart. Ververs over een minuutje.');
      setTimeout(load, 45_000);
    } catch (e) {
      setError(e.message);
    }
  };

  if (!data) return html`<p class=${error ? 'error' : 'muted'}>${error ?? 'Laden…'}</p>`;
  const c = data.counts;
  const r = data.rules;
  const followed = new Set(tokens.map((t) => `${t.chain}:${t.address}`));
  const list = filter === 'afgekeurd' ? [] : data.judged.filter((t) => !filter || t.verdict === filter);
  const measured = data.outcomes.filter((o) => o.n);
  return html`
    ${error && html`<p class="notice bad" role="alert">${error}</p>`}
    ${notice && html`<p class="notice" role="status">${notice}</p>`}
    <section class="card">
      <h2>Nieuwe munten</h2>
      <p class="notice warn small">De meeste nieuwe tokens verliezen binnen korte tijd het grootste deel van hun waarde. Niets hier is een aankoopadvies.</p>
      <p class="small">
        Gezien: ${Object.values(c).reduce((a, b) => a + b, 0)} · wacht op ${r.minAgeHours} uur: ${c.wacht ?? 0} · wacht op controle: ${c.kandidaat ?? 0} · beoordeeld: ${c.beoordeeld ?? 0} · genegeerd: ${c.afgekeurd ?? 0}
      </p>
      <p class="muted small">
        Grof filter: minstens ${usd(r.filter.liquidityUsd)} liquiditeit, ${usd(r.filter.volume24hUsd)} volume per dag en ${r.filter.holders} houders.
        Melding alleen voor 🟡, hoogstens ${r.maxAlertsPerDay} per dag.${data.strictness > 1 ? ` De leer-job zet de 🟡-drempels op ×${data.strictness.toFixed(2)}.` : ''}
      </p>
      ${measured.length > 0 && html`<p class="small">Hoe deden de 🟡-munten het? ${measured.map((o) => `na ${o.days} d: mediaan ${fmtPct(o.median)} (${o.n})`).join(' · ')}</p>`}
      <button class="btn btn-sm" onClick=${search} disabled=${!data.enabled}>Nu zoeken</button>
      <div class="filters" role="group" aria-label="Toon">
        ${FILTERS.map(([key, label]) => html`<button class=${`chip ${filter === key ? 'on' : ''}`} aria-pressed=${filter === key} onClick=${() => setFilter(key)}>${label}</button>`)}
      </div>
    </section>
    ${filter === 'afgekeurd'
      ? html`<section class="card">
          <h2>Genegeerd, en waarom</h2>
          ${data.rejected.length === 0
            ? html`<p class="muted small">Nog niets afgekeurd.</p>`
            : html`<ul class="tx-list">${data.rejected.map((t) => html`<li><div><strong>${t.symbol || short(t.address)}</strong> <span class="muted small">${t.chain} · ${fmtAgo(t.checkedAt)}</span><span class="small">${t.reason}</span></div></li>`)}</ul>`}
        </section>`
      : html`${list.length === 0 && html`<section class="card"><p class="muted">Nog niets in deze lijst. Een nieuwe munt wordt pas na ${r.minAgeHours} uur beoordeeld.</p></section>`}
        <div class="positions">${list.map((t) => html`<${Judged} key=${`${t.chain}:${t.address}`} t=${t} followed=${followed.has(`${t.chain}:${t.address}`)} onFollow=${follow} />`)}</div>`}
  `;
}
