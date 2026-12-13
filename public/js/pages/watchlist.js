// Watchlist met prijsalarmen (fase 11): munten volgen die je niet hebt.
import { useEffect, useState } from 'preact/hooks';
import { api, html, fmtDateTime, fmtPct, fmtUsd, priceUnit, tone } from '../lib.js';
import { AdviceBadge } from '../components/signals.js';
import { TokenList } from '../components/tokens.js';
import { parseNumber } from '../numbers.js';

const TYPES = [
  ['below', 'Koers zakt onder'],
  ['above', 'Koers stijgt boven'],
  ['change', 'Koers verandert (%)'],
  ['signal', 'Advies verandert'],
];

function AlertForm({ coin, onAdd }) {
  const [type, setType] = useState('below');
  const [value, setValue] = useState('');
  const [currency, setCurrency] = useState(priceUnit());
  const submit = async (e) => {
    e.preventDefault();
    const needs = type !== 'signal';
    const n = needs ? parseNumber(value) : null;
    const price = type === 'below' || type === 'above';
    if (await onAdd({ coin, type, value: n, currency: price ? currency : null }, needs && !(n > 0))) setValue('');
  };
  return html`<form class="form-grid" onSubmit=${submit} novalidate>
    <label>Alarm als<select value=${type} onChange=${(e) => setType(e.currentTarget.value)}>${TYPES.map(([k, l]) => html`<option value=${k}>${l}</option>`)}</select></label>
    ${type !== 'signal' && html`<label>${type === 'change' ? 'Percentage' : 'Prijs'}<input inputmode="decimal" autocomplete="off" value=${value} onInput=${(e) => setValue(e.currentTarget.value)} /></label>`}
    ${(type === 'below' || type === 'above') && html`<label>Valuta<select value=${currency} onChange=${(e) => setCurrency(e.currentTarget.value)}><option value="EUR">Euro (€)</option><option value="USD">Dollar ($)</option></select></label>`}
    <div class="form-foot"><button class="btn btn-sm">Alarm toevoegen</button></div>
  </form>`;
}

export function WatchlistView() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [coin, setCoin] = useState('');
  const [tokens, setTokens] = useState([]);

  useEffect(() => {
    api('/watch').then(setData).catch((e) => setError(e.message));
    api('/tokens').then((r) => setTokens(r.tokens)).catch(() => {});
  }, []);
  const act = async (path, method, body) => {
    setError(null);
    try {
      setData(await api(path, { method, body }));
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    }
  };
  const follow = async (e) => {
    e.preventDefault();
    if (coin && (await act(`/watch/coins/${coin}`, 'PUT'))) setCoin('');
  };
  const addAlert = (body, invalid) => {
    if (!invalid) return act('/watch/alerts', 'POST', body);
    setError('Vul een getal groter dan 0 in.');
    return false;
  };

  if (!data) return html`<p class=${error ? 'error' : 'muted'}>${error ?? 'Laden…'}</p>`;
  const listed = new Set(data.items.map((i) => i.coin));
  return html`
    ${error && html`<p class="notice bad" role="alert">${error}</p>`}
    <section class="card">
      <h2>Watchlist</h2>
      <p class="muted small">Munten die je wil volgen zonder ze te hebben. Alarmen komen via Telegram of een pushmelding. Dat kan ook in de <a href="#/chat">chat</a>: "Stuur me een bericht als ETH onder 2200 zakt."</p>
      <form class="form-grid" onSubmit=${follow}>
        <label>Munt<select value=${coin} onChange=${(e) => setCoin(e.currentTarget.value)}>
          <option value="">Kies…</option>
          ${data.coins.filter((c) => !listed.has(c.symbol)).map((c) => html`<option value=${c.symbol}>${c.symbol} — ${c.name}</option>`)}
        </select></label>
        <div class="form-foot"><button class="btn btn-primary">Volgen</button></div>
      </form>
    </section>
    ${data.items.length === 0 && html`<section class="card"><p class="muted">Je volgt nog geen munten.</p></section>`}
    <div class="positions">
      ${data.items.map(
        (i) => html`<article class="card" key=${i.coin}>
          <header class="page-head tight">
            <h2><a href=${`#/munt/${i.coin}`}>${i.coin}</a> <span class="muted small">${i.name}</span> ${i.meme ? html`<span class="badge badge-warn">meme</span>` : ''}</h2>
            <${AdviceBadge} advice=${i.advice} />
          </header>
          <p>${fmtUsd(i.priceUsd)} <span class="muted small">${priceUnit()}</span> <span class=${tone(i.change24hPct)}>${fmtPct(i.change24hPct)}</span> <span class="muted small">24u${i.priceStale ? ' · koers verouderd' : ''}</span></p>
          ${i.alerts.length > 0 &&
          html`<ul class="tx-list">
            ${i.alerts.map(
              (a) => html`<li>
                <div><span class="small">🔔 ${a.text}</span>${a.triggeredAt && html`<span class="muted small">afgegaan ${fmtDateTime(a.triggeredAt)}</span>`}</div>
                <span class="row-actions">
                  ${a.triggeredAt && html`<button class="btn btn-sm" onClick=${() => act(`/watch/alerts/${a.id}/rearm`, 'POST')}>Weer aanzetten</button>`}
                  <button class="btn btn-sm btn-ghost" onClick=${() => act(`/watch/alerts/${a.id}`, 'DELETE')} aria-label=${`Verwijder alarm ${a.text}`}>Verwijderen</button>
                </span>
              </li>`,
            )}
          </ul>`}
          <details><summary>Nieuw alarm</summary><${AlertForm} coin=${i.coin} onAdd=${addAlert} /></details>
          <button class="btn btn-sm btn-ghost" onClick=${() => act(`/watch/coins/${i.coin}`, 'DELETE')}>Niet meer volgen</button>
        </article>`,
      )}
    </div>
    ${tokens.length > 0 &&
    html`<h2>Gevolgde tokens</h2>
      <${TokenList} tokens=${tokens} onData=${(r) => setTokens(r.tokens)} onError=${setError} />`}
  `;
}
