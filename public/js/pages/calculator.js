// Positiegrootte-calculator (fase 11): hoeveel maximaal in één munt.
import { useEffect, useState } from 'preact/hooks';
import { api, html } from '../lib.js';
import { parseNumber } from '../numbers.js';

const eur = (v) => `€ ${v.toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const nl = (v) => v.toLocaleString('nl-BE', { maximumFractionDigits: 1 });
const KEY = 'nova.sizing';
const saved = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY)) ?? {};
  } catch {
    return {};
  }
};

export function CalculatorView() {
  const [info, setInfo] = useState(null);
  const [f, setF] = useState(() => ({ coin: '', budget: '', risk: '', stop: '', ...saved() }));
  const [out, setOut] = useState(null);
  const [error, setError] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.currentTarget.value });

  useEffect(() => {
    api('/sizing').then(setInfo).catch((e) => setError(e.message));
  }, []);

  const submit = async (e) => {
    e.preventDefault();
    const budgetEur = parseNumber(f.budget);
    const riskPct = f.risk.trim() ? parseNumber(f.risk) : info.defaults.riskPct;
    const stopPct = f.stop.trim() ? parseNumber(f.stop) : null;
    setOut(null);
    if (!f.coin) return setError('Kies een munt.');
    if (!(budgetEur > 0)) return setError('Vul je budget in euro in.');
    if (!(riskPct > 0) || (f.stop.trim() && !(stopPct > 0))) return setError('Vul een percentage groter dan 0 in.');
    setError(null);
    try {
      localStorage.setItem(KEY, JSON.stringify({ budget: f.budget, risk: f.risk }));
    } catch {
      /* geen opslag */
    }
    try {
      setOut(await api('/sizing', { method: 'POST', body: { coin: f.coin, budgetEur, riskPct, ...(stopPct ? { stopPct } : {}) } }));
    } catch (err) {
      setError(err.message);
    }
    return undefined;
  };

  if (!info) return html`<p class=${error ? 'error' : 'muted'}>${error ?? 'Laden…'}</p>`;
  const r = out?.result;
  const warnings = out?.warnings ?? info.warnings;
  return html`
    ${warnings.map((w) => html`<p class="notice warn">⚠️ ${w}</p>`)}
    <section class="card">
      <h2>Positiegrootte</h2>
      <p class="muted small">Hoeveel kun je maximaal in een munt steken als je per trade maar een klein deel van je budget wil verliezen?</p>
      <form class="form-grid" onSubmit=${submit} novalidate>
        <label>Munt<select value=${f.coin} onChange=${set('coin')}>
          <option value="">Kies…</option>
          ${info.coins.map((c) => html`<option value=${c.symbol}>${c.symbol} — ${c.name}</option>`)}
        </select></label>
        <label>Budget voor crypto (€)<input inputmode="decimal" autocomplete="off" placeholder="bv. 2000" value=${f.budget} onInput=${set('budget')} /></label>
        <label>Max. verlies per trade (%)<input inputmode="decimal" autocomplete="off" placeholder=${String(info.defaults.riskPct)} value=${f.risk} onInput=${set('risk')} /></label>
        <label>Stop onder de koers (%)<input inputmode="decimal" autocomplete="off" placeholder="uit het signaal" value=${f.stop} onInput=${set('stop')} /></label>
        <div class="form-foot"><button class="btn btn-primary">Bereken</button></div>
        ${error && html`<p class="error small" role="alert">${error}</p>`}
      </form>
    </section>
    ${r &&
    html`<section class="card" aria-live="polite">
      <h2>Maximaal ${eur(r.amountEur)}</h2>
      <dl class="kv small">
        <dt>Van je budget</dt><dd>${nl(r.pctOfBudget)}%</dd>
        <dt>Stop-loss</dt><dd>${nl(r.stopPct)}% onder de koers (${r.stopSource === 'eigen' ? 'door jou ingevuld' : 'uit het signaal'})</dd>
        <dt>Verlies als de stop geraakt wordt</dt><dd>ongeveer ${eur(r.lossAtStopEur)} (jouw grens: ${eur(r.maxLossEur)})</dd>
      </dl>
      <p class="small">${r.reason}</p>
      ${r.notes.map((n) => html`<p class="notice warn small">${n}</p>`)}
      <p class="muted small">Een stop wordt niet altijd op die prijs uitgevoerd: bij een snelle val kan het verlies groter zijn. Geen financieel advies.</p>
    </section>`}
  `;
}
