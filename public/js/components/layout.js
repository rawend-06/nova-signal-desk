import { html } from '../lib.js';

const ICONS = { dashboard: '📊', portfolio: '💼', chat: '💬', agents: '🤖', trackrecord: '🎯', geleerd: '🧠', systeem: '⚙️' };

export function Disclaimer() {
  return html`<p class="disclaimer">⚠️ Geen financieel advies. Jij beslist.</p>`;
}

/** Balk voor de nepgeld-modus en de verlieslimiet-pauze (fase 14). */
function Guard({ state }) {
  if (!state) return null;
  return html`
    ${state.pause && html`<p class="guard pause" role="status">⏸️ ${state.pause.text}</p>`}
    ${state.mode === 'nepgeld' &&
    html`<p class="guard">🧪 Nepgeld-modus: begin pas met echt geld als <a href="#/portfolio/nepgeld">het nepgeld-portfolio</a> over een langere periode goed scoort.</p>`}
  `;
}

export function Layout({ route, routes, user, onLogout, offline = false, guard = null, onCurrency = null, children }) {
  // Pagina's zonder eigen tab (bv. een muntdetail) horen bij een tab: die lichten we op.
  const activeKey = routes[route]?.tab ?? route;
  const tabs = Object.entries(routes).filter(([, r]) => !r.tab);
  return html`
    <div class="shell">
      <header class="topbar">
        <a class="brand" href="#/dashboard"><img src="/icons/icon.svg" alt="" width="28" height="28" /> Nova Signal Desk</a>
        <nav class="nav-top">
          ${tabs.map(([key, r]) => html`<a href=${`#/${key}`} class=${key === activeKey ? 'active' : ''}>${r.title}</a>`)}
        </nav>
        ${guard &&
        html`<button class="btn btn-ghost btn-sm currency" onClick=${onCurrency} title="Bedragen in euro of dollar tonen" aria-label=${`Bedragen in ${guard.currency.chosen === 'EUR' ? 'euro' : 'dollar'}; klik om te wisselen`}>
          ${guard.currency.chosen === 'EUR' ? '€' : '$'}
        </button>`}
        ${user && html`<button class="btn btn-ghost btn-sm" onClick=${onLogout} title=${`Uitloggen (${user.username})`}>Uitloggen</button>`}
      </header>
      <main class="content">
        <${Disclaimer} />
        ${!offline && html`<${Guard} state=${guard} />`}
        ${children}
      </main>
      <nav class="nav-bottom">
        ${tabs.map(
          ([key, r]) =>
            html`<a href=${`#/${key}`} class=${key === activeKey ? 'active' : ''}
              ><span aria-hidden="true">${ICONS[key]}</span><span>${r.short ?? r.title}</span></a
            >`,
        )}
      </nav>
    </div>
  `;
}
