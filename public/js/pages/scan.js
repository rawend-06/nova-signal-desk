// Scam-check voor meme coins en nieuwe tokens (fase 11).
import { useEffect, useState } from 'preact/hooks';
import { api, html, fmtAgo } from '../lib.js';

const ICON = { ok: '✅', warn: '🟠', bad: '🔴', unknown: '⚪' };
const TONE = { hoog: 'bad', verhoogd: 'warn', geen_vlaggen: '', onbekend: 'warn' };
const ADDRESS = /^(0x[a-fA-F0-9]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/;
const usd = (v) => (v == null ? 'onbekend' : `$ ${Math.round(v).toLocaleString('nl-BE')}`);
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;

function Result({ r }) {
  if (r.native) return html`<section class="card"><h2>${r.coin}</h2><p class="notice">${r.verdict}</p></section>`;
  return html`<section class="card">
    <h2>${r.coin ?? r.symbol ?? 'Token'} <span class="muted small">${r.name ?? ''} · ${r.chainLabel}</span></h2>
    <p class=${`notice ${TONE[r.level]}`}>${r.verdict}${r.score != null ? ` Risicoscore ${r.score}/100.` : ''}</p>
    <ul class="reasons">
      ${r.checks.map((c) => html`<li><span aria-hidden="true">${ICON[c.level]}</span> <strong>${c.label}</strong><br /><span class="small">${c.text}</span></li>`)}
    </ul>
    ${!r.complete && html`<p class="notice warn small">Niet alles kon gecontroleerd worden. Een ontbrekende controle is geen goed teken.</p>`}
    <p class="muted small break">Contract: ${r.address} · gecontroleerd ${fmtAgo(r.ts)}${r.stale ? ' (oude uitslag: de bronnen reageren niet)' : ''} · bronnen: GoPlus, DexScreener, GeckoTerminal.</p>
    <p class="muted small">Een automatische controle mist dingen. Geen financieel advies. Jij beslist.</p>
  </section>`;
}

export function ScanView() {
  const [info, setInfo] = useState(null);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/scam').then(setInfo).catch((e) => setError(e.message));
  }, []);
  const act = async (fn) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const check = (body) => {
    setResult(null);
    return act(async () => {
      setResult((await api('/scam/check', { method: 'POST', body })).result);
      setFound(null);
    });
  };
  const submit = (e) => {
    e.preventDefault();
    const q = query.trim();
    setResult(null);
    setFound(null);
    if (ADDRESS.test(q)) return check({ address: q });
    return act(async () => setFound((await api('/scam/search', { method: 'POST', body: { query: q } })).results));
  };

  return html`
    <section class="card">
      <h2>Scam-check</h2>
      <p class="muted small">Plak een contractadres (het zekerste) of zoek op naam. Van veel tokens bestaan namaakversies met dezelfde naam: vergelijk het adres met de officiële bron.</p>
      <form class="form-grid" onSubmit=${submit} novalidate>
        <label>Contractadres of naam<input autocomplete="off" spellcheck="false" maxlength="60" value=${query} onInput=${(e) => setQuery(e.currentTarget.value)} /></label>
        <div class="form-foot"><button class="btn btn-primary" disabled=${busy || query.trim().length < 2}>${busy ? 'Bezig…' : 'Controleren'}</button></div>
      </form>
      ${info?.coins.length > 0 &&
      html`<p class="small">Gevolgde meme coins:</p>
        <p class="filters">${info.coins.map((c) => html`<button class="chip" disabled=${busy} onClick=${() => check({ coin: c.symbol })}>${c.symbol}</button>`)}</p>`}
    </section>
    ${error && html`<p class="notice bad" role="alert">${error}</p>`}
    ${found &&
    html`<section class="card">
      <h2>Welk token bedoel je?</h2>
      ${found.length === 0
        ? html`<p class="muted">Niets gevonden op de ondersteunde blockchains.</p>`
        : html`<ul class="tx-list">${found.map(
            (t) => html`<li>
              <div><strong>${t.symbol}</strong> <span class="small">${t.name} · ${t.chainLabel}</span><span class="muted small break">${short(t.address)} · liquiditeit ${usd(t.liquidityUsd)}</span></div>
              <button class="btn btn-sm" disabled=${busy} onClick=${() => check({ address: t.address, chain: t.chain })}>Controleer</button>
            </li>`,
          )}</ul>`}
    </section>`}
    ${result && html`<${Result} r=${result} />`}
    ${!result && info?.recent.length > 0 &&
    html`<section class="card">
      <h2>Eerder gecontroleerd</h2>
      <ul class="tx-list">${info.recent.map(
        (r) => html`<li>
          <div><strong>${r.symbol ?? short(r.address)}</strong> <span class="small">${r.verdict}</span><span class="muted small">${r.chainLabel} · ${fmtAgo(r.ts)}</span></div>
          <button class="btn btn-sm" onClick=${() => setResult(r)}>Bekijk</button>
        </li>`,
      )}</ul>
    </section>`}
  `;
}
