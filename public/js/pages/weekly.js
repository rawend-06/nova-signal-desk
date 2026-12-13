// Weekrapport (fase 11): de week tot nu, en de bewaarde rapporten van zondagavond.
import { useEffect, useState } from 'preact/hooks';
import { api, html, fmtDateTime, fmtMoney, fmtPct, tone } from '../lib.js';

const list = (items) => items.map((c) => `${c.coin} ${fmtPct(c.pct)}`).join(', ');
const dmy = (d) => d.split('-').reverse().join('/');

function Report({ r }) {
  const m = r.market;
  return html`
    <h3>Markt (7 dagen)</h3>
    ${m.total
      ? html`<p class="small">BTC <span class=${tone(m.btcPct)}>${fmtPct(m.btcPct)}</span>, ETH <span class=${tone(m.ethPct)}>${fmtPct(m.ethPct)}</span>. ${m.up} van ${m.total} munten in de plus.</p>`
      : html`<p class="muted small">Geen 7-daagse koersgegevens beschikbaar.</p>`}
    ${m.fearGreed != null && html`<p class="small">Fear & Greed ${m.fearGreed} (${m.fearGreedLabel})</p>`}
    ${m.best.length > 0 && html`<p class="small">Sterkst: ${list(m.best)}<br />Zwakst: ${list(m.worst)}</p>`}
    <h3>Jouw portfolio</h3>
    ${r.portfolio
      ? html`<p class="small ${tone(r.portfolio.resultEur)}">${r.portfolio.resultEur >= 0 ? 'Winst' : 'Verlies'} ${fmtMoney(Math.abs(r.portfolio.resultEur))} (${fmtPct(r.portfolio.resultPct)})${r.portfolio.missing.length ? ` · zonder ${r.portfolio.missing.join(', ')}` : ''}</p>`
      : html`<p class="muted small">Geen posities deze week.</p>`}
    <h3>Hoe juist waren de signalen?</h3>
    ${r.accuracy.n
      ? html`<ul class="small">${Object.entries(r.accuracy.byAdvice).map(([advice, v]) => html`<li>${advice}: ${v.hits} van ${v.n} raak (na ${r.accuracy.hours} uur)</li>`)}</ul>`
      : html`<p class="muted small">Nog geen metingen deze week.</p>`}
    <h3>Wat de agent leerde</h3>
    <p class="small">${r.learned.length ? r.learned.map((v) => `Modelversie v${v.id}: ${v.changes} aanpassing(en).`).join(' ') : 'Het model is deze week niet aangepast.'}</p>
    ${r.reviews.length > 0 &&
    html`<h3>Uit je dagboek</h3>
      <ul class="small">${r.reviews.map((x) => html`<li>${x.type === 'buy' ? 'Aankoop' : 'Verkoop'} ${x.coin}, na ${x.days} dagen: koers ${fmtPct(x.changePct)} (${x.outcome})</li>`)}</ul>`}
    <h3>Volgende week</h3>
    ${r.events.length
      ? html`<ul class="small">${r.events.map((e) => html`<li>${fmtDateTime(e.date)} · ${e.label} (${e.coin ?? 'hele markt'}) ${e.url?.startsWith('https://') ? html`<a href=${e.url} target="_blank" rel="noopener noreferrer">${e.title}</a>` : e.title}</li>`)}</ul>`
      : html`<p class="muted small">Geen events met een datum in het nieuws gevonden.</p>`}
  `;
}

export function WeeklyView() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    api('/weekly').then(setData).catch((e) => setError(e.message));
  }, []);
  if (!data) return html`<p class=${error ? 'error' : 'muted'}>${error ?? 'Laden…'}</p>`;
  return html`
    <section class="card">
      <h2>Deze week (sinds ${dmy(data.current.weekStart)})</h2>
      <p class="muted small">Zondag om 19u komt dit ook als melding. Geen financieel advies.</p>
      <${Report} r=${data.current} />
    </section>
    ${data.reports.length > 0 &&
    html`<section class="card">
      <h2>Eerdere weekrapporten</h2>
      ${data.reports.map((r) => html`<details key=${r.weekStart}><summary>Week van ${dmy(r.weekStart)}</summary><${Report} r=${r} /></details>`)}
    </section>`}
  `;
}
