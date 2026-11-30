// De "Waarom?"-sectie op de muntpagina (fase 9). De teksten komen van de server (src/explain/why.js),
// berekend uit de cijfers; hier staat alleen de weergave.
import { html, fmtDateTime } from '../lib.js';
import { Term, explainer } from './term.js';

const DOT = { pos: 'dot-good', neg: 'dot-bad', neutral: 'dot-muted' };
const TONE_WORD = { pos: 'wijst eerder omhoog', neg: 'wijst eerder omlaag', neutral: 'geen duidelijke richting' };
const day = (ms) => (ms ? fmtDateTime(ms).split(',')[0] : 'datum onbekend');

function questions(symbol, scenarios) {
  const support = scenarios.some((s) => s.kind === 'down' && s.level != null);
  return [
    `Waarom zou ${symbol} kunnen stijgen?`,
    `Waarom zou ${symbol} kunnen dalen?`,
    `Leg de RSI van ${symbol} eens uit`,
    support ? `Wat als ${symbol} onder steun zakt?` : `Waar moet ik op letten bij ${symbol}?`,
    `Hoe zeker is het model over ${symbol}?`,
  ];
}

function Side({ title, items, ex }) {
  return html`<div>
    <h3>${title}</h3>
    ${items.length
      ? html`<ul class="why-list">${items.map((x) => html`<li>${ex(x)}</li>`)}</ul>`
      : html`<p class="muted small">Op dit moment wijst weinig in de gegevens daarop. Dat kan snel veranderen.</p>`}
  </div>`;
}

export function WhyCard({ why }) {
  if (!why) return null;
  const ex = explainer();
  const c = why.certainty;
  return html`<section class="card why" id="waarom">
    <h2>Waarom?</h2>
    ${why.stale.length > 0 && html`<p class="notice warn small">⚠️ ${why.stale.join(' ')}</p>`}

    <h3>Wat er nu gebeurt</h3>
    <dl class="now-list">
      ${why.now.map(
        (n) => html`<div>
          <dt><span class=${`dot ${DOT[n.tone]}`} title=${TONE_WORD[n.tone]}></span> ${n.title} <${Term} k=${n.key} /><span class="sr-only"> (${TONE_WORD[n.tone]})</span></dt>
          <dd>${ex(n.text)}</dd>
        </div>`,
      )}
    </dl>

    <div class="two-col">
      <${Side} title="📈 Waarom het zou kunnen stijgen" items=${why.up} ex=${ex} />
      <${Side} title="📉 Waarom het zou kunnen dalen" items=${why.down} ex=${ex} />
    </div>
    <p class="muted small">Beide kanten staan er altijd, ook als het advies duidelijk één kant op gaat. Niemand weet wat de koers gaat doen.</p>

    <h3>Scenario's</h3>
    ${why.scenarios.length
      ? html`<ul class="scenarios">${why.scenarios.map((s) => html`<li class=${`scen-${s.kind}`}><strong>${s.title}</strong><span>${ex(s.text)}</span></li>`)}</ul>`
      : html`<p class="muted small">Te weinig koersgegevens voor concrete niveaus.</p>`}

    <h3>Waar je op moet letten</h3>
    <ul class="why-list">${why.watch.signals.map((s) => html`<li>${ex(s)}</li>`)}</ul>
    <h4>Komende events</h4>
    ${why.watch.events.length
      ? html`<ul class="plain small">
          ${why.watch.events.map(
            (e) => html`<li>
              <span class="muted">${day(e.date)}</span> <strong>${e.label}</strong> (${e.coin ?? 'hele markt'}):
              ${' '}${e.url ? html`<a href=${e.url} target="_blank" rel="noopener noreferrer">${e.title}</a>` : e.title}
            </li>`,
          )}
        </ul>
        <p class="muted small">Automatisch uit nieuwskoppen gehaald: kan onvolledig of fout zijn.</p>`
      : html`<p class="muted small">Geen events gevonden in het nieuws. Dat betekent niet dat er niets aankomt.</p>`}

    <h3>Hoe zeker is het model? <${Term} k="betrouwbaarheid" /></h3>
    <p>${ex(c.summary)}</p>
    ${c.reasons.length > 0 && html`<ul class="why-list small">${c.reasons.map((r) => html`<li>${ex(r)}</li>`)}</ul>`}
    ${c.history.length > 0 &&
    html`<h4>Hoe goed deed dit type signaal het eerder? <${Term} k="trefkans" /></h4>
      <ul class="why-list small">${c.history.map((h) => html`<li>${ex(h)}</li>`)}</ul>
      <p class="muted small">Resultaten uit het verleden zeggen niets zeker over de toekomst. Alles staat op de pagina <a href="#/trackrecord">Track record</a>.</p>`}

    <h3>Vraag door aan Nova</h3>
    <div class="filters">
      ${questions(why.coin, why.scenarios).map((q) => html`<a class="chip" href=${`#/chat/${encodeURIComponent(q)}`}>${q}</a>`)}
    </div>
  </section>`;
}
