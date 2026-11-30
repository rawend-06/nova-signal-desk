import { html } from '../lib.js';

const ICONS = { dashboard: '📊', portfolio: '💼', chat: '💬', agents: '🤖', trackrecord: '🎯', geleerd: '🧠', systeem: '⚙️' };

export function Disclaimer() {
  return html`<p class="disclaimer">⚠️ Geen financieel advies. Jij beslist.</p>`;
}

export function Layout({ route, routes, user, onLogout, children }) {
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
        <button class="btn btn-ghost btn-sm" onClick=${onLogout} title=${`Uitloggen (${user.username})`}>Uitloggen</button>
      </header>
      <main class="content">
        <${Disclaimer} />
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
