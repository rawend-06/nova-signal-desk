// Track record (fase 5): hoe vaak had het model gelijk, en is dat beter dan toeval?
import { useEffect, useState } from 'preact/hooks';
import { api, html, fmtAgo, fmtDateTime } from '../lib.js';
import { AdviceBadge } from '../components/signals.js';
import { Term } from '../components/term.js';

const ADVICES = ['KOPEN OVERWEGEN', 'WACHTEN', 'VERMIJDEN'];
const VERDICT = {
  te_weinig_data: { text: 'te weinig data', cls: 'badge-muted' },
  beter: { text: 'beter dan toeval', cls: 'badge-good' },
  gelijk: { text: 'als toeval', cls: 'badge-warn' },
  slechter: { text: 'slechter dan toeval', cls: 'badge-bad' },
};
const label = (h) => (h % 24 === 0 ? `${h / 24} dag${h === 24 ? '' : 'en'}` : `${h} uur`);
const pct = (v, d = 0) => (v == null ? '—' : `${(v * 100).toLocaleString('nl-BE', { maximumFractionDigits: d })}%`);
const ret = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${v.toLocaleString('nl-BE', { maximumFractionDigits: 2 })}%`);

function Verdict({ v }) {
  const d = VERDICT[v] ?? VERDICT.te_weinig_data;
  return html`<span class="badge ${d.cls}">${d.text}</span>`;
}

function Row({ name, s }) {
  return html`<tr>
    <td>${name}</td>
    <td>${s.n}</td>
    <td>${s.n ? pct(s.hitRate) : '—'}</td>
    <td class="muted">${pct(s.expectedRate)}</td>
    <td class=${s.avgReturnPct > 0 ? 'pos' : s.avgReturnPct < 0 ? 'neg' : ''}>${ret(s.avgReturnPct)}</td>
    <td><${Verdict} v=${s.verdict} /></td>
  </tr>`;
}

function Table({ title, rows, first }) {
  return html`<div class="table-wrap">
    <table>
      <thead><tr><th>${first}</th><th>Aantal</th><th>Raak</th><th>Toeval</th><th>Gem. rend.</th><th>Oordeel</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>`;
}

function Horizon({ h }) {
  return html`<section class="card">
    <h2>Na ${label(h.hours)} <span class="muted small">(${h.n} metingen)</span></h2>
    ${h.n === 0
      ? html`<p class="muted">Nog geen enkel signaal heeft dit meetmoment bereikt.</p>`
      : html`
          <h4>Per adviestype</h4>
          <${Table} first="Advies" rows=${ADVICES.map((a) => html`<${Row} name=${html`<${AdviceBadge} advice=${a} />`} s=${h.byAdvice[a]} />`)} />
          ${h.trades &&
          html`<p class="small muted">Bij KOPEN OVERWEGEN (met niveaus, n=${h.trades.n}): eerste doel eerst geraakt bij ${h.trades.target}, stop eerst geraakt bij ${h.trades.stop}, geen van beide bij ${h.trades.none}.
            Meerrendement t.o.v. alle signalen: ${ret(h.buyExcessReturnPct)}.</p>`}
          <h4>Per betrouwbaarheidsniveau</h4>
          <${Table} first="Niveau" rows=${['hoog', 'middel', 'laag'].map((l) => html`<${Row} name=${l} s=${h.byConfidence[l]} />`)} />
          <h4>Per soort munt</h4>
          <${Table} first="Soort" rows=${Object.entries(h.byType).map(([k, s]) => html`<${Row} name=${k} s=${s} />`)} />
          <details>
            <summary>Per munt</summary>
            <${Table} first="Munt" rows=${Object.entries(h.byCoin).map(([k, s]) => html`<${Row} name=${k} s=${s} />`)} />
          </details>`}
  </section>`;
}

const nlNum = (v, d = 1) => (v == null ? '—' : Number(v).toLocaleString('nl-BE', { minimumFractionDigits: d, maximumFractionDigits: d }));

function Backtest({ bt }) {
  if (!bt)
    return html`<section class="card">
      <h2>Backtest</h2>
      <p class="muted">Nog geen backtest uitgevoerd. Draai op de server: <code>npm run backtest -- --save</code> (in Docker: <code>docker compose run --rm app node scripts/backtest.js --save</code>).</p>
    </section>`;
  const r = bt.result;
  const s = r.summary;
  return html`<section class="card">
    <h2>Backtest <span class="muted small">(${fmtDateTime(bt.ts)})</span></h2>
    <p class=${s.verdict.status === 'slechter' ? 'neg' : ''}>${s.verdict.text}</p>
    <dl class="kv small">
      <dt>Periode</dt><dd>${r.period ? `${fmtDateTime(r.period.from).split(',')[0]} t/m ${fmtDateTime(r.period.to).split(',')[0]}` : '—'} · ${s.coins} munten</dd>
      <dt>Strategie</dt><dd>${nlNum(s.avgStrategyReturnPct)}% (max. daling ${nlNum(s.avgStrategyMaxDrawdownPct)}%, ${nlNum(s.avgTimeInMarketPct, 0)}% van de tijd in de markt)</dd>
      <dt>Kopen en houden</dt><dd>${nlNum(s.avgBuyHoldReturnPct)}% (max. daling ${nlNum(s.avgBuyHoldMaxDrawdownPct)}%)</dd>
      <dt>Trades</dt><dd>${s.trades}, ${nlNum(s.winRatePct, 0)}% winstgevend, gemiddeld ${nlNum(s.avgTradeReturnPct, 2)}% per trade</dd>
    </dl>
    <div class="table-wrap"><table>
      <thead><tr><th>Munt</th><th>Trades</th><th>Strategie</th><th>Houden</th></tr></thead>
      <tbody>${r.coins.filter((c) => !c.skipped).map((c) => html`<tr><td>${c.symbol}</td><td>${c.trades}</td><td>${nlNum(c.strategyReturnPct)}%</td><td>${nlNum(c.buyHoldReturnPct)}%</td></tr>`)}</tbody>
    </table></div>
    <p class="small">${r.signalVerdict.text}</p>
    <ul class="small muted">${r.notes.map((n) => html`<li>${n}</li>`)}</ul>
  </section>`;
}

export function TrackRecordPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    api('/accuracy').then(setData).catch((e) => setError(e.message));
  }, []);

  if (error) return html`<p class="error">${error}</p>`;
  if (!data) return html`<p class="muted">Laden…</p>`;
  const d = data.definitions;
  const tone = { te_weinig_data: '', toeval: 'warn-text', gemengd: 'warn-text', beter: 'pos' }[data.verdict.status];

  return html`
    <section class="page-head"><h1>Track record</h1></section>

    <section class="card">
      <h2>Is het model beter dan toeval? <${Term} k="toeval" /> <span class="muted small">trefkans <${Term} k="trefkans" /></span></h2>
      <p class=${tone}>${data.verdict.text}</p>
      <p class="small muted">
        ${data.signals} signalen opgeslagen${data.firstSignalTs ? ` (eerste ${fmtAgo(data.firstSignalTs)})` : ''}.
        Gemeten: ${data.record.map((h) => `${label(h.hours)}: ${h.n}`).join(' · ')}.
        ${Object.values(data.noData).some((n) => n > 0) ? `Niet te meten (geen koersdata): ${Object.entries(data.noData).map(([h, n]) => `${label(Number(h))}: ${n}`).join(' · ')}.` : ''}
      </p>
      <details>
        <summary class="small">Hoe wordt dit gemeten?</summary>
        <ul class="small">
          <li><strong>KOPEN OVERWEGEN</strong> is raak als de koers na het meetmoment minstens ${d.buyMinReturnPct}% hoger staat dan op het signaalmoment.</li>
          <li><strong>VERMIJDEN</strong> is raak als de koers niet gestegen is (≤ ${d.avoidMaxReturnPct}%).</li>
          <li><strong>WACHTEN</strong> is raak als er geen duidelijke beweging was (binnen de band per meetmoment: ±2% na 1 dag, ±4% na 3 dagen, ±7% na 7 dagen).</li>
          <li><strong>Toeval</strong> = hoe vaak een willekeurig signaal van dat adviestype raak zou zijn, op basis van alle signalen. In een stijgende markt is bijna elke koop "raak"; daarom tellen we pas iets als het beter is dan die basis.</li>
          <li>Onder ${d.minSamples} metingen zeggen we niets. Signalen op hetzelfde moment zijn niet onafhankelijk (de hele markt beweegt mee), dus "beter dan toeval" is een ruwe indicatie, geen bewijs. Kosten zijn hier niet meegerekend.</li>
        </ul>
      </details>
    </section>

    ${data.record.map((h) => html`<${Horizon} h=${h} />`)}

    <${Backtest} bt=${data.backtest} />

    ${data.recent.length > 0 &&
    html`<section class="card">
      <h2>Laatst gemeten</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>Munt</th><th>Advies</th><th>Signaal</th><th>Na</th><th>Rendement</th></tr></thead>
        <tbody>${data.recent.map((r) => html`<tr>
          <td>${r.coin}</td><td><${AdviceBadge} advice=${r.advice} /></td><td>${fmtDateTime(r.ts)}</td><td>${label(r.horizonH)}</td>
          <td class=${r.returnPct > 0 ? 'pos' : r.returnPct < 0 ? 'neg' : ''}>${ret(r.returnPct)}</td>
        </tr>`)}</tbody>
      </table></div>
    </section>`}
  `;
}
