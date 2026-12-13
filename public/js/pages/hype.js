// Hype-modus (fase 13): aangekondigde lanceringen en de tokens die van dichtbij gevolgd worden.
import { useEffect, useState } from 'preact/hooks';
import { api, html, fmtAgo } from '../lib.js';
import { TokenList, short } from '../components/tokens.js';

const usd = (v) => (v == null ? 'onbekend' : `$ ${Math.round(v).toLocaleString('nl-BE')}`);
const ADDRESS = /^(0x[a-fA-F0-9]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/;

function Announcement({ a, onFollow }) {
  const o = a.official;
  return html`<article class="card">
    <h3>🔥 ${a.name} <span class="muted small">${fmtAgo(a.ts)} · ${a.mentions} berichten uit ${a.sources} bron(nen)</span></h3>
    <ul class="small">${a.headlines.map((h) => html`<li>${h.url ? html`<a href=${h.url} target="_blank" rel="noopener noreferrer">${h.title}</a>` : h.title} <span class="muted">(${h.source})</span></li>`)}</ul>
    ${o
      ? html`<p class="notice small break">Officieel contract (${o.chain}): ${o.address}</p>
          <p class="small">${o.verdict}${o.score != null ? ` Score ${o.score}/100.` : ''} In handen van de makers: ${o.creatorPct == null ? 'onbekend' : `${o.creatorPct.toFixed(1)}%`}. Unlock-schema: onbekend.</p>
          ${o.risks.length > 0 && html`<ul class="small">${o.risks.map((r) => html`<li>${r}</li>`)}</ul>`}
          <button class="btn btn-sm" onClick=${() => onFollow({ chain: o.chain, address: o.address, source: 'hype', hype: true })}>Volgen in hype-modus</button>`
      : html`<p class="notice warn small">Het officiële contractadres is niet met zekerheid te bepalen. Ik raad niets aan.</p>`}
    ${a.fakes.length > 0 &&
    html`<details><summary>Mogelijke nep-versies (${a.fakes.length})</summary>
      <ul class="small">${a.fakes.map((f) => html`<li class="break">${f.symbol} · ${f.chain} · ${short(f.address)} · liquiditeit ${usd(f.liquidityUsd)}</li>`)}</ul>
    </details>`}
  </article>`;
}

export function HypeView() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [address, setAddress] = useState('');
  const [chain, setChain] = useState('solana');
  const [sure, setSure] = useState(false);

  useEffect(() => {
    api('/tokens').then(setData).catch((e) => setError(e.message));
  }, []);
  const follow = async (body) => {
    setError(null);
    try {
      setData(await api('/tokens', { method: 'POST', body }));
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    }
  };
  const submit = async (e) => {
    e.preventDefault();
    const a = address.trim();
    if (!ADDRESS.test(a)) return setError('Dat is geen geldig contractadres.');
    if (await follow({ chain: a.startsWith('0x') ? chain : 'solana', address: a, confirmed: sure, hype: true })) {
      setAddress('');
      setSure(false);
    }
    return undefined;
  };

  if (!data) return html`<p class=${error ? 'error' : 'muted'}>${error ?? 'Laden…'}</p>`;
  const r = data.rules;
  const active = data.tokens.filter((t) => t.hype);
  return html`
    ${error && html`<p class="notice bad" role="alert">${error}</p>`}
    <section class="card">
      <h2>Hype-modus</h2>
      <p class="notice warn small">Vroege winst wordt vaak in de eerste minuten door bots gepakt. Instappen na een grote stijging is zeer riskant.</p>
      <p class="muted small">
        Hoogstens ${r.maxTokens} tokens tegelijk, elke paar minuten gecontroleerd, ${r.days} dagen lang. Je krijgt een alarm bij een trailing stop (standaard ${r.trailPct}%), wegvallend volume of
        liquiditeit, veel verkopen, makers die verkopen, dalende aandacht of een naderende unlock. Jij beslist; de app doet niets zelf.
      </p>
      <form class="form-grid" onSubmit=${submit} novalidate>
        <label>Contractadres<input autocomplete="off" spellcheck="false" maxlength="60" value=${address} onInput=${(e) => setAddress(e.currentTarget.value)} /></label>
        ${address.trim().startsWith('0x') && html`<label>Blockchain<select value=${chain === 'solana' ? 'ethereum' : chain} onChange=${(e) => setChain(e.currentTarget.value)}>
          ${data.chains.filter((c) => c.key !== 'solana').map((c) => html`<option value=${c.key}>${c.label}</option>`)}
        </select></label>`}
        <label class="check"><input type="checkbox" checked=${sure} onChange=${(e) => setSure(e.currentTarget.checked)} /> Ik heb dit adres zelf op de officiële bron gezien</label>
        <div class="form-foot"><button class="btn btn-primary" disabled=${!address.trim()}>Volgen in hype-modus</button></div>
      </form>
    </section>
    <${TokenList} tokens=${active} onData=${setData} onError=${setError} empty="Geen tokens in hype-modus." />
    <section class="card">
      <h2>Aangekondigde lanceringen</h2>
      ${data.announcements.length === 0 && html`<p class="muted small">Nog niets gevonden. Gezocht wordt in het verzamelde nieuws, Reddit en Bluesky op: ${r.names.join(', ')}.</p>`}
    </section>
    <div class="positions">${data.announcements.map((a) => html`<${Announcement} key=${`${a.name}:${a.ts}`} a=${a} onFollow=${follow} />`)}</div>
  `;
}
