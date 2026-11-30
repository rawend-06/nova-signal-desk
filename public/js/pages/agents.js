import { useEffect, useState } from 'preact/hooks';
import { api, html, fmtAgo, fmtDateTime, fmtDuration, StatusBadge } from '../lib.js';

// Leesbare naam van een leer-segment (zelfde als op de pagina "Geleerd").
const SEG_LABEL = (seg) => {
  if (seg === 'alle') return 'alle munten';
  const [t, p] = seg.split('|');
  return `${t === 'meme' ? 'meme coins' : 'grote munten'}${p ? ` in een ${p}e markt` : ''}`;
};

function AgentCard({ agent, panel, onChange }) {
  const [weight, setWeight] = useState(String(agent.weight));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => setWeight(String(agent.weight)), [agent.weight]);

  const save = async (patch) => {
    setSaving(true);
    setError(null);
    try {
      await api(`/agents/${agent.name}`, { method: 'PATCH', body: patch });
      onChange();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const saveWeight = () => {
    const w = Number(weight.replace(',', '.'));
    if (!Number.isFinite(w) || w < 0) return setError('Gewicht moet een getal ≥ 0 zijn.');
    if (w !== agent.weight) save({ weight: w });
  };

  const last = agent.lastRun;
  return html`
    <article class=${`card agent ${agent.enabled ? '' : 'is-off'}`}>
      <header class="agent-head">
        <span class="agent-icon" aria-hidden="true">${agent.icon}</span>
        <div class="agent-title">
          <h2>${agent.name}</h2>
          <p class="muted small">${agent.description}</p>
        </div>
        <label class="switch" title=${agent.enabled ? 'Uitzetten' : 'Aanzetten'}>
          <input
            type="checkbox"
            checked=${agent.enabled}
            disabled=${saving}
            onChange=${(e) => save({ enabled: e.currentTarget.checked })}
          />
          <span class="slider"></span>
          <span class="sr-only">Agent ${agent.name} aan/uit</span>
        </label>
      </header>

      ${panel &&
      html`<div class="conclusion">
        <p class="small"><span class=${`dot ${panel.running ? 'dot-good' : panel.enabled ? 'dot-muted' : 'dot-bad'}`}></span> ${panel.activity}</p>
        ${panel.conclusion && html`<p class="small"><strong>Conclusie:</strong> ${panel.conclusion.text}</p>`}
      </div>`}
      <dl class="kv">
        <dt>Gewicht</dt>
        <dd>
          <input
            class="input-sm"
            type="number"
            inputmode="decimal"
            min="0"
            max="3"
            step="0.1"
            value=${weight}
            disabled=${saving}
            onInput=${(e) => setWeight(e.currentTarget.value)}
            onBlur=${saveWeight}
            onKeyDown=${(e) => e.key === 'Enter' && saveWeight()}
          />
          <span class="muted small"> (standaard ${agent.defaultWeight})</span>
          ${Object.keys(agent.learned ?? {}).length > 0 &&
          html`<p class="small muted learned">🧠 Geleerd: ${Object.entries(agent.learned)
            .map(([seg, m]) => `×${m.toLocaleString('nl-BE', { maximumFractionDigits: 2 })} voor ${SEG_LABEL(seg)}`)
            .join(', ')} — <a href="#/geleerd">waarom?</a></p>`}
        </dd>
        <dt>Laatst gedraaid</dt>
        <dd>
          ${last
            ? html`${fmtAgo(last.startedAt ?? last.finishedAt)} <${StatusBadge} status=${last.status} />`
            : html`<span class="muted">nog nooit</span>`}
        </dd>
        <dt>Duur</dt>
        <dd>${fmtDuration(last?.durationMs)}${agent.recent.avgDurationMs ? html` <span class="muted small">(gem. ${fmtDuration(agent.recent.avgDurationMs)})</span>` : ''}</dd>
        <dt>Fouten (laatste 20)</dt>
        <dd>${agent.recent.failed} / ${agent.recent.runs}</dd>
        <dt>Planning</dt>
        <dd>${agent.schedule ? html`<code>${agent.schedule}</code>` : html`<span class="muted">alleen in volledige ronde</span>`}</dd>
        <dt>Hangt af van</dt>
        <dd>${agent.dependsOn.length ? agent.dependsOn.join(', ') : html`<span class="muted">niets</span>`}</dd>
        <dt>Gebruikt AI</dt>
        <dd>${agent.usesAI ? 'ja (AI-wachtrij)' : 'nee'}</dd>
      </dl>
      ${last?.meta?.note && html`<p class="muted small">ℹ️ ${last.meta.note}</p>`}
      ${last?.error && html`<p class="error small">${last.error}</p>`}
      ${agent.lastError &&
      agent.lastError !== last &&
      agent.lastError.startedAt !== last?.startedAt &&
      html`<p class="muted small">Laatste fout (${fmtDateTime(agent.lastError.startedAt ?? agent.lastError.finishedAt)}): ${agent.lastError.error}</p>`}
      ${error && html`<p class="error small">${error}</p>`}
    </article>
  `;
}

function NovaCard({ nova }) {
  return html`<article class="card agent nova-card">
    <header class="agent-head">
      <span class="agent-icon" aria-hidden="true">${nova.icon}</span>
      <div class="agent-title">
        <h2>Nova</h2>
        <p class="muted small">Hoofdagent: roept de andere agents aan, combineert hun scores en schrijft het rapport.</p>
      </div>
    </header>
    <p class="small"><span class=${`dot ${nova.running ? 'dot-good' : 'dot-muted'}`}></span> ${nova.activity}</p>
    <p class="small"><strong>Conclusie:</strong> ${nova.conclusion}${nova.lastSignalTs ? ` (${fmtAgo(nova.lastSignalTs)})` : ''}</p>
  </article>`;
}

export function AgentsPage() {
  const [data, setData] = useState(null);
  const [panel, setPanel] = useState(null);
  const [error, setError] = useState(null);

  const load = () =>
    Promise.all([api('/agents'), api('/agents/panel').catch(() => null)])
      .then(([d, p]) => {
        setData(d);
        setPanel(p);
        setError(null);
      })
      .catch((e) => setError(e.message));

  useEffect(() => {
    load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, []);

  return html`
    <section class="page-head">
      <h1>Agents</h1>
    </section>
    <p class="muted">
      Nova (🌟) is de hoofdagent: elke ronde roept ze deze onderagenten aan, verzamelt hun deelscores (-100 tot +100) en
      combineert ze volgens het gewicht. Een agent die uitstaat of faalt, blokkeert de rest niet.
    </p>
    ${error && html`<p class="error">${error}</p>`}
    ${data?.loadErrors?.length > 0 &&
    html`<section class="card notice bad">
      <h2>Niet geladen agent-bestanden</h2>
      <ul>
        ${data.loadErrors.map((e) => html`<li><code>${e.file}</code>: ${e.errors.join(' ')}</li>`)}
      </ul>
    </section>`}
    ${!data
      ? html`<p class="muted">Laden…</p>`
      : html`${panel && html`<${NovaCard} nova=${panel.nova} />`}
        <div class="grid">${data.agents.map((a) => html`<${AgentCard} key=${a.name} agent=${a} panel=${panel?.agents.find((p) => p.name === a.name)} onChange=${load} />`)}</div>`}
  `;
}
