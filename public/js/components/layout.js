import { html } from '../lib.js';

const ICONS = { dashboard: '📊', agents: '🤖', trackrecord: '🎯', systeem: '⚙️' };

export function Disclaimer() {
  return html`<p class="disclaimer">⚠️ Geen financieel advies. Jij beslist.</p>`;
}

export function Layout({ route, routes, user, onLogout, children }) {
  return html`
    <div class="shell">
      <header class="topbar">
        <a class="brand" href="#/dashboard"><img src="/icons/icon.svg" alt="" width="28" height="28" /> Nova Signal Desk</a>
        <nav class="nav-top">
          ${Object.entries(routes).map(
            ([key, r]) => html`<a href=${`#/${key}`} class=${key === route ? 'active' : ''}>${r.title}</a>`,
          )}
        </nav>
        <button class="btn btn-ghost btn-sm" onClick=${onLogout} title=${`Uitloggen (${user.username})`}>Uitloggen</button>
      </header>
      <main class="content">
        <${Disclaimer} />
        ${children}
      </main>
      <nav class="nav-bottom">
        ${Object.entries(routes).map(
          ([key, r]) =>
            html`<a href=${`#/${key}`} class=${key === route ? 'active' : ''}
              ><span aria-hidden="true">${ICONS[key]}</span><span>${r.title}</span></a
            >`,
        )}
      </nav>
    </div>
  `;
}
