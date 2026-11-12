// Signalen per munt (advies, score, betrouwbaarheid, risico, niveaus) en het rapport van Nova.
import { html, fmtAgo } from '../lib.js';

const ADVICE_CLASS = { 'KOPEN OVERWEGEN': 'badge-good', WACHTEN: 'badge-muted', VERMIJDEN: 'badge-bad' };
const SOURCE_LABEL = { ai: 'geschreven door Nova (AI)', template: 'automatische tekst', cache: 'hergebruikt (score nauwelijks veranderd)' };

const nl = (v) => (v == null ? '—' : Number(v).toLocaleString('nl-BE', { maximumSignificantDigits: 5 }));
const num = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${Number(v).toLocaleString('nl-BE', { maximumFractionDigits: 1 })}`);
const pct = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`);
const riskWord = (r) => (r == null ? 'onbekend' : r >= 0.7 ? 'hoog' : r >= 0.4 ? 'middel' : 'laag');
const riskClass = (r) => (r == null ? '' : r >= 0.7 ? 'neg' : r >= 0.4 ? 'warn-text' : 'pos');

export function AdviceBadge({ advice }) {
  return html`<span class="badge ${ADVICE_CLASS[advice] ?? 'badge-muted'}">${advice}</span>`;
}

function Levels({ s }) {
  const L = s.levels;
  if (!L) return html`<p class="muted small">Geen niveaus: er is geen technische analyse voor deze munt.</p>`;
  // Bij VERMIJDEN geen instap/stop/doelen tonen: dat zou als koopadvies gelezen kunnen worden.
  if (s.advice === 'VERMIJDEN')
    return html`<dl class="kv small">
      <dt>Koers</dt><dd>${nl(L.price)}</dd>
      <dt>Oordeel vervalt bij slot</dt><dd>boven ${nl(L.invalidationAbove)}</dd>
      <dt>Horizon</dt><dd>${s.horizon ?? '—'}</dd>
    </dl>`;
  return html`<dl class="kv small">
    <dt>Koers</dt><dd>${nl(L.price)}</dd>
    <dt>Instapzone</dt><dd>${nl(L.entry[0])} – ${nl(L.entry[1])}</dd>
    <dt>Stop-loss</dt><dd>${nl(L.stop)}</dd>
    <dt>Doelen</dt><dd>${L.targets.map(nl).join(' · ')}</dd>
    <dt>Risico/rendement</dt><dd>${L.rewardRisk == null ? '—' : L.rewardRisk.toLocaleString('nl-BE')}</dd>
    <dt>Vervalt bij slot</dt><dd>onder ${nl(L.invalidationBelow)}</dd>
    <dt>Horizon</dt><dd>${s.horizon ?? '—'}</dd>
  </dl>`;
}

function CoinSignal({ s, report }) {
  return html`<details class="signal">
    <summary>
      <strong class="sym">${s.coin}</strong>
      <${AdviceBadge} advice=${s.advice} />
      <span class=${s.score > 0 ? 'pos' : s.score < 0 ? 'neg' : ''}>${num(s.score)}</span>
      <span class="muted small">betr. ${s.confidenceLevel} ${pct(s.confidence)}</span>
      <span class="small ${riskClass(s.risk)}">risico ${riskWord(s.risk)}</span>
    </summary>
    <div class="signal-body">
      ${report && html`<p>${report.text.uitleg}</p><p class="muted small">${SOURCE_LABEL[report.source] ?? report.source}</p>`}
      <div class="two-col">
        <div>
          <h4>Voor</h4>
          ${s.pros.length ? html`<ul>${s.pros.map((p) => html`<li>${p}</li>`)}</ul>` : html`<p class="muted small">—</p>`}
        </div>
        <div>
          <h4>Tegen</h4>
          ${s.cons.length ? html`<ul>${s.cons.map((p) => html`<li>${p}</li>`)}</ul>` : html`<p class="muted small">—</p>`}
        </div>
      </div>
      <${Levels} s=${s} />
      ${s.warnings.length > 0 && html`<ul class="small warn-list">${s.warnings.map((w) => html`<li>⚠️ ${w}</li>`)}</ul>`}
      <p class="muted small">${`Waarom dit advies: ${s.why.join(' ')} Bijdragen: ${s.contributors.map((c) => `${c.agent} ${num(c.score)} (betr. ${pct(c.confidence)}, gewicht ${c.weight})`).join(' · ')}.`}</p>
    </div>
  </details>`;
}

export function SignalsCard({ data }) {
  if (!data) return html`<section class="card"><h2>Signalen</h2><p class="muted">Laden…</p></section>`;
  if (!data.signals.length)
    return html`<section class="card">
      <h2>Signalen</h2>
      <p class="muted">Nog geen signalen. Die komen uit een volledige analyse-ronde (elke 3 uur of via “Nu vernieuwen”).</p>
    </section>`;
  const order = { 'KOPEN OVERWEGEN': 0, VERMIJDEN: 1, WACHTEN: 2 };
  const sorted = [...data.signals].sort((a, b) => order[a.advice] - order[b.advice] || Math.abs(b.score) - Math.abs(a.score));
  return html`<section class="card">
    <h2>Signalen</h2>
    <p class="muted small">${`Ronde ${data.runId} · ${fmtAgo(data.signals[0].ts)} · KOPEN OVERWEGEN vanaf score ${data.thresholds.buy}, VERMIJDEN vanaf ${data.thresholds.avoid}. Tik op een munt voor details.`}</p>
    <div class="signal-list">${sorted.map((s) => html`<${CoinSignal} key=${s.coin} s=${s} report=${data.coinReports[s.coin]} />`)}</div>
  </section>`;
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
