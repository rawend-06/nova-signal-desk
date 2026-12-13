// Gevolgde tokens (fase 12 en 13): koers, hype-modus, eigen aankoopprijs en verkoopalarmen.
import { useState } from 'preact/hooks';
import { api, html, fmtAgo, fmtDateTime, fmtUsd, priceUnit } from '../lib.js';
import { parseNumber } from '../numbers.js';

const OFFICIAL = { officieel: ['badge-good', 'officieel contract'], bevestigd: ['badge-info', 'door jou bevestigd'], onbekend: ['badge-warn', 'echtheid niet nagegaan'] };
export const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const dmy = (ms) => new Date(ms).toLocaleDateString('nl-BE');

function Position({ t, onSave }) {
  const [price, setPrice] = useState('');
  const [currency, setCurrency] = useState(priceUnit());
  const [date, setDate] = useState('');
  const [trail, setTrail] = useState(String(t.trailPct).replace('.', ','));
  const [unlock, setUnlock] = useState(t.unlockDate ?? '');
  const [error, setError] = useState(null);
  const submit = (e) => {
    e.preventDefault();
    const entryPrice = price.trim() ? parseNumber(price) : null;
    const trailPct = parseNumber(trail);
    if (price.trim() && !(entryPrice > 0)) return setError('Vul een prijs groter dan 0 in.');
    if (!(trailPct >= 5 && trailPct <= 60)) return setError('Trailing stop: tussen 5 en 60%.');
    setError(null);
    return onSave({ entryPrice, currency, entryDate: date || null, trailPct, unlockDate: unlock || null });
  };
  return html`<form class="form-grid" onSubmit=${submit} novalidate>
    <label>Mijn aankoopprijs<input inputmode="decimal" autocomplete="off" placeholder="niet gekocht" value=${price} onInput=${(e) => setPrice(e.currentTarget.value)} /></label>
    <label>Valuta<select value=${currency} onChange=${(e) => setCurrency(e.currentTarget.value)}><option value="EUR">Euro (€)</option><option value="USD">Dollar ($)</option></select></label>
    <label>Gekocht op<input type="date" value=${date} onInput=${(e) => setDate(e.currentTarget.value)} /></label>
    <label>Trailing stop (%)<input inputmode="decimal" autocomplete="off" value=${trail} onInput=${(e) => setTrail(e.currentTarget.value)} /></label>
    <label>Unlock-datum (als je die kent)<input type="date" value=${unlock} onInput=${(e) => setUnlock(e.currentTarget.value)} /></label>
    <div class="form-foot"><button class="btn btn-sm">Bewaren</button></div>
    ${error && html`<p class="error small" role="alert">${error}</p>`}
  </form>`;
}

export function TokenList({ tokens, onData, onError, empty }) {
  const act = async (path, method, body) => {
    onError(null);
    try {
      onData(await api(path, { method, body }));
    } catch (e) {
      onError(e.message);
    }
  };
  if (!tokens.length) return empty ? html`<p class="muted small">${empty}</p>` : null;
  return html`<div class="positions">
    ${tokens.map(
      (t) => html`<article class="card" key=${t.id}>
        <header class="page-head tight">
          <h2>${t.symbol ?? short(t.address)} <span class="muted small">${t.name ?? ''} · ${t.chain}</span></h2>
          ${t.hype ? html`<span class="badge badge-warn">🔥 hype-modus</span>` : ''}
        </header>
        <p>${fmtUsd(t.priceUsd)} <span class="muted small">${priceUnit()}${t.priceTs ? ` · ${fmtAgo(t.priceTs)}` : ''}</span></p>
        <p class="small muted break"><span class="badge ${OFFICIAL[t.official][0]}">${OFFICIAL[t.official][1]}</span> ${t.address}</p>
        ${t.entryUsd && html`<p class="small">Jouw aankoop: ${fmtUsd(t.entryUsd)} ${priceUnit()} · trailing stop ${t.trailPct}% onder ${fmtUsd(t.highUsd)}</p>`}
        ${t.hype && html`<p class="small muted">Van dichtbij gevolgd tot ${dmy(t.hypeUntil)}.</p>`}
        ${t.alerts.length > 0 && html`<ul class="small">${t.alerts.map((a) => html`<li>🚨 <span class="muted">${fmtDateTime(a.ts)}</span> ${a.text}</li>`)}</ul>`}
        <details><summary>Ik heb dit token / instellingen</summary>
          <${Position} t=${t} onSave=${(body) => act(`/tokens/${t.id}/position`, 'PUT', body)} />
        </details>
        <p class="row-actions">
          <button class="btn btn-sm" onClick=${() => act(`/tokens/${t.id}/hype`, 'PUT', { on: !t.hype })}>${t.hype ? 'Hype-modus uit' : 'Hype-modus aan'}</button>
          <button class="btn btn-sm btn-ghost" onClick=${() => act(`/tokens/${t.id}`, 'DELETE')}>Niet meer volgen</button>
        </p>
      </article>`,
    )}
  </div>`;
}
