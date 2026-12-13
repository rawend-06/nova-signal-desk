// Persoonlijke verlieslimiet (fase 14): grenzen per week en per maand, en hoe je er nu voor staat.
import { useState } from 'preact/hooks';
import { api, html, tone } from '../lib.js';
import { parseNumber } from '../numbers.js';

const eur = (v) => `€ ${Math.abs(v).toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const nlDate = (d) => d.split('-').reverse().join('/');
const LABEL = { week: 'Per week', month: 'Per maand' };
const inputValue = (l) => (l ? String(l.value).replace('.', ',') : '');

export function LossLimits({ data, onSaved }) {
  const [f, setF] = useState(() =>
    Object.fromEntries(['week', 'month'].map((p) => [p, { value: inputValue(data.limits[p]), unit: data.limits[p]?.unit ?? 'eur' }])),
  );
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (p, k) => (e) => setF({ ...f, [p]: { ...f[p], [k]: e.currentTarget.value } });

  const submit = async (e) => {
    e.preventDefault();
    const body = {};
    for (const p of ['week', 'month']) {
      const value = f[p].value.trim() ? parseNumber(f[p].value) : null;
      if (f[p].value.trim() && !(value > 0)) return setError('Vul een getal groter dan 0 in, of laat leeg.');
      body[p] = value == null ? null : { value, unit: f[p].unit };
    }
    setBusy(true);
    setError(null);
    try {
      await api('/limits', { method: 'PUT', body });
      window.dispatchEvent(new CustomEvent('nova:guard'));
      await onSaved('Verlieslimiet bewaard.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
    return undefined;
  };

  const result = (p) => {
    if (p.baseEur === 0) return html`<span class="muted">niets belegd in deze periode</span>`;
    const pct = p.lossPct == null ? '' : ` (${Math.abs(p.lossPct).toLocaleString('nl-BE', { maximumFractionDigits: 1 })}%)`;
    return html`<span class=${tone(-p.lossEur)}>${p.lossEur > 0.004 ? 'verlies' : 'winst'} ${eur(p.lossEur)}${pct}</span>`;
  };

  return html`<section class="card">
    <h2>Verlieslimiet</h2>
    <p class="muted small">Stel in hoeveel je maximaal wilt verliezen. Is die grens bereikt, dan toont de app tot de volgende periode geen koopsignalen. Bewaking en verkoopsignalen blijven werken.</p>
    ${data.pause && html`<p class="notice warn">⏸️ ${data.pause.text} Een grens die je nu verhoogt, geldt pas na deze pauze.</p>`}
    <dl class="kv small">
      ${data.periods.map(
        (p) => html`<dt>${p.period === 'week' ? 'Deze week' : 'Deze maand'} <span class="muted">(sinds ${nlDate(p.start)})</span></dt>
          <dd>${result(p)}${p.missing.length ? html` <span class="warn-text">zonder ${p.missing.join(', ')} (geen koers)</span>` : ''}</dd>`,
      )}
    </dl>
    <form class="form-grid" onSubmit=${submit} novalidate>
      ${['week', 'month'].map(
        (p) => html`<label>${LABEL[p]}<input inputmode="decimal" autocomplete="off" placeholder="geen" value=${f[p].value} onInput=${set(p, 'value')} /></label>
          <label>in<select value=${f[p].unit} onChange=${set(p, 'unit')}><option value="eur">euro (€)</option><option value="pct">procent (%)</option></select></label>`,
      )}
      <div class="form-foot"><button class="btn btn-sm" disabled=${busy}>Bewaren</button></div>
      ${error && html`<p class="error small" role="alert">${error}</p>`}
    </form>
  </section>`;
}
