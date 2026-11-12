import { useEffect, useRef, useState } from 'preact/hooks';
import { api, html, fmtAgo, fmtDateTime, fmtDuration, StatusBadge } from '../lib.js';

export function DashboardPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const poll = useRef(null);

  const load = async () => {
    try {
      const { runs } = await api('/runs?limit=10');
      const latest = runs.find((r) => r.status !== 'running') ?? runs[0];
      const detail = latest ? await api(`/runs/${latest.id}`) : null;
      const market = await api('/market').catch(() => null);
      const pulse = await api('/pulse').catch(() => null);
      setData({ runs, detail, market, pulse });
      setError(null);
      return runs;
    } catch (e) {
      setError(e.message);
      return [];
    }
  };

  useEffect(() => {
    load();
    return () => clearTimeout(poll.current);
  }, []);

  const refresh = async () => {
    setRefreshing(true);
    try {
      const { runId } = await api('/runs', { method: 'POST', body: {} });
      const wait = async () => {
        const { run } = await api(`/runs/${runId}`);
        if (run.status === 'running') poll.current = setTimeout(wait, 1500);
        else {
          await load();
          setRefreshing(false);
        }
      };
      wait();
    } catch (e) {
      setError(e.message);
      setRefreshing(false);
    }
  };

  const run = data?.detail?.run;
  const coins = Object.entries(run?.summary?.coins ?? {});
  const market = data?.market;
  const pulse = data?.pulse;
  const g = market?.global;
  const fmtPrice = (p) => (p >= 100 ? p.toFixed(0) : p >= 1 ? p.toFixed(2) : p.toPrecision(3));
  const fmtPct = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(1)}%`);
  const tone = (v) => (v > 0 ? 'pos' : v < 0 ? 'neg' : '');

  return html`
    <section class="page-head">
      <h1>Dashboard</h1>
      <button class="btn btn-primary" onClick=${refresh} disabled=${refreshing}>
        ${refreshing ? 'Bezig met analyseren…' : '↻ Nu vernieuwen'}
      </button>
    </section>
    ${error && html`<p class="error">${error}</p>`}

    <section class="card">
      <h2>Laatste analyse-ronde</h2>
      ${!data
        ? html`<p class="muted">Laden…</p>`
        : !run
          ? html`<p class="muted">Nog geen ronde gedraaid. Klik op “Nu vernieuwen”.</p>`
          : html`
              <dl class="kv">
                <dt>Status</dt>
                <dd><${StatusBadge} status=${run.status} /></dd>
                <dt>Gestart</dt>
                <dd>${fmtDateTime(run.startedAt)} <span class="muted">(${fmtAgo(run.startedAt)})</span></dd>
                <dt>Duur</dt>
                <dd>${fmtDuration(run.finishedAt ? run.finishedAt - run.startedAt : null)}</dd>
                <dt>Aanleiding</dt>
                <dd>${run.trigger}</dd>
              </dl>
              ${run.missing?.length > 0 &&
              html`<p class="notice warn">
                Ontbrekende agents in deze ronde: ${run.missing.map((m) => `${m.agent} (${m.status})`).join(', ')}.
                Het resultaat is daardoor minder betrouwbaar.
              </p>`}
              <ul class="agent-chips">
                ${data.detail.agents.map(
                  (a) => html`<li title=${a.error ?? a.meta?.note ?? ''}>
                    <span>${a.agent}</span> <${StatusBadge} status=${a.status} />
                    ${a.meta?.status === 'not_implemented' && html`<span class="muted small">nog niet gebouwd</span>`}
                  </li>`,
                )}
              </ul>
            `}
    </section>

    <section class="card">
      <h2>Markt</h2>
      ${!market || market.coins.length === 0
        ? html`<p class="muted">Nog geen marktdata. Radar haalt die op bij de eerstvolgende ronde (of klik op “Nu vernieuwen”).</p>`
        : html`
            <dl class="kv">
              <dt>BTC-dominantie</dt>
              <dd>${g?.btcDominance != null ? `${g.btcDominance.toFixed(1)}%` : '—'}</dd>
              <dt>Fear & Greed</dt>
              <dd>${g?.fearGreed != null ? `${g.fearGreed} (${g.fearGreedLabel})` : '—'}</dd>
              <dt>EUR/USD</dt>
              <dd>${g?.eurPerUsd != null ? `1 USD = ${g.eurPerUsd.toFixed(4)} EUR` : '—'}</dd>
            </dl>
            <div class="table-wrap">
              <table>
                <thead><tr><th>Munt</th><th>Prijs (USD)</th><th>24u</th><th>7d</th></tr></thead>
                <tbody>
                  ${market.coins.map(
                    (c) => html`<tr>
                      <td><strong>${c.coin}</strong></td>
                      <td>${fmtPrice(c.price)}</td>
                      <td class=${tone(c.change24hPct)}>${fmtPct(c.change24hPct)}</td>
                      <td class=${tone(c.change7dPct)}>${fmtPct(c.change7dPct)}</td>
                    </tr>`,
                  )}
                </tbody>
              </table>
            </div>
          `}
      ${market &&
      html`<p class="muted small">
        Bronnen:
        ${market.sources.map(
          (src) =>
            html`<span title=${src.lastError ?? ''}>${src.label}: ${src.lastOkAt ? fmtAgo(src.lastOkAt) : 'nog niet'}${src.failCount > 0 ? ` ⚠️ ${src.failCount}× mislukt` : ''}</span>${' · '}`,
        )}
      </p>`}
    </section>

    <section class="card">
      <h2>Nieuws & sentiment</h2>
      ${!pulse || !pulse.lastRun
        ? html`<p class="muted">Pulse heeft nog niet gedraaid. Het haalt elke 30 minuten nieuws en berichten op.</p>`
        : html`
            ${pulse.lastRun.status === 'error' || pulse.lastRun.status === 'timeout'
              ? html`<p class="notice warn">De laatste Pulse-run is mislukt; de cijfers hieronder kunnen verouderd zijn.</p>`
              : null}
            ${pulse.lastRun.meta?.pumpDump?.length > 0 &&
            html`<p class="notice warn">⚠️ Mogelijke pump & dump (hype zonder nieuws of volume): <strong>${pulse.lastRun.meta.pumpDump.join(', ')}</strong></p>`}
            ${pulse.lastRun.meta?.spikes?.length > 0 &&
            html`<p class="notice">📈 Veel meer vermeldingen dan normaal: ${pulse.lastRun.meta.spikes.map((s) => `${s.coin} (×${s.ratio})`).join(', ')}</p>`}
            ${pulse.coins.length === 0
              ? html`<p class="muted">${pulse.lastRun.meta?.note ?? 'Nog te weinig berichten voor een sentiment-score.'}</p>`
              : html`<div class="table-wrap"><table>
                  <thead><tr><th>Munt</th><th>Sentiment</th><th>Betrouwbaarheid</th><th>Berichten 24u</th><th>Nieuws</th></tr></thead>
                  <tbody>
                    ${pulse.coins.map(
                      (c) => html`<tr title=${c.warnings.join(' ')}>
                        <td><strong>${c.coin}</strong>${c.factors.pump_dump ? ' ⚠️' : ''}</td>
                        <td class=${tone(c.score)}>${c.score > 0 ? '+' : ''}${c.score}</td>
                        <td>${Math.round(c.confidence * 100)}%</td>
                        <td>${c.factors.mentions_24h}</td>
                        <td>${c.factors.news_24h}</td>
                      </tr>`,
                    )}
                  </tbody>
                </table></div>`}
            ${pulse.events.length > 0 &&
            html`<h3>Events</h3>
              <ul class="plain">
                ${pulse.events.slice(0, 8).map(
                  (e) => html`<li><span class="muted small">${e.eventAt ? fmtDateTime(e.eventAt) : 'datum onbekend'}</span>
                    ${e.coin ? html`<strong>${e.coin}</strong> ` : ''}${e.kind}: ${e.url ? html`<a href=${e.url} target="_blank" rel="noopener noreferrer">${e.title}</a>` : e.title}</li>`,
                )}
              </ul>`}
            <p class="muted small">
              Bronnen: ${(pulse.lastRun.meta?.sources ?? []).map((s) => html`<span title=${s.error ?? ''}>${s.source}${s.failed ? ' ⚠️' : ''}</span>${' · '}`)}
              ${(pulse.lastRun.meta?.skipped ?? []).map((s) => html`<span class="muted" title=${s.reason}>${s.source} (uit)</span>${' · '}`)}
            </p>
            ${pulse.lastRun.meta?.spikeNote && html`<p class="muted small">${pulse.lastRun.meta.spikeNote}</p>`}
          `}
    </section>

    <section class="card">
      <h2>Munten</h2>
      ${coins.length === 0
        ? html`<p class="muted">
            Nog geen scores. Marktdata (Radar), technische analyse (Trendline) en nieuws/sentiment (Pulse) draaien vanaf de eerste ronde; het advies (KOPEN OVERWEGEN / WACHTEN / VERMIJDEN) in fase 4. Tot dan toont
            Nova bewust niets, in plaats van cijfers te verzinnen.
          </p>`
        : html`<div class="table-wrap">
            <table>
              <thead>
                <tr><th>Munt</th><th>Voorlopige score</th><th>Betrouwbaarheid</th><th>Ontbreekt</th></tr>
              </thead>
              <tbody>
                ${coins.map(
                  ([sym, c]) => html`<tr>
                    <td><strong>${sym}</strong></td>
                    <td class=${c.score > 0 ? 'pos' : c.score < 0 ? 'neg' : ''}>${c.score}</td>
                    <td>${Math.round(c.confidence * 100)}%</td>
                    <td class="muted">${c.missing.join(', ') || '—'}</td>
                  </tr>`,
                )}
              </tbody>
            </table>
          </div>`}
    </section>
  `;
}
