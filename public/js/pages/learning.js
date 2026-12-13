// Fase 8: "Wat heb ik geleerd" — wat de leer-job aanpaste en waarom, in gewone taal,
// met alle modelversies (terugzetten), wat voorspellend bleek per munttype/marktfase en jouw feedback.
import { useEffect, useState } from 'preact/hooks';
import { api, html, fmtAgo, fmtDateTime } from '../lib.js';
import { AdviceBadge } from '../components/signals.js';

const STATUS = {
  overgenomen: { text: 'nieuw model', cls: 'badge-good' },
  afgewezen: { text: 'voorstel afgewezen', cls: 'badge-warn' },
  geen_wijziging: { text: 'niets aangepast', cls: 'badge-muted' },
  te_weinig_data: { text: 'te weinig data', cls: 'badge-muted' },
  wachten: { text: 'wacht op nieuwe data', cls: 'badge-muted' },
  gepauzeerd: { text: 'gepauzeerd', cls: 'badge-warn' },
  hervat: { text: 'hervat', cls: 'badge-info' },
  teruggezet: { text: 'teruggezet', cls: 'badge-info' },
  fout: { text: 'fout', cls: 'badge-bad' },
  radar: { text: 'radar bijgesteld', cls: 'badge-info' },
  hype: { text: 'hype bijgesteld', cls: 'badge-info' },
};
const SOURCE = { start: 'startmodel', leren: 'geleerd', terugzetten: 'teruggezet' };
const VERDICT_CLS = { voorspellend: 'badge-good', averechts: 'badge-bad', weinig: 'badge-warn', te_weinig_data: 'badge-muted', geen_variatie: 'badge-muted' };
const GROUPS = [
  ['agent', 'Agents (gewicht in de eindscore)'],
  ['trend', 'Factoren binnen Trendline'],
  ['risk', 'Risicofactoren (Sentinel) — gemeten tegen de latere daling'],
  ['info', 'Alleen gemeten (geen eigen gewicht)'],
];

const nl = (v, d = 2) => (v == null ? '—' : Number(v).toLocaleString('nl-BE', { minimumFractionDigits: d, maximumFractionDigits: d }));
const signed = (v) => (v == null ? '—' : Math.abs(v) < 0.005 ? nl(0) : `${v > 0 ? '+' : ''}${nl(v)}`);
const hours = (h) => (h % 24 === 0 ? `${h / 24} dagen` : `${h} uur`);

function Status({ s }) {
  const d = STATUS[s] ?? { text: s, cls: 'badge-muted' };
  return html`<span class="badge ${d.cls}">${d.text}</span>`;
}

/** Uitleg van een versie: elke zin een eigen punt (de laatste zin = het toetsresultaat). */
function Lines({ text }) {
  const lines = String(text ?? '').split('\n').filter(Boolean);
  if (lines.length <= 1) return html`<p class="pre-line">${lines[0] ?? ''}</p>`;
  return html`<ul class="small learned-list">${lines.map((l) => html`<li>${l}</li>`)}</ul>`;
}

function ActiveModel({ a }) {
  if (!a) return null;
  return html`<section class="card">
    <h2>Huidig model: v${a.id} <span class="muted small">(${SOURCE[a.source] ?? a.source}, ${fmtAgo(a.createdAt)})</span></h2>
    <${Lines} text=${a.summary} />
    ${a.adjustments.length === 0
      ? html`<p class="muted small">Alle gewichten staan zoals ingesteld in <code>config/scoring.yaml</code> en op de Agents-pagina.</p>`
      : html`<h4>Huidige aanpassingen (× het ingestelde gewicht)</h4>
          <div class="table-wrap"><table>
            <thead><tr><th>Wat</th><th>Voor</th><th>Gewicht</th></tr></thead>
            <tbody>${a.adjustments.map((x) => html`<tr>
              <td class="wrap">${x.label}</td><td class="wrap">${x.segmentLabel}</td>
              <td class=${x.value > 1 ? 'pos' : 'neg'}>×${nl(x.value)}</td>
            </tr>`)}</tbody>
          </table></div>
          <p class="muted small">Zonder eigen waarde voor een categorie geldt de algemenere (bv. "meme coins" → "alle munten").</p>`}
  </section>`;
}

function LastRun({ data, onRun, onPause, busy }) {
  const r = data.lastRun;
  // Toets van de laatste run; was er geen (bv. "wacht op nieuwe data"), dan die van het huidige model.
  const m = data.measured?.metrics ?? data.active?.metrics;
  return html`<section class="card">
    <h2>Leer-job</h2>
    ${r
      ? html`<p><${Status} s=${r.status} /> <span class="muted small">${fmtDateTime(r.ts)}</span></p><p>${r.message}</p>`
      : html`<p class="muted">De leer-job heeft nog niet gedraaid.</p>`}
    ${m &&
    html`<p class="small muted">Laatste toets (walk-forward): geleerd op ${m.train} metingen, getest op ${m.test} latere signalen
      (${fmtDateTime(m.testFrom).split(',')[0]} – ${fmtDateTime(m.testTo).split(',')[0]}). Samenhang score ↔ koers: huidig model ${signed(m.oldIc)}, voorstel ${signed(m.newIc)}.</p>`}
    <p class="small muted">
      ${data.paused ? '⏸️ Leren staat op pauze: het huidige model blijft zoals het is.' : `Volgende run: ${data.nextRun ? fmtDateTime(data.nextRun) : 'niet gepland'}.`}
    </p>
    <div class="row-actions">
      <button class="btn" onClick=${onRun} disabled=${busy || data.running}>${busy === 'run' || data.running ? 'Bezig…' : 'Nu leren'}</button>
      <button class="btn btn-ghost" onClick=${onPause} disabled=${!!busy}>${data.paused ? 'Leren hervatten' : 'Leren pauzeren'}</button>
    </div>
  </section>`;
}

function Insights({ measured, verdictText, rules }) {
  const [seg, setSeg] = useState('alle');
  if (!measured)
    return html`<section class="card"><h2>Wat is voorspellend?</h2><p class="muted">Nog geen metingen: dat verschijnt na de eerste leer-run.</p></section>`;
  const ins = measured.insights?.[seg];
  return html`<section class="card">
    <h2>Wat is voorspellend? <span class="muted small">(${measured.samples} metingen na ${hours(measured.horizonHours)})</span></h2>
    <p class="small muted">
      Per factor: hoe goed volgde de latere koers (na ${hours(measured.horizonHours)}) de richting van die factor?
      De <strong>samenhang</strong> loopt van −1 (precies omgekeerd) via 0 (geen verband) tot +1 (perfect). In crypto is al +0,05 tot +0,10 de moeite.
      Onder ${rules.minSamples} metingen zeggen we niets.
      ${measured.withoutFeatures > 0 ? ` ${measured.withoutFeatures} oudere signalen (van vóór deze functie) tellen niet mee.` : ''}
    </p>
    <div class="filters">
      ${measured.segments.map((s) => html`<button class=${`chip ${s.key === seg ? 'on' : ''}`} onClick=${() => setSeg(s.key)}>${s.label} (${s.n})</button>`)}
    </div>
    ${GROUPS.map(([g, title]) => {
      const knobs = measured.knobs.filter((k) => k.group === g);
      if (!knobs.length) return null;
      return html`<h4>${title}</h4>
        <div class="table-wrap"><table class="facts">
          <thead><tr><th>Factor</th><th>Samenhang</th><th>Oordeel</th></tr></thead>
          <tbody>${knobs.map((k) => {
            const m = ins?.knobs?.[k.key];
            const v = m?.verdict ?? 'te_weinig_data';
            return html`<tr>
              <td class="wrap">${k.label}<div class="muted small">${m?.n ?? 0} metingen</div></td>
              <td class=${m?.ic > 0 ? 'pos' : m?.ic < 0 ? 'neg' : ''}>${m?.ic == null ? '—' : signed(m.ic)}</td>
              <td><span class="badge ${VERDICT_CLS[v]}">${verdictText[v] ?? v}</span></td>
            </tr>`;
          })}</tbody>
        </table></div>`;
    })}
    <p class="small muted">Gemeten op ${fmtDateTime(measured.ts)}. Signalen op hetzelfde moment zijn niet onafhankelijk (de hele markt beweegt mee): lees dit als een ruwe indicatie.</p>
  </section>`;
}

function Versions({ versions, onActivate, busy }) {
  const [asking, setAsking] = useState(null);
  return html`<section class="card">
    <h2>Alle modelversies</h2>
    <p class="small muted">Elke versie blijft bewaard. Terugzetten maakt een nieuwe versie met de gewichten van de gekozen versie; daarna leert Nova pas verder met nieuwe metingen.</p>
    <div class="signal-list">
      ${versions.map((v) => html`<details class="signal" open=${v.active}>
        <summary>
          <strong class="sym">v${v.id}</strong>
          ${v.active && html`<span class="badge badge-good">actief</span>`}
          <span class="muted small">${SOURCE[v.source] ?? v.source} · ${fmtDateTime(v.createdAt)} · ${v.adjustments} aanpassing(en)</span>
        </summary>
        <div class="signal-body">
          <${Lines} text=${v.summary} />
          ${!v.active &&
          (asking === v.id
            ? html`<p class="notice warn small">Model v${v.id} terugzetten? Vanaf de volgende analyse-ronde gelden dan weer de gewichten van die versie.</p>
                <div class="row-actions">
                  <button class="btn btn-primary btn-sm" disabled=${!!busy} onClick=${() => onActivate(v.id).then(() => setAsking(null))}>Ja, terugzetten</button>
                  <button class="btn btn-ghost btn-sm" onClick=${() => setAsking(null)}>Annuleren</button>
                </div>`
            : html`<button class="btn btn-sm" disabled=${!!busy} onClick=${() => setAsking(v.id)}>Terug naar deze versie</button>`)}
        </div>
      </details>`)}
    </div>
  </section>`;
}

function FeedbackCard({ f }) {
  return html`<section class="card">
    <h2>Jouw feedback</h2>
    <p class="small">${f.total === 0 ? 'Nog geen feedback gegeven.' : `${f.up}× 👍 en ${f.down}× 👎 op ${f.total} signalen.`}${' '}
      <span class="muted">Geef feedback op de pagina van een munt (bij het signaal en bij eerdere signalen).</span></p>
    ${f.recent.length > 0 &&
    html`<div class="table-wrap"><table>
      <thead><tr><th>Munt</th><th>Advies</th><th>Signaal</th><th></th><th>Opmerking</th></tr></thead>
      <tbody>${f.recent.map((r) => html`<tr>
        <td><a href=${`#/munt/${encodeURIComponent(r.coin)}`}>${r.coin}</a></td><td><${AdviceBadge} advice=${r.advice} /></td>
        <td>${fmtDateTime(r.signalTs)}</td><td>${r.vote === 1 ? '👍' : '👎'}</td><td class="wrap">${r.comment ?? '—'}</td>
      </tr>`)}</tbody>
    </table></div>`}
  </section>`;
}

function Log({ log }) {
  if (!log.length) return null;
  return html`<section class="card">
    <h2>Logboek</h2>
    <div class="table-wrap"><table>
      <thead><tr><th>Moment</th><th>Resultaat</th><th>Uitleg</th></tr></thead>
      <tbody>${log.map((r) => html`<tr><td>${fmtDateTime(r.ts)}</td><td><${Status} s=${r.status} /></td><td class="wrap small">${r.message}</td></tr>`)}</tbody>
    </table></div>
  </section>`;
}

function Rules({ r }) {
  const pct = (v) => `${Math.round(v * 100)}%`;
  return html`<section class="card">
    <details>
      <summary>Hoe leert Nova? (de veiligheidsregels)</summary>
      <ul class="small">
        <li>Elke nacht vergelijkt de leer-job de signalen met wat de koers <strong>${hours(r.horizonHours)}</strong> later deed. Per munt telt hoogstens één signaal per ${hours(r.horizonHours)}, anders tel je dezelfde beweging tientallen keren.</li>
        <li>Per factor (trend, RSI, MACD, sentiment, risicofactoren, …) wordt gemeten hoe voorspellend die was, apart voor grote munten en meme coins en voor een stijgende, dalende of zijwaartse markt (op basis van de BTC-trend).</li>
        <li>Een gewicht verandert pas vanaf <strong>${r.minSamples} metingen</strong> in die categorie, en hoogstens <strong>±${pct(r.maxStep)}</strong> per keer (nooit onder ×${nl(r.minMultiplier)} of boven ×${nl(r.maxMultiplier)}). Na een aanpassing wacht Nova op ${r.minNewSamples} nieuwe metingen.</li>
        <li><strong>Walk-forward-toets:</strong> Nova leert op de oudste ${pct(1 - r.testFraction)} van de metingen en toetst op de nieuwste ${pct(r.testFraction)}, die het nieuwe model niet gezien heeft. Alleen als het daar beter scoort dan het oude model, wordt het overgenomen.</li>
        <li>Jouw 👍/👎 telt mee bij het leren als ${nl(r.feedbackWeight, 1)} meting (samen nooit meer dan de helft van de echte metingen) en telt nooit mee in de toets.</li>
        <li>Nova past alleen gewichten aan, nooit de regels zelf (drempels, risico-blokkades) en nooit een beslissing: jij beslist.</li>
      </ul>
    </details>
  </section>`;
}

export function LearningPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [notice, setNotice] = useState(null);

  const load = () => api('/learning').then(setData).catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);

  const act = async (kind, fn) => {
    setBusy(kind);
    setNotice(null);
    try {
      setNotice(await fn());
      await load();
    } catch (e) {
      setNotice({ error: e.message });
    } finally {
      setBusy(null);
    }
  };
  const run = () => act('run', async () => ({ text: (await api('/learning/run', { method: 'POST' })).message ?? 'Klaar.' }));
  const pause = () => act('pause', async () => ({ text: (await api('/learning/pause', { method: 'PUT', body: { paused: !data.paused } })).paused ? 'Leren staat op pauze.' : 'Leren hervat.' }));
  const activate = (id) => act('activate', async () => ({ text: `Model v${id} is teruggezet (nieuwe versie v${(await api(`/learning/versions/${id}/activate`, { method: 'POST', body: { confirm: true } })).id}).` }));

  if (error) return html`<p class="error">${error}</p>`;
  if (!data) return html`<p class="muted">Laden…</p>`;

  return html`
    <section class="page-head"><h1>Wat heb ik geleerd?</h1></section>
    ${notice && html`<p class=${`notice ${notice.error ? 'bad' : ''}`}>${notice.error ?? notice.text}</p>`}
    <${ActiveModel} a=${data.active} />
    <${LastRun} data=${data} onRun=${run} onPause=${pause} busy=${busy} />
    <${Insights} measured=${data.measured} verdictText=${data.verdictText} rules=${data.rules} />
    <${Versions} versions=${data.versions} onActivate=${activate} busy=${busy} />
    <${FeedbackCard} f=${data.feedback} />
    <${Log} log=${data.log} />
    <${Rules} r=${data.rules} />
  `;
}
