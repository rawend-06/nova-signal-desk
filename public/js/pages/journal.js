// Trading-dagboek (fase 11): waarom je iets deed, en hoe dat na 7 en 30 dagen uitpakte.
import { useEffect, useState } from 'preact/hooks';
import { api, html, fmtPct, tone } from '../lib.js';

const OUTCOME = { goed: ['badge-good', 'viel goed uit'], slecht: ['badge-bad', 'viel slecht uit'], neutraal: ['badge-muted', 'weinig veranderd'] };
const dmy = (d) => d.split('-').reverse().join('/');
const qty = (v) => v.toLocaleString('nl-BE', { maximumFractionDigits: 8 });

function Review({ r }) {
  let text;
  if (r.pending) text = html`<span class="muted">vanaf ${dmy(r.due)}</span>`;
  else if (r.noData) text = html`<span class="muted">geen koersgegevens van die periode</span>`;
  else text = html`<span class=${tone(r.changePct)}>${fmtPct(r.changePct)}</span> <span class="badge ${OUTCOME[r.outcome][0]}">${OUTCOME[r.outcome][1]}</span>`;
  return html`<div class="review">
    <p class="small"><strong>Na ${r.days} dagen:</strong> ${text}</p>
    ${r.good?.length > 0 && html`<ul class="small">${r.good.map((t) => html`<li>✅ ${t}</li>`)}</ul>`}
    ${r.bad?.length > 0 && html`<ul class="small">${r.bad.map((t) => html`<li>🟠 ${t}</li>`)}</ul>`}
  </div>`;
}

function Entry({ e, onSave }) {
  const [note, setNote] = useState(e.note ?? '');
  const [busy, setBusy] = useState(false);
  const changed = note.trim() !== (e.note ?? '');
  const submit = async (ev) => {
    ev.preventDefault();
    setBusy(true);
    await onSave(e.id, note.trim());
    setBusy(false);
  };
  return html`<article class="card">
    <h3>${e.type === 'buy' ? 'Gekocht' : 'Verkocht'} ${qty(e.quantity)} <a href=${`#/munt/${e.coin}`}>${e.coin}</a> <span class="muted small">${dmy(e.date)}</span></h3>
    <p class="muted small">Toen: ${e.runUpPct == null ? 'koersverloop onbekend' : `${fmtPct(e.runUpPct)} in de week ervoor`} · signaal ${e.advice ?? 'onbekend'}</p>
    <form onSubmit=${submit}>
      <label>Waarom deed je dit?<textarea maxlength="280" rows="2" value=${note} onInput=${(ev) => setNote(ev.currentTarget.value)}></textarea></label>
      ${changed && html`<button class="btn btn-sm" disabled=${busy}>Bewaren</button>`}
    </form>
    ${e.reviews.map((r) => html`<${Review} r=${r} />`)}
  </article>`;
}

export function JournalView() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    api('/journal').then(setData).catch((e) => setError(e.message));
  }, []);
  const save = async (id, note) => {
    setError(null);
    try {
      setData(await api(`/journal/${id}/note`, { method: 'PUT', body: { note } }));
    } catch (e) {
      setError(e.message);
    }
  };
  if (!data) return html`<p class=${error ? 'error' : 'muted'}>${error ?? 'Laden…'}</p>`;
  return html`
    ${error && html`<p class="notice bad" role="alert">${error}</p>`}
    <section class="card">
      <h2>Patronen in je keuzes</h2>
      ${data.patterns.length
        ? html`<ul class="small">${data.patterns.map((p) => html`<li>${p.text}</li>`)}</ul>`
        : html`<p class="muted small">${data.enough ? 'Geen duidelijk patroon gevonden.' : 'Nog te weinig aankopen en verkopen om een patroon te zien (minstens 5).'}</p>`}
      <p class="muted small">Vaste regels op jouw transacties, de koersen en de signalen van toen. Een goede uitkomst is niet hetzelfde als een goede beslissing.</p>
    </section>
    ${data.entries.length === 0 && html`<section class="card"><p class="muted">Nog geen transacties. Voer ze in bij <a href="#/portfolio">Echte posities</a>.</p></section>`}
    <div class="positions">${data.entries.map((e) => html`<${Entry} key=${e.id} e=${e} onSave=${save} />`)}</div>
  `;
}
