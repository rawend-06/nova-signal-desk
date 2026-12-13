// Belastingoverzicht (fase 11): alle transacties en het gerealiseerde resultaat per jaar, als CSV of PDF.
// Altijd in euro: dat is de valuta voor je aangifte.
import { useEffect, useState } from 'preact/hooks';
import { api, html, tone } from '../lib.js';

const eur = (v) => (v == null ? '—' : `€ ${v.toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

export function TaxView() {
  const [year, setYear] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const query = year ? `?year=${year}` : '';

  useEffect(() => {
    api(`/tax${query}`).then(setData).catch((e) => setError(e.message));
  }, [year]);

  if (!data) return html`<p class=${error ? 'error' : 'muted'}>${error ?? 'Laden…'}</p>`;
  const t = data.totals;
  return html`
    <p class="notice warn">⚠️ ${data.disclaimer}</p>
    ${error && html`<p class="notice bad" role="alert">${error}</p>`}
    <section class="card">
      <h2>Belastingoverzicht</h2>
      <label>Jaar<select value=${year} onChange=${(e) => setYear(e.currentTarget.value)}>
        <option value="">Alle jaren</option>
        ${data.years.map((y) => html`<option value=${String(y)}>${y}</option>`)}
      </select></label>
      <dl class="kv">
        <dt>Aankopen</dt><dd>${eur(t.boughtEur)}</dd>
        <dt>Verkopen</dt><dd>${eur(t.soldEur)}</dd>
        <dt>Kosten</dt><dd>${eur(t.feesEur)}</dd>
        <dt>Gerealiseerde winst/verlies</dt><dd class=${tone(t.realizedEur)}><strong>${eur(t.realizedEur)}</strong></dd>
      </dl>
      <p class="muted small">${data.rows.length} transactie(s). ${data.method}${t.estimated ? ' Bij minstens één transactie is de wisselkoers geschat.' : ''}</p>
      ${data.rows.length > 0 &&
      html`<p class="row-actions">
        <a class="btn btn-sm" href=${`/api/tax/csv${query}`} download>Download CSV</a>
        <a class="btn btn-sm" href=${`/api/tax/pdf${query}`} download>Download PDF</a>
      </p>`}
    </section>
  `;
}
