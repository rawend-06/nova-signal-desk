import { useEffect, useState } from 'preact/hooks';
import { api, html, fmtAgo, fmtBytes, fmtDateTime, fmtDuration } from '../lib.js';

const dot = (tone) => html`<span class=${`dot dot-${tone}`} aria-hidden="true"></span>`;

export function SystemPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  const load = () =>
    api('/system')
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e) => setError(e.message));

  useEffect(() => {
    load();
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, []);

  if (error) return html`<p class="error">${error}</p>`;
  if (!data) return html`<p class="muted">Laden…</p>`;
  const { app, host, disk, ollama, aiQueue, jobs, heartbeats, scheduleErrors } = data;
  const memUsedPct = Math.round(((host.totalMemBytes - host.freeMemBytes) / host.totalMemBytes) * 100);

  return html`
    <section class="page-head"><h1>Systeem</h1></section>

    <div class="grid">
      <section class="card">
        <h2>App</h2>
        <dl class="kv">
          <dt>Versie</dt><dd>${app.version} (Node ${app.node})</dd>
          <dt>Actief sinds</dt><dd>${fmtDuration(app.uptimeSec * 1000)}</dd>
          <dt>Geheugen app</dt><dd>${fmtBytes(app.rssBytes)}</dd>
          <dt>Server-RAM</dt><dd>${memUsedPct}% van ${fmtBytes(host.totalMemBytes)} in gebruik</dd>
          <dt>Belasting (1/5/15 min)</dt><dd>${host.loadAvg.map((l) => l.toFixed(2)).join(' / ')} op ${host.cpus} cores</dd>
          <dt>Schijf (data)</dt>
          <dd>${disk ? html`${dot(disk.usedPct > 90 ? 'bad' : disk.usedPct > 80 ? 'warn' : 'good')} ${disk.usedPct}% gebruikt, ${fmtBytes(disk.freeBytes)} vrij` : '—'}</dd>
        </dl>
      </section>

      <section class="card">
        <h2>Ollama (lokale AI)</h2>
        <dl class="kv">
          <dt>Status</dt>
          <dd>${ollama.up ? html`${dot('good')} bereikbaar (v${ollama.version})` : html`${dot('bad')} niet bereikbaar`}</dd>
          <dt>Tekstmodel</dt>
          <dd><code>${ollama.model}</code> ${ollama.up && (ollama.modelInstalled ? dot('good') : html`${dot('warn')} <span class="small">niet geïnstalleerd</span>`)}</dd>
          <dt>Vision-model</dt>
          <dd><code>${ollama.visionModel}</code> ${ollama.up && (ollama.visionModelInstalled ? dot('good') : html`${dot('warn')} <span class="small">niet geïnstalleerd</span>`)}</dd>
          <dt>Nu geladen</dt>
          <dd>${ollama.loaded?.length ? ollama.loaded.map((m) => `${m.name} (${fmtBytes(m.sizeBytes)})`).join(', ') : html`<span class="muted">geen (spaart RAM)</span>`}</dd>
          <dt>AI-wachtrij</dt>
          <dd>${aiQueue.active ? `bezig: ${aiQueue.active.label}` : 'leeg'}${aiQueue.waiting.length ? `, ${aiQueue.waiting.length} wachtend` : ''}</dd>
          <dt>Laatste AI-taak</dt>
          <dd>${aiQueue.lastLabel ? `${aiQueue.lastLabel} — ${fmtDuration(aiQueue.lastDurationMs)}` : html`<span class="muted">nog geen</span>`}</dd>
        </dl>
        ${!ollama.up && html`<p class="muted small">${ollama.error}</p>`}
      </section>
    </div>

    <section class="card">
      <h2>Achtergrondtaken</h2>
      ${scheduleErrors.length > 0 && html`<p class="error small">Ongeldige planning: ${scheduleErrors.map((e) => `${e.name} (${e.pattern})`).join(', ')}</p>`}
      <div class="table-wrap">
        <table>
          <thead><tr><th></th><th>Taak</th><th>Planning</th><th>Volgende</th><th>Laatst gelukt</th><th>Fouten</th></tr></thead>
          <tbody>
            ${jobs.map((j) => {
              const hb = heartbeats.find((h) => h.task === j.name);
              const tone = !hb ? 'muted' : hb.failCount > 0 ? (hb.failCount > 2 ? 'bad' : 'warn') : 'good';
              return html`<tr>
                <td>${dot(tone)}</td>
                <td>${j.name}</td>
                <td><code>${j.pattern}</code></td>
                <td>${fmtDateTime(j.nextRun)}</td>
                <td>${hb?.lastOkAt ? fmtAgo(hb.lastOkAt) : html`<span class="muted">nog niet</span>`}</td>
                <td title=${hb?.lastError ?? ''}>${hb?.failCount ?? 0}</td>
              </tr>`;
            })}
          </tbody>
        </table>
      </div>
    </section>
  `;
}
