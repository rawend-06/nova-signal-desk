// Onderdelen rond signalen: adviesbadge, details van één signaal (voor/tegen, niveaus, waarom) en het rapport van Nova.
import { html, fmtAgo, convertUsd } from '../lib.js';
import { Term, explainer } from './term.js';

const ADVICE_CLASS = { 'KOPEN OVERWEGEN': 'badge-good', WACHTEN: 'badge-muted', VERMIJDEN: 'badge-bad' };
export const SOURCE_LABEL = { ai: 'geschreven door Nova (AI)', template: 'automatische tekst', cache: 'hergebruikt (score nauwelijks veranderd)' };

const nl = (v) => (v == null ? '—' : Number(convertUsd(v)).toLocaleString('nl-BE', { maximumSignificantDigits: 5 }));
export const num = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${Number(v).toLocaleString('nl-BE', { maximumFractionDigits: 1 })}`);
export const pct = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`);
export const riskWord = (r) => (r == null ? 'onbekend' : r >= 0.7 ? 'hoog' : r >= 0.4 ? 'middel' : 'laag');
export const riskClass = (r) => (r == null ? '' : r >= 0.7 ? 'neg' : r >= 0.4 ? 'warn-text' : 'pos');

export function AdviceBadge({ advice }) {
  return html`<span class="badge ${ADVICE_CLASS[advice] ?? 'badge-muted'}">${advice ?? 'geen signaal'}</span>`;
}

function Levels({ s }) {
  const L = s.levels;
  if (s.paused) return html`<p class="notice warn small">⏸️ Koopsignaal gepauzeerd door je verlieslimiet: geen instapzone of doelen.</p>`;
  if (!L) return html`<p class="muted small">Geen niveaus: er is geen technische analyse voor deze munt.</p>`;
  // Bij VERMIJDEN geen instap/stop/doelen tonen: dat zou als koopadvies gelezen kunnen worden.
  if (s.advice === 'VERMIJDEN')
    return html`<dl class="kv small">
      <dt>Koers</dt><dd>${nl(L.price)}</dd>
      <dt>Oordeel vervalt bij slot <${Term} k="invalidatie" /></dt><dd>boven ${nl(L.invalidationAbove)}</dd>
      <dt>Horizon <${Term} k="horizon" /></dt><dd>${s.horizon ?? '—'}</dd>
    </dl>`;
  return html`<dl class="kv small">
    <dt>Koers</dt><dd>${nl(L.price)}</dd>
    <dt>Instapzone <${Term} k="instapzone" /></dt><dd>${nl(L.entry[0])} – ${nl(L.entry[1])}</dd>
    <dt>Stop-loss <${Term} k="stoploss" /></dt><dd>${nl(L.stop)}</dd>
    <dt>Doelen <${Term} k="doel" /></dt><dd>${L.targets.map(nl).join(' · ')}</dd>
    <dt>Risico/rendement <${Term} k="risicorendement" /></dt><dd>${L.rewardRisk == null ? '—' : L.rewardRisk.toLocaleString('nl-BE')}</dd>
    <dt>Vervalt bij slot <${Term} k="invalidatie" /></dt><dd>onder ${nl(L.invalidationBelow)}</dd>
    <dt>Horizon <${Term} k="horizon" /></dt><dd>${s.horizon ?? '—'}</dd>
  </dl>`;
}

/** Alles over één signaal: uitleg van Nova, voor/tegen, niveaus, waarschuwingen en "waarom dit advies". */
export function SignalBody({ s, report }) {
  const ex = explainer();
  return html`<div class="signal-body">
    ${report && html`<p>${report.text.uitleg}</p><p class="muted small">${SOURCE_LABEL[report.source] ?? report.source}</p>`}
    <div class="two-col">
      <div>
        <h4>Voor</h4>
        ${s.pros.length ? html`<ul>${s.pros.map((p) => html`<li>${ex(p)}</li>`)}</ul>` : html`<p class="muted small">—</p>`}
      </div>
      <div>
        <h4>Tegen</h4>
        ${s.cons.length ? html`<ul>${s.cons.map((p) => html`<li>${ex(p)}</li>`)}</ul>` : html`<p class="muted small">—</p>`}
      </div>
    </div>
    <${Levels} s=${s} />
    ${s.warnings.length > 0 && html`<ul class="small warn-list">${s.warnings.map((w) => html`<li>⚠️ ${ex(w)}</li>`)}</ul>`}
    <p class="muted small">${`Waarom dit advies: ${s.why.join(' ')} Bijdragen: ${s.contributors.map((c) => `${c.agent} ${num(c.score)} (betr. ${pct(c.confidence)}, gewicht ${c.weight})`).join(' · ')}.`}</p>
  </div>`;
}

export function ReportCard({ data }) {
  if (!data || !data.signals.length) return null;
  const busy = data.reporter?.running || data.reporter?.queued;
  const r = data.overview ?? data.previousOverview;
  return html`<section class="card">
    <h2>Rapport van Nova</h2>
    ${busy &&
    html`<p class="notice">
      ✍️ Nova schrijft het rapport…
      ${data.reporter.running ? `(${data.reporter.running.done}/${data.reporter.running.total})` : ''}
    </p>`}
    ${!r
      ? !busy && html`<p class="muted">Nog geen rapport.</p>`
      : html`
          ${!data.overview && html`<p class="muted small">Vorig rapport (het nieuwe is nog niet klaar):</p>`}
          <p>${r.text.samenvatting}</p>
          <h4>Kansen</h4>
          <p>${r.text.kansen}</p>
          <h4>Risico's</h4>
          <p>${r.text.risicos}</p>
          <p class="muted small">${SOURCE_LABEL[r.source] ?? r.source}${r.note ? ` — ${r.note}` : ''} · ${fmtAgo(r.ts)}</p>
        `}
  </section>`;
}
