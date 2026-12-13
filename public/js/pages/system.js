import { useEffect, useState } from 'preact/hooks';
import { Backups } from '../components/backups.js';
import { SecurityCard } from '../components/security.js';
import { PushCard } from '../components/push.js';
import { api, html, fmtAgo, fmtBytes, fmtDateTime, fmtDuration } from '../lib.js';

const dot = (tone) => html`<span class=${`dot dot-${tone}`} aria-hidden="true"></span>`;
const LEVEL = {
  good: ['🟢', 'in orde'],
  warn: ['🟠', 'let op'],
  bad: ['🔴', 'probleem'],
};
const Level = ({ level }) => html`<span title=${LEVEL[level][1]} aria-label=${LEVEL[level][1]} role="img">${LEVEL[level][0]}</span>`;
const KIND = { signal: 'Nieuw signaal', position_status: 'Jouw positie', position_stop: 'Stop-loss', position_target: 'Doelprijs', loss_limit: 'Verlieslimiet', learning: 'Geleerd', pump_dump: 'Pump & dump', daily: 'Dagelijkse samenvatting', monitor: 'Bewaking', backup: 'Back-up', test: 'Test', watch_price: 'Prijsalarm', watch_signal: 'Advies gewijzigd', weekly: 'Weekrapport', radar_token: 'Nieuwe munt', hype_launch: 'Lancering', hype_sell: 'Hype-alarm', hype_end: 'Hype voorbij' };
const SENT = { sent: 'verstuurd', failed: 'mislukt', skipped: 'niet verstuurd (geen Telegram of pushtoestel)' };

/** Meldingen via Telegram: status, testknop en wat er recent verstuurd is. */
function Notifications() {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const load = () => api('/notifications').then(setData).catch((e) => setMsg({ error: e.message }));
  useEffect(() => {
    load();
  }, []);
  const test = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await api('/notifications/test', { method: 'POST', body: {} });
      setMsg({ ok: 'Testbericht verstuurd. Kijk in Telegram.' });
    } catch (e) {
      setMsg({ error: e.message });
    } finally {
      setBusy(false);
      load();
    }
  };
  if (!data) return html`<section class="card"><h2>Meldingen</h2><p class="muted">Laden…</p></section>`;
  return html`<section class="card">
    <h2>Meldingen en Telegram</h2>
    <p class="small">
      ${data.telegram.configured
        ? html`${dot('good')} Telegram staat aan. Je krijgt een bericht bij een nieuw sterk signaal, een pump & dump-waarschuwing, een probleem met de app en elke ochtend om 08:00 een samenvatting.`
        : html`${dot('warn')} Telegram is niet ingesteld. Maak een bot met @BotFather, zet <code>TELEGRAM_BOT_TOKEN</code> en <code>TELEGRAM_CHAT_ID</code> in <code>.env</code> en herstart de app. Tot dan worden meldingen alleen hieronder bewaard.`}
    </p>
    <p>
      <button class="btn" onClick=${test} disabled=${busy || !data.telegram.configured}>${busy ? 'Versturen…' : 'Stuur een testbericht'}</button>
      ${msg?.ok && html` <span class="pos small">${msg.ok}</span>`}
      ${msg?.error && html` <span class="error small">${msg.error}</span>`}
    </p>
    ${data.notifications.length === 0
      ? html`<p class="muted small">Nog geen meldingen.</p>`
      : html`<div class="table-wrap"><table>
          <thead><tr><th>Wanneer</th><th>Soort</th><th>Bericht</th><th>Status</th></tr></thead>
          <tbody>${data.notifications.slice(0, 12).map(
            (n) => html`<tr>
              <td>${fmtDateTime(n.ts)}</td>
              <td>${KIND[n.kind] ?? n.kind}</td>
              <td class="small">${n.text.split('\n')[0]}</td>
              <td class=${n.status === 'failed' ? 'neg' : ''} title=${n.error ?? ''}>${SENT[n.status]}</td>
            </tr>`,
          )}</tbody>
        </table></div>`}
  </section>`;
}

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
  const { app, host, disk, ollama, aiQueue, jobs, heartbeats, scheduleErrors, monitor } = data;
  const memUsedPct = Math.round(((host.totalMemBytes - host.freeMemBytes) / host.totalMemBytes) * 100);
  const checks = monitor.checks;
  const bad = checks.filter((c) => c.level === 'bad').length;
  const warn = checks.filter((c) => c.level === 'warn').length;

  return html`
    <section class="page-head"><h1>Systeem</h1></section>

    <section class="card">
      <h2>Bewaking</h2>
      <p class=${bad ? 'error' : warn ? 'warn-text' : 'pos'}>
        ${bad ? `🔴 ${bad} probleem${bad > 1 ? 'en' : ''}` : warn ? `🟠 ${warn} om op te letten` : '🟢 Alles in orde'}
        <span class="muted small"> · gecontroleerd ${fmtAgo(monitor.checkedAt)}</span>
      </p>
      <p class="muted small">
        Elke minuut controleert de app of elke achtergrondtaak op tijd gelopen heeft, of databronnen werken, of Ollama reageert en of de schijf niet vol raakt.
        🟠 = loopt achter of laatste poging mislukt. 🔴 = serieus probleem; daarvoor krijg je één Telegram-bericht (en één als het opgelost is).
      </p>
      <div class="table-wrap">
        <table>
          <thead><tr><th></th><th>Onderdeel</th><th>Status</th></tr></thead>
          <tbody>
            ${checks.map((c) => html`<tr>
              <td><${Level} level=${c.level} /></td>
              <td>${c.label}</td>
              <td class="small">${c.detail}</td>
            </tr>`)}
          </tbody>
        </table>
      </div>
    </section>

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
              const level = checks.find((c) => c.key === `task:${j.name}`)?.level;
              const tone = level ?? (!hb ? 'muted' : 'good');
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

    <${SecurityCard} />
    <${Backups} />

    <${PushCard} />
    <${Notifications} />
  `;
}
