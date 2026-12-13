// Nepgeld-modus (fase 14): de automatische rekening die de signalen volgt, en een oefenrekening voor jezelf.
import { useEffect, useState } from 'preact/hooks';
import { api, html, fmtAgo, fmtDateTime, fmtUsd, priceSymbol, tone } from '../lib.js';
import { parseNumber } from '../numbers.js';
import { eur, signedEur, signedPct } from './portfolio.js';

const REASON = { signaal: 'koopsignaal', stop: 'stop-loss geraakt', invalidatie: 'signaal vervallen', vermijden: 'advies VERMIJDEN', zelf: 'zelf' };

function Result({ a }) {
  return html`<dl class="kv">
    <dt>Waarde nu</dt><dd><strong>${eur(a.totalEur)}</strong> <span class="muted small">(start ${eur(a.startEur)}, ${Math.floor(a.days)} dag(en) geleden)</span></dd>
    <dt>Resultaat</dt><dd class=${tone(a.returnPct)}>${signedPct(a.returnPct)}</dd>
    <dt>BTC kopen en houden</dt><dd>${a.btcHoldEur == null ? '—' : html`${eur(a.btcHoldEur)} <span class=${tone(a.btcReturnPct)}>(${signedPct(a.btcReturnPct)})</span>`}</dd>
    <dt>Grootste daling</dt><dd>${a.maxDrawdownPct > 0.05 ? signedPct(-a.maxDrawdownPct) : '0%'}</dd>
    <dt>Afgesloten trades</dt><dd>${a.closedTrades}${a.closedTrades ? `, waarvan ${a.wins} met winst` : ''}</dd>
    <dt>Betaalde kosten</dt><dd>${eur(a.feesEur)}</dd>
    <dt>Nepgeld in kas</dt><dd>${eur(a.cashEur)}</dd>
  </dl>`;
}

function Positions({ a, onSell, busy }) {
  if (!a.positions.length) return html`<p class="muted small">Geen open nep-posities.</p>`;
  return html`<ul class="tx-list">
    ${a.positions.map(
      (p) => html`<li>
        <div>
          <strong><a href=${`#/munt/${p.coin}`}>${p.coin}</a> ${eur(p.valueEur)}</strong>
          <span class="small ${tone(p.pnlEur)}">${signedEur(p.pnlEur)} (${signedPct(p.pnlPct)})</span>
          <span class="muted small">Gekocht ${fmtDateTime(p.openedAt)}${p.stopUsd != null ? ` · stop ${priceSymbol()} ${fmtUsd(p.stopUsd)}` : ''}${p.priceStale ? ' · koers verouderd' : ''}</span>
        </div>
        ${onSell && html`<span class="row-actions">
          <button class="btn btn-sm" disabled=${busy} onClick=${() => onSell(p.coin, 50)}>Verkoop helft</button>
          <button class="btn btn-sm" disabled=${busy} onClick=${() => onSell(p.coin, 100)}>Verkoop alles</button>
        </span>`}
      </li>`,
    )}
  </ul>`;
}

function Trades({ list }) {
  if (!list.length) return null;
  return html`<details>
    <summary>Laatste orders (${list.length})</summary>
    <ul class="plain small">
      ${list.map(
        (t) => html`<li>
          <span class="muted">${fmtDateTime(t.ts)}</span> ${t.type === 'buy' ? 'Gekocht' : 'Verkocht'} <strong>${t.coin}</strong> voor ${eur(t.valueEur)} aan ${priceSymbol()} ${fmtUsd(t.priceUsd)}
          <span class="muted"> · ${REASON[t.reason] ?? t.reason}</span>${t.pnlEur != null ? html` <span class=${tone(t.pnlEur)}>${signedEur(t.pnlEur)}</span>` : ''}
        </li>`,
      )}
    </ul>
  </details>`;
}

function Reset({ account, startEur, onDone }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(String(startEur));
  const [error, setError] = useState(null);
  const submit = async (e) => {
    e.preventDefault();
    const amount = parseNumber(value);
    if (!(amount >= 50)) return setError('Startbedrag: minstens € 50.');
    try {
      onDone(await api('/paper/reset', { method: 'POST', body: { account, startEur: amount, confirm: true } }), 'Rekening opnieuw gestart.');
      setOpen(false);
    } catch (err) {
      setError(err.message);
    }
    return undefined;
  };
  if (!open) return html`<button class="btn btn-sm btn-ghost" onClick=${() => setOpen(true)}>Opnieuw beginnen…</button>`;
  return html`<form class="form-grid" onSubmit=${submit} novalidate>
    <label>Startbedrag in €<input inputmode="decimal" value=${value} onInput=${(e) => setValue(e.currentTarget.value)} /></label>
    <div class="form-foot">
      <button class="btn btn-sm btn-primary">Wis deze rekening en start opnieuw</button>
      <button type="button" class="btn btn-sm btn-ghost" onClick=${() => setOpen(false)}>Annuleren</button>
    </div>
    ${error && html`<p class="error small" role="alert">${error}</p>`}
  </form>`;
}

function Practice({ data, onChange, onError }) {
  const [coin, setCoin] = useState('');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);

  const trade = async (body, text) => {
    setBusy(true);
    try {
      onChange(await api('/paper/trades', { method: 'POST', body }), text);
      return true;
    } catch (err) {
      onError(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const buy = async (e) => {
    e.preventDefault();
    const amountEur = parseNumber(amount);
    if (!coin) return onError('Kies een munt.');
    if (!(amountEur > 0)) return onError('Vul een bedrag in euro in.');
    if (await trade({ coin, type: 'buy', amountEur }, `Nep-aankoop van ${coin} uitgevoerd.`)) setAmount('');
    return undefined;
  };

  const a = data.oefen;
  return html`<section class="card">
    <h2>Zelf oefenen</h2>
    <p class="muted small">Koop en verkoop met verzonnen geld aan de koers van nu, met dezelfde kosten. Deze rekening staat los van de automatische.</p>
    <form class="form-grid" onSubmit=${buy} novalidate>
      <label>Munt<select value=${coin} onChange=${(e) => setCoin(e.currentTarget.value)}>
        <option value="">Kies…</option>
        ${data.coins.map((c) => html`<option value=${c.symbol}>${c.symbol} — ${c.name}</option>`)}
      </select></label>
      <label>Bedrag in €<input inputmode="decimal" autocomplete="off" placeholder="bv. 100" value=${amount} onInput=${(e) => setAmount(e.currentTarget.value)} /></label>
      <div class="form-foot"><button class="btn btn-primary" disabled=${busy}>Nep-aankoop</button></div>
    </form>
    <${Positions} a=${a} busy=${busy} onSell=${(c, sharePct) => trade({ coin: c, type: 'sell', sharePct }, `Nep-verkoop van ${c} uitgevoerd.`)} />
    <${Result} a=${a} />
    <${Trades} list=${a.trades} />
    <${Reset} account="oefen" startEur=${a.startEur} onDone=${onChange} />
  </section>`;
}

export function PaperView() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/paper').then(setData).catch((e) => setError(e.message));
  }, []);
  const change = (next, text) => {
    setData(next);
    setError(null);
    setNotice(text);
  };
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
  const check = () => act(async () => change(await api('/paper/run', { method: 'POST' }), 'Gecontroleerd.'));
  const setMode = (mode) =>
    act(async () => {
      await api('/guard/mode', { method: 'PUT', body: { mode } });
      window.dispatchEvent(new CustomEvent('nova:guard'));
      change({ ...data, mode }, mode === 'nepgeld' ? 'Nepgeld-modus staat aan.' : 'Nepgeld-modus staat uit.');
    });

  if (!data) return html`<p class=${error ? 'error' : 'muted'}>${error ?? 'Laden…'}</p>`;
  const a = data.auto;
  const r = data.rules;
  return html`
    ${error && html`<p class="notice bad" role="alert">${error}</p>`}
    ${notice && html`<p class="notice" role="status">${notice}</p>`}
    <section class="card">
      <h2>De signalen volgen</h2>
      <p class=${`notice ${a.verdict.ready ? '' : 'warn'}`}>${a.verdict.text}</p>
      <${Result} a=${a} />
      ${a.unpriced.length > 0 && html`<p class="notice warn small">⚠️ Zonder koers, gerekend aan de aankoopprijs: ${a.unpriced.join(', ')}.</p>`}
      <p class="muted small">
        Koopt bij KOPEN OVERWEGEN (maximaal ${r.positionPct}% van de rekening, hoogstens ${r.maxPositions} munten) en verkoopt bij de stop-loss, een dagslot onder het
        invalidatieniveau of VERMIJDEN. Kosten ${data.costs.feePct.toLocaleString('nl-BE')}% per order en ${data.costs.slippagePct.toLocaleString('nl-BE')}% slippage.
        Gestart ${fmtAgo(a.startedAt)}.
      </p>
      <p class="row-actions">
        <button class="btn btn-sm" onClick=${check} disabled=${busy}>${busy ? 'Bezig…' : 'Nu controleren'}</button>
        <${Reset} account="auto" startEur=${a.startEur} onDone=${change} />
      </p>
      <h3>Open posities</h3>
      <${Positions} a=${a} />
      <${Trades} list=${a.trades} />
    </section>
    <${Practice} data=${data} onChange=${change} onError=${(m) => { setNotice(null); setError(m); }} />
    <section class="card">
      <h2>Modus</h2>
      ${data.mode === 'nepgeld'
        ? html`<p class="small">De app staat in <strong>nepgeld-modus</strong>: bovenaan elke pagina en in de koopmeldingen staat dat je nog niet met echt geld moet beginnen.</p>
            <details><summary>Nepgeld-modus uitzetten</summary>
              <p class="small">${a.verdict.ready ? 'Het nepgeld-portfolio scoorde goed over een langere periode. Dat is geen garantie.' : html`<strong>Let op:</strong> ${a.verdict.text}`}</p>
              <button class="btn btn-sm" disabled=${busy} onClick=${() => setMode('echt')}>Ik begrijp het, zet uit</button>
            </details>`
        : html`<p class="small">De nepgeld-modus staat uit. De nepgeld-rekeningen blijven gewoon meelopen.</p>
            <button class="btn btn-sm" disabled=${busy} onClick=${() => setMode('nepgeld')}>Nepgeld-modus weer aanzetten</button>`}
    </section>
  `;
}
