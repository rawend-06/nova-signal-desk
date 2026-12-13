// "Mijn crypto" (fase 10): je eigen posities (handmatig ingevoerd, geen wallet), winst/verlies in euro,
// de bewakingsstatus met uitleg en keuzes, stop-loss/doelprijs en alle transacties.
import { useEffect, useState } from 'preact/hooks';
import { api, html, fmtAgo, fmtDateTime, fmtMoney, fmtPrice, fmtUsd, priceSymbol, priceUnit, tone } from '../lib.js';
import { AdviceBadge } from '../components/signals.js';
import { Term } from '../components/term.js';
import { parseNumber } from '../numbers.js';
import { LossLimits } from '../components/limits.js';
import { PaperView } from './paper.js';
import { JournalView } from './journal.js';
import { CalculatorView } from './calculator.js';
import { TaxView } from './tax.js';
import { Tabs } from '../components/tabs.js';

export const STATUS = {
  groen: { icon: '🟢', label: 'Gezond', cls: 'badge-good' },
  oranje: { icon: '🟠', label: 'Opletten', cls: 'badge-warn' },
  rood: { icon: '🔴', label: 'Echt slecht', cls: 'badge-bad' },
  onbekend: { icon: '⚪', label: 'Onbekend', cls: 'badge-muted' },
};
const LEVEL_ICON = { rood: '🔴', oranje: '🟠', info: 'ℹ️' };

export const eur = fmtMoney; // eurobedrag in de gekozen valuta

/** Prijs in de gekozen valuta, met de andere erachter. */
function both(inEur, inUsd) {
  const [a, b] = priceUnit() === 'EUR' ? [['€', inEur], ['$', inUsd]] : [['$', inUsd], ['€', inEur]];
  return html`${a[1] == null ? '—' : `${a[0]} ${fmtPrice(a[1])}`}${b[1] != null ? html` <span class="muted">(${b[0]} ${fmtPrice(b[1])})</span>` : ''}`;
}
export const signedEur = (v) => (v == null ? '€ —' : `${v > 0.004 ? '+' : v < -0.004 ? '−' : ''}${eur(Math.abs(v))}`);
export const signedPct = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${v.toLocaleString('nl-BE', { maximumFractionDigits: 1 })}%`);
const qty = (v) => v.toLocaleString('nl-BE', { maximumFractionDigits: 8 });
const inputValue = (v) => (v == null ? '' : String(v).replace('.', ','));
const dayNl = (d) => d.split('-').reverse().join('/');
const sym = (c) => (c === 'EUR' ? '€' : '$');

export function StatusBadge({ status }) {
  const s = STATUS[status] ?? STATUS.onbekend;
  return html`<span class="badge ${s.cls}">${s.icon} ${s.label}</span>`;
}

function Summary({ data, onCheck, busy }) {
  const t = data.totals;
  return html`<section class="card">
    <h2>Overzicht</h2>
    <dl class="kv">
      <dt>Waarde</dt><dd><strong>${eur(t.valueEur)}</strong></dd>
      <dt>Ingelegd (nog in bezit)</dt><dd>${eur(t.costEur)}</dd>
      <dt>Winst/verlies</dt><dd class=${tone(t.pnlEur)}>${signedEur(t.pnlEur)} (${signedPct(t.pnlPct)})</dd>
      <dt>Al gerealiseerd (verkopen)</dt><dd class=${tone(t.realizedEur)}>${signedEur(t.realizedEur)}</dd>
    </dl>
    ${t.unpriced.length > 0 && html`<p class="notice warn small">⚠️ Zonder actuele koers, niet in het totaal: ${t.unpriced.join(', ')}.</p>`}
    <p class="muted small">
      ${data.fx ? `Wisselkoers: 1 USD = ${data.fx.eurPerUsd.toLocaleString('nl-BE', { maximumFractionDigits: 4 })} EUR (${fmtAgo(data.fx.ts)}).` : 'Nog geen wisselkoers: bedragen in euro verschijnen na de eerste Radar-ronde.'}${' '}
      Winst/verlies rekent met de gemiddelde aankoopprijs, inclusief ingevoerde kosten.
    </p>
    ${data.positions.length > 0 && html`<button class="btn btn-sm" onClick=${onCheck} disabled=${busy}>${busy ? 'Bezig…' : 'Nu controleren'}</button>`}
  </section>`;
}

function TransactionForm({ data, onSaved }) {
  const empty = { coin: '', type: 'buy', quantity: '', price: '', currency: 'EUR', date: data.today, fee: '', note: '' };
  const [f, setF] = useState(empty);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.currentTarget.value });

  const submit = async (e) => {
    e.preventDefault();
    const quantity = parseNumber(f.quantity);
    const price = parseNumber(f.price);
    const fee = f.fee.trim() ? parseNumber(f.fee) : 0;
    if (!f.coin) return setError('Kies een munt.');
    if (!(quantity > 0)) return setError('Vul een aantal groter dan 0 in.');
    if (price == null) return setError('Vul de prijs per stuk in.');
    if (fee == null) return setError('Kosten: vul een getal in of laat leeg.');
    setBusy(true);
    setError(null);
    try {
      await api('/portfolio/transactions', {
        method: 'POST',
        body: { coin: f.coin, type: f.type, quantity, price, currency: f.currency, fee, date: f.date, ...(f.note.trim() ? { note: f.note.trim() } : {}) },
      });
      setF({ ...empty, currency: f.currency });
      await onSaved(`${f.type === 'buy' ? 'Aankoop' : 'Verkoop'} van ${qty(quantity)} ${f.coin} opgeslagen.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
    return undefined;
  };

  const total = (parseNumber(f.quantity) ?? 0) * (parseNumber(f.price) ?? 0);
  return html`<section class="card">
    <details open=${data.transactions.length === 0}>
      <summary><strong>+ Aankoop of verkoop toevoegen</strong></summary>
      <form class="form-grid" onSubmit=${submit} novalidate>
        <label>Soort<select value=${f.type} onChange=${set('type')}><option value="buy">Aankoop</option><option value="sell">Verkoop</option></select></label>
        <label>Munt<select value=${f.coin} onChange=${set('coin')}>
          <option value="">Kies…</option>
          ${data.coins.map((c) => html`<option value=${c.symbol}>${c.symbol} — ${c.name}</option>`)}
        </select></label>
        <label>Aantal<input inputmode="decimal" autocomplete="off" placeholder="bv. 0,5" value=${f.quantity} onInput=${set('quantity')} /></label>
        <label>Prijs per stuk<input inputmode="decimal" autocomplete="off" placeholder="bv. 160" value=${f.price} onInput=${set('price')} /></label>
        <label>Valuta<select value=${f.currency} onChange=${set('currency')}><option value="EUR">Euro (€)</option><option value="USD">Dollar ($)</option></select></label>
        <label>Datum<input type="date" max=${data.today} value=${f.date} onInput=${set('date')} /></label>
        <label>Kosten (optioneel)<input inputmode="decimal" autocomplete="off" placeholder="0" value=${f.fee} onInput=${set('fee')} /></label>
        <label>Notitie (optioneel)<input maxlength="280" autocomplete="off" value=${f.note} onInput=${set('note')} /></label>
        <div class="form-foot">
          <button class="btn btn-primary" disabled=${busy}>${busy ? 'Bezig…' : 'Opslaan'}</button>
          ${total > 0 && html`<span class="muted small">Totaal: ${sym(f.currency)} ${total.toLocaleString('nl-BE', { maximumFractionDigits: 2 })}</span>`}
        </div>
        ${error && html`<p class="error small" role="alert">${error}</p>`}
      </form>
    </details>
    <p class="muted small">Je kunt het ook in de <a href="#/chat">chat</a> zeggen: "Ik heb 0,5 SOL gekocht aan 180 dollar." Alles blijft op je eigen server; er is geen koppeling met een wallet of exchange.</p>
  </section>`;
}

function Limits({ p, onSaved }) {
  const s = p.settings;
  const [stop, setStop] = useState(inputValue(s?.stop));
  const [target, setTarget] = useState(inputValue(s?.target));
  const [currency, setCurrency] = useState(s?.currency ?? 'EUR');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    const read = (v) => (v.trim() === '' ? null : parseNumber(v));
    if ((stop.trim() && !(read(stop) > 0)) || (target.trim() && !(read(target) > 0))) return setError('Vul een getal groter dan 0 in, of laat leeg.');
    setBusy(true);
    setError(null);
    try {
      await api(`/portfolio/settings/${p.coin}`, { method: 'PUT', body: { stop: read(stop), target: read(target), currency } });
      await onSaved(`Alarmen voor ${p.coin} bewaard.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
    return undefined;
  };

  return html`<form class="form-grid limits" onSubmit=${submit} novalidate>
    <label>Stop-loss<input inputmode="decimal" autocomplete="off" placeholder="geen" value=${stop} onInput=${(e) => setStop(e.currentTarget.value)} /></label>
    <label>Doelprijs<input inputmode="decimal" autocomplete="off" placeholder="geen" value=${target} onInput=${(e) => setTarget(e.currentTarget.value)} /></label>
    <label>Valuta<select value=${currency} onChange=${(e) => setCurrency(e.currentTarget.value)}><option value="EUR">Euro (€)</option><option value="USD">Dollar ($)</option></select></label>
    <div class="form-foot">
      <button class="btn btn-sm" disabled=${busy}>Bewaren</button>
      <span class="muted small">Je krijgt een melding; de app verkoopt nooit zelf.<${Term} k="stoploss" /></span>
    </div>
    ${p.suggestedStop != null && html`<p class="muted small">Ter info: net onder de eerstvolgende steun ligt ongeveer ${priceSymbol()} ${fmtUsd(p.suggestedStop)}.</p>`}
    ${(s?.stopHitAt || s?.targetHitAt) && html`<p class="small warn-text">${s.stopHitAt ? `Stop-loss bereikt (${fmtAgo(s.stopHitAt)}). ` : ''}${s.targetHitAt ? `Doelprijs bereikt (${fmtAgo(s.targetHitAt)}). ` : ''}Pas de prijs aan om opnieuw gewaarschuwd te worden.</p>`}
    ${error && html`<p class="error small" role="alert">${error}</p>`}
  </form>`;
}

export function Reasons({ reasons }) {
  return html`<ul class="reasons small">${reasons.map((r) => html`<li><span aria-hidden="true">${LEVEL_ICON[r.level]}</span> ${r.text}</li>`)}</ul>`;
}

function Position({ p, onSaved }) {
  const st = p.status;
  const attention = st && (st.status === 'rood' || st.status === 'oranje');
  return html`<article class=${`card position status-${st?.status ?? 'onbekend'}`}>
    <header class="page-head tight">
      <h2><a href=${`#/munt/${p.coin}`}>${p.coin}</a> <span class="muted small">${p.name}</span> ${p.meme ? html`<span class="badge badge-warn">meme</span>` : ''}</h2>
      <${StatusBadge} status=${st?.status ?? 'onbekend'} />
    </header>
    <dl class="kv small">
      <dt>Waarde</dt><dd><strong>${eur(p.valueEur)}</strong></dd>
      <dt>Winst/verlies</dt><dd class=${tone(p.pnlEur)}>${signedEur(p.pnlEur)} (${signedPct(p.pnlPct)})</dd>
      <dt>Aantal</dt><dd>${qty(p.quantity)}</dd>
      <dt>Gem. aankoopprijs</dt><dd>${both(p.avgPriceEur, p.avgPriceUsd)}${p.fxEstimated ? html` <span class="muted" title="Bij minstens één aankoop was de wisselkoers van die dag niet beschikbaar">(wisselkoers deels geschat)</span>` : ''}</dd>
      <dt>Koers nu</dt><dd>${both(p.priceEur, p.priceUsd)}${p.priceStale ? html` <span class="warn-text">${p.priceTs ? `verouderd (${fmtAgo(p.priceTs)})` : 'geen koers'}</span>` : ''}</dd>
      <dt>Signaal van Nova</dt><dd>${p.signal ? html`<${AdviceBadge} advice=${p.signal.advice} /> <span class="muted">${fmtAgo(p.signal.ts)}</span>` : html`<span class="muted">nog geen</span>`}</dd>
    </dl>

    ${!st
      ? html`<p class="muted small">Nog niet gecontroleerd.</p>`
      : html`
          ${st.reasons.length > 0
            ? html`<h4>Waarom</h4><${Reasons} reasons=${st.reasons} />`
            : st.status === 'groen' && html`<p class="small">Trend en signalen geven geen reden tot zorg. Dat is geen garantie.</p>`}
          ${st.pendingStatus && html`<p class="muted small">Het lijkt te verbeteren naar ${STATUS[st.pendingStatus].icon} ${STATUS[st.pendingStatus].label.toLowerCase()}; dat wordt pas bevestigd als het aanhoudt.</p>`}
          <p class="muted small">Sinds ${fmtDateTime(st.since)} · gecontroleerd ${fmtAgo(st.checkedAt)}</p>`}
    ${p.missing.length > 0 && html`<p class="muted small">Niet alles kon gecontroleerd worden: ${p.missing.join(', ')}.</p>`}

    ${attention &&
    p.options.length > 0 &&
    html`<details open=${st.status === 'rood'}>
      <summary><strong>Wat kun je doen?</strong> <span class="muted small">(jij kiest)</span></summary>
      <ul class="options">${p.options.map((o) => html`<li><strong>${o.title}</strong><span class="small"><span class="pos">+</span> ${o.pro}</span><span class="small"><span class="neg">−</span> ${o.con}</span></li>`)}</ul>
    </details>`}

    <details>
      <summary>Stop-loss en doelprijs${p.settings ? html` <span class="muted small">(${[p.settings.stop != null ? `stop ${sym(p.settings.currency)} ${fmtPrice(p.settings.stop)}` : null, p.settings.target != null ? `doel ${sym(p.settings.currency)} ${fmtPrice(p.settings.target)}` : null].filter(Boolean).join(' · ')})</span>` : ''}</summary>
      <${Limits} key=${JSON.stringify(p.settings)} p=${p} onSaved=${onSaved} />
    </details>

    ${p.history.length > 0 &&
    html`<details>
      <summary>Geschiedenis van de status</summary>
      <ul class="plain small">${p.history.map((h) => html`<li><span class="muted">${fmtDateTime(h.ts)}</span> ${h.from ? `${STATUS[h.from].icon} → ` : ''}${STATUS[h.to].icon} ${STATUS[h.to].label}${h.reasons[0] ? `: ${h.reasons[0].text}` : ''}</li>`)}</ul>
    </details>`}
  </article>`;
}

function Transactions({ list, onSaved }) {
  const [asking, setAsking] = useState(null);
  const [error, setError] = useState(null);
  if (!list.length) return null;
  const remove = async (t) => {
    setError(null);
    try {
      await api(`/portfolio/transactions/${t.id}`, { method: 'DELETE' });
      setAsking(null);
      await onSaved('Transactie verwijderd.');
    } catch (err) {
      setError(err.message);
      setAsking(null);
    }
  };
  return html`<section class="card">
    <h2>Transacties</h2>
    ${error && html`<p class="error small" role="alert">${error}</p>`}
    <ul class="tx-list">
      ${list.map(
        (t) => html`<li>
          <div>
            <strong>${t.type === 'buy' ? 'Gekocht' : 'Verkocht'} ${qty(t.quantity)} ${t.coin}</strong>
            <span class="small">aan ${sym(t.currency)} ${fmtPrice(t.price)} per stuk${t.fee ? ` · kosten ${sym(t.currency)} ${fmtPrice(t.fee)}` : ''}</span>
            <span class="muted small">${dayNl(t.date)}${t.source === 'chat' ? ' · via de chat' : ''}${t.note ? ` · ${t.note}` : ''}</span>
          </div>
          ${asking === t.id
            ? html`<span class="row-actions">
                <button class="btn btn-sm btn-primary" onClick=${() => remove(t)}>Ja, verwijderen</button>
                <button class="btn btn-sm btn-ghost" onClick=${() => setAsking(null)}>Annuleren</button>
              </span>`
            : html`<button class="btn btn-sm btn-ghost" onClick=${() => setAsking(t.id)} aria-label=${`Verwijder transactie ${t.coin} van ${dayNl(t.date)}`}>Verwijderen</button>`}
        </li>`,
      )}
    </ul>
  </section>`;
}

const TABS = [
  { key: null, label: 'Echte posities', page: RealPortfolio },
  { key: 'nepgeld', label: '🧪 Nepgeld', page: PaperView },
  { key: 'dagboek', label: '📓 Dagboek', page: JournalView },
  { key: 'calculator', label: '🧮 Calculator', page: CalculatorView },
  { key: 'belasting', label: '🧾 Belasting', page: TaxView },
];

/** Tabbladen: #/portfolio, #/portfolio/nepgeld, … */
export function PortfolioPage({ param }) {
  const tab = TABS.find((t) => t.key === param) ?? TABS[0];
  return html`
    <section class="page-head"><h1>Mijn crypto</h1></section>
    <${Tabs} label="Onderdelen van Mijn crypto" base="#/portfolio" tabs=${TABS} active=${tab.key} />
    <${tab.page} />
  `;
}

function RealPortfolio() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);

  const [limits, setLimits] = useState(null);
  const load = async () => {
    try {
      const [portfolio, status] = await Promise.all([api('/portfolio'), api('/limits')]);
      setData(portfolio);
      setLimits(status);
    } catch (e) {
      setError(e.message);
    }
  };
  useEffect(() => {
    load();
  }, []);
  const saved = async (text) => {
    setNotice(text);
    await load();
    window.dispatchEvent(new CustomEvent('nova:guard'));
  };
  const check = async () => {
    setBusy(true);
    try {
      await api('/portfolio/check', { method: 'POST' });
      await saved('Gecontroleerd.');
    } catch (e) {
      setNotice(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (error) return html`<p class="error">${error}</p>`;
  if (!data) return html`<p class="muted">Laden…</p>`;
  return html`
    ${notice && html`<p class="notice" role="status">${notice}</p>`}
    ${limits?.rapid && html`<p class="notice warn" role="status">⚠️ ${limits.rapid}</p>`}
    ${data.positions.length > 0 && html`<${Summary} data=${data} onCheck=${check} busy=${busy} />`}
    <${TransactionForm} data=${data} onSaved=${saved} />
    ${data.positions.length === 0 && html`<section class="card"><p class="muted">Nog geen posities. Voeg je eerste aankoop toe.${data.totals.realizedEur ? ` Al gerealiseerd: ${signedEur(data.totals.realizedEur)}.` : ''}</p></section>`}
    <div class="positions">${data.positions.map((p) => html`<${Position} key=${p.coin} p=${p} onSaved=${saved} />`)}</div>
    ${limits && html`<${LossLimits} key=${JSON.stringify(limits.limits)} data=${limits} onSaved=${saved} />`}
    <${Transactions} list=${data.transactions} onSaved=${saved} />
  `;
}
