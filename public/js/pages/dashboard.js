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
      setData({ runs, detail });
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
      <h2>Munten</h2>
      ${coins.length === 0
        ? html`<p class="muted">
            Nog geen scores. De agents hebben nog geen databronnen: marktdata komt in fase 1, technische analyse in
            fase 2, sentiment in fase 3 en het advies (KOPEN OVERWEGEN / WACHTEN / VERMIJDEN) in fase 4. Tot dan toont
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
