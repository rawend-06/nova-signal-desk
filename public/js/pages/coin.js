// Muntdetail (fase 6): grafiek met EMA's, steun/weerstand en signaalmarkeringen, daaronder indicatoren,
// sentiment-feed met bronnen, bijdragen van de agents en het rapport van Nova.
import { useEffect, useState } from 'preact/hooks';
import { api, html, fmtAgo, fmtDateTime, fmtUsd, convertUsd, priceUnit, fmtPct, tone } from '../lib.js';
import { AdviceBadge, SignalBody, num, pct, riskWord, riskClass } from '../components/signals.js';
import { Feedback } from '../components/feedback.js';
import { Term } from '../components/term.js';
import { WhyCard } from '../components/why.js';
import { StatusBadge, Reasons, eur, signedEur, signedPct } from './portfolio.js';
import { CandleChart, EMA_COLORS } from '../components/chart.js';
import { SentimentArrow } from '../components/overview.js';

const TFS = [
  ['1h', '1 uur'],
  ['4h', '4 uur'],
  ['1d', '1 dag'],
];
const nl = (v, d = 2) => (v == null ? '—' : Number(v).toLocaleString('nl-BE', { maximumFractionDigits: d }));
const price = (v) => (v == null ? '—' : fmtUsd(v));

/** Grafiekgegevens in de gekozen valuta. */
function inCurrency(chart) {
  const c = convertUsd;
  return {
    ...chart,
    candles: chart.candles.map((k) => ({ ...k, open: c(k.open), high: c(k.high), low: c(k.low), close: c(k.close) })),
    ema: Object.fromEntries(Object.entries(chart.ema ?? {}).map(([p, points]) => [p, points.map((x) => ({ ...x, value: c(x.value) }))])),
    levels: { support: (chart.levels?.support ?? []).map(c), resistance: (chart.levels?.resistance ?? []).map(c) },
  };
}

function ChartCard({ symbol }) {
  const [tf, setTf] = useState('1d');
  const [chart, setChart] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let alive = true;
    setChart(null);
    setError(null);
    api(`/coins/${symbol}/chart?tf=${tf}`)
      .then((d) => alive && setChart(inCurrency(d)))
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [symbol, tf]);

  return html`<section class="card">
    <div class="page-head tight">
      <h2>Grafiek</h2>
      <div class="filters" role="group" aria-label="Timeframe">
        ${TFS.map(([k, label]) => html`<button class=${`chip ${tf === k ? 'on' : ''}`} aria-pressed=${tf === k} onClick=${() => setTf(k)}>${label}</button>`)}
      </div>
    </div>
    ${error && html`<p class="error">${error}</p>`}
    ${!chart && !error && html`<p class="muted">Laden…</p>`}
    ${chart && !chart.candles.length && html`<p class="muted">${chart.note}</p>`}
    ${chart?.candles.length > 0 &&
    html`<${CandleChart} data=${chart} />
      <p class="legend small">
        ${Object.keys(EMA_COLORS).map((p) => html`<span><i class=${`swatch ema${p}`}></i>EMA${p}</span>`)}
        <span><i class="swatch dashed good"></i>steun</span>
        <span><i class="swatch dashed bad"></i>weerstand</span>
        <span>▲▼ = het advies veranderde</span>
      </p>
      <p class="muted small">Grafiek: <a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer">TradingView Lightweight Charts™</a>.</p>
      <p class="muted small">Laatste candle: ${fmtDateTime(chart.lastCandleTime)} (${fmtAgo(chart.lastCandleTime)}). ${chart.note ?? ''}</p>`}
  </section>`;
}

function Indicators({ t }) {
  if (!t) return html`<section class="card"><h2>Indicatoren (1 dag)</h2><p class="muted">Geen technische data: te weinig candles. Radar bouwt die op.</p></section>`;
  const i = t.indicators;
  const rsiWord = i.rsi == null ? '' : i.rsi >= 70 ? 'overbought' : i.rsi <= 30 ? 'oversold' : 'neutraal';
  const vs = (ma) => (ma == null ? '—' : `${price(ma)} (koers ${t.price > ma ? 'erboven' : 'eronder'})`);
  const trend = { up: 'stijgend (hogere toppen en bodems)', down: 'dalend (lagere toppen en bodems)', range: 'zijwaarts (geen duidelijke richting)', unknown: 'onbekend (te weinig swing-punten)' }[t.trend.structure] ?? t.trend.structure;
  return html`<section class="card">
    <h2>Indicatoren <span class="muted small">(dagcandles)</span></h2>
    <dl class="kv small">
      <dt>Trend <${Term} k="trend" /></dt><dd>${trend}</dd>
      <dt>RSI (14) <${Term} k="rsi" /></dt><dd>${nl(i.rsi, 1)} <span class="muted">${rsiWord}</span></dd>
      <dt>MACD-histogram <${Term} k="macd" /></dt><dd class=${tone(i.macdHist)}>${nl(i.macdHist, 4)} <span class="muted">${i.macdHist > 0 ? 'momentum omhoog' : i.macdHist < 0 ? 'momentum omlaag' : ''}</span></dd>
      <dt>EMA20 <${Term} k="ema" /></dt><dd>${vs(i.ema20)}</dd>
      <dt>EMA50 <${Term} k="ema" /></dt><dd>${vs(i.ema50)}</dd>
      <dt>EMA200 <${Term} k="ema200" /></dt><dd>${vs(i.ema200)}</dd>
      <dt>Bollinger %B <${Term} k="bollinger" /></dt><dd>${nl(i.bbPercentB, 2)} <span class="muted">(0 = onderband, 1 = bovenband)</span></dd>
      <dt>ATR (14) <${Term} k="atr" /></dt><dd>${price(i.atr)} <span class="muted">gemiddelde dagbeweging</span></dd>
      <dt>Volume t.o.v. gemiddeld <${Term} k="volume" /></dt><dd>${i.volumeRatio == null ? '—' : `${nl(i.volumeRatio, 2)}×`}</dd>
      <dt>Divergentie <${Term} k="divergentie" /></dt><dd>${t.divergence ? `${t.divergence.type === 'bullish' ? 'bullish' : 'bearish'} (${t.divergence.age} candles geleden)` : 'geen'}</dd>
      <dt>Steun <${Term} k="steun" /></dt><dd>${t.levels.support.map(price).join(' · ') || '—'}</dd>
      <dt>Weerstand <${Term} k="weerstand" /></dt><dd>${t.levels.resistance.map(price).join(' · ') || '—'}</dd>
    </dl>
  </section>`;
}

function Sentiment({ d }) {
  const s = d.sentiment;
  return html`<section class="card">
    <h2>Nieuws & sentiment</h2>
    ${!s
      ? html`<p class="muted">Te weinig berichten over ${d.coin.symbol} voor een sentiment-score (minimaal 2 berichten of totaalgewicht 3).</p>`
      : html`<dl class="kv small">
          <dt>Sentiment <${Term} k="sentiment" /></dt><dd><${SentimentArrow} s=${s} /></dd>
          <dt>Berichten 24u</dt><dd>${s.factors?.mentions_24h ?? '—'}</dd>
          <dt>Nieuwsartikelen 24u</dt><dd>${s.factors?.news_24h ?? '—'}</dd>
        </dl>
        ${s.warnings.length > 0 && html`<ul class="small warn-list">${s.warnings.map((w) => html`<li>⚠️ ${w}</li>`)}</ul>`}`}
    <h4>Laatste berichten (24 u)</h4>
    ${d.posts.length === 0
      ? html`<p class="muted small">Geen berichten over deze munt in de laatste 24 uur.</p>`
      : html`<ul class="feed">
          ${d.posts.map(
            (p) => html`<li>
              <span class=${p.sentiment > 0.15 ? 'pos' : p.sentiment < -0.15 ? 'neg' : 'muted'} title=${`Sentiment ${nl(p.sentiment, 2)}`}>${p.sentiment > 0.15 ? '↑' : p.sentiment < -0.15 ? '↓' : '→'}</span>
              <span>${p.url ? html`<a href=${p.url} target="_blank" rel="noopener noreferrer">${p.title}</a>` : p.title}
                <span class="muted small"> — ${p.source}, ${fmtAgo(p.ts)}</span></span>
            </li>`,
          )}
        </ul>`}
    <p class="muted small">Berichten komen van externe bronnen en zijn niet gecontroleerd.</p>
  </section>`;
}

function Agents({ agents }) {
  if (!agents.length) return null;
  return html`<section class="card">
    <h2>Wat vinden de agents?</h2>
    <div class="agent-rows">
      ${agents.map(
        (a) => html`<details class="signal">
          <summary>
            <strong class="sym">${a.agent}</strong>
            <span class=${a.score > 0 ? 'pos' : a.score < 0 ? 'neg' : ''}>${num(a.score)}</span>
            <span class="muted small">betr. ${pct(a.confidence)} · gewicht ${a.weight}</span>
          </summary>
          <div class="signal-body">
            <div class="two-col">
              <div><h4>Voor</h4>${a.pros.length ? html`<ul>${a.pros.map((p) => html`<li>${p}</li>`)}</ul>` : html`<p class="muted small">—</p>`}</div>
              <div><h4>Tegen</h4>${a.cons.length ? html`<ul>${a.cons.map((p) => html`<li>${p}</li>`)}</ul>` : html`<p class="muted small">—</p>`}</div>
            </div>
            ${a.warnings.length > 0 && html`<ul class="small warn-list">${a.warnings.map((w) => html`<li>⚠️ ${w}</li>`)}</ul>`}
          </div>
        </details>`,
      )}
    </div>
  </section>`;
}

function Freshness({ f }) {
  const age = (ts) => (ts ? fmtAgo(ts) : 'nog niet');
  return html`<section class="card">
    <h2>Bronnen en actualiteit</h2>
    <dl class="kv small">
      <dt>Signaal</dt><dd>${age(f.signal)}</dd>
      <dt>Koers (CoinGecko/Binance)</dt><dd>${age(f.market)}</dd>
      <dt>Candles 1u / 4u / 1d</dt><dd>${['1h', '4h', '1d'].map((tf) => age(f.candles[tf])).join(' · ')}</dd>
      <dt>Nieuws & sentiment</dt><dd>${age(f.pulse)}</dd>
      ${f.sources.map((s) => html`<dt>${s.label}</dt><dd title=${s.lastError ?? ''}>${age(s.lastOkAt)}${s.failCount > 0 ? ` ⚠️ ${s.failCount}× mislukt` : ''}</dd>`)}
    </dl>
  </section>`;
}

/** Jouw positie in deze munt (uit "Mijn crypto"), als je er een hebt. */
function MyPosition({ p }) {
  if (!p) return null;
  return html`<section class="card">
    <div class="page-head tight"><h2>Jouw positie</h2><${StatusBadge} status=${p.status?.status ?? 'onbekend'} /></div>
    <p>Waarde ${eur(p.valueEur)} · <span class=${tone(p.pnlEur)}>${signedEur(p.pnlEur)} (${signedPct(p.pnlPct)})</span></p>
    ${p.status?.reasons.length > 0 && html`<${Reasons} reasons=${p.status.reasons.slice(0, 3)} />`}
    <p class="small"><a href="#/portfolio">Details en keuzes in Mijn crypto →</a></p>
  </section>`;
}

export function CoinPage({ param }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let alive = true;
    api(`/coins/${encodeURIComponent(param ?? '')}`)
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [param]);

  if (error) return html`<p><a href="#/dashboard">← Dashboard</a></p><p class="error">${error}</p>`;
  if (!data) return html`<p class="muted">Laden…</p>`;
  const { coin, signal: s, market: m } = data;

  return html`
    <p class="back"><a href="#/dashboard">← Alle munten</a></p>
    <section class="page-head">
      <div>
        <h1>${coin.symbol} <span class="muted small">${coin.name}</span> ${coin.meme ? html`<span class="badge badge-warn" title="Meme coin: hoger risico">meme</span>` : ''}</h1>
        <p class="price">
          ${price(m?.price ?? s?.price)} <span class="muted small">${priceUnit()}</span>
          ${m && html`<span class=${tone(m.change24hPct)}>${fmtPct(m.change24hPct)} <span class="muted small">24u</span></span> <span class=${tone(m.change7dPct)}>${fmtPct(m.change7dPct)} <span class="muted small">7d</span></span>`}
        </p>
      </div>
      ${s && html`<div class="verdict-box"><${AdviceBadge} advice=${s.advice} /><div class="small muted">score ${num(s.score)} <${Term} k="score" /> · betrouwbaarheid ${s.confidenceLevel} (${pct(s.confidence)}) <${Term} k="betrouwbaarheid" /> · risico <span class=${riskClass(s.risk)}>${riskWord(s.risk)}</span> <${Term} k="risico" /></div></div>`}
    </section>

    <${MyPosition} p=${data.position} />

    <${ChartCard} symbol=${coin.symbol} />

    <section class="card">
      <h2>Signaal van Nova</h2>
      ${s
        ? html`<${SignalBody} s=${s} report=${data.report} />
            <p class="muted small">Signaal van ${fmtAgo(s.ts)} (ronde ${s.runId}, model ${s.modelVersion}).</p>
            <${Feedback} key=${s.id} signalId=${s.id} initial=${s.feedback} />`
        : html`<p class="muted">Nog geen signaal voor ${coin.symbol}. Dat komt na de eerstvolgende analyse-ronde.</p>`}
    </section>

    <${WhyCard} why=${data.why} />
    <${Indicators} t=${data.technical} />
    <${Sentiment} d=${data} />
    <${Agents} agents=${data.agents} />

    ${data.history.length > 1 &&
    html`<section class="card">
      <h2>Eerdere signalen</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>Moment</th><th>Advies</th><th>Score</th><th>Koers</th><th>Jouw oordeel</th></tr></thead>
        <tbody>${data.history.map((h, i) => html`<tr><td>${fmtDateTime(h.ts)}</td><td><${AdviceBadge} advice=${h.advice} /></td><td class=${h.score > 0 ? 'pos' : h.score < 0 ? 'neg' : ''}>${num(h.score)}</td><td>${price(h.price)}</td>
          <td>${i === 0 ? html`<span class="muted small">zie hierboven</span>` : html`<${Feedback} key=${h.id} signalId=${h.id} initial=${h.feedback} compact />`}</td></tr>`)}</tbody>
      </table></div>
    </section>`}

    <${Freshness} f=${data.freshness} />
  `;
}
