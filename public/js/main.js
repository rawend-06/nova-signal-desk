import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { api, html, setCsrfToken } from './lib.js';
import { Layout } from './components/layout.js';
import { LoginPage } from './pages/login.js';
import { DashboardPage } from './pages/dashboard.js';
import { AgentsPage } from './pages/agents.js';
import { TrackRecordPage } from './pages/trackrecord.js';
import { SystemPage } from './pages/system.js';

const ROUTES = {
  dashboard: { title: 'Dashboard', component: DashboardPage },
  agents: { title: 'Agents', component: AgentsPage },
  trackrecord: { title: 'Track record', component: TrackRecordPage },
  systeem: { title: 'Systeem', component: SystemPage },
};

const currentRoute = () => {
  const name = location.hash.replace(/^#\/?/, '').split('/')[0];
  return ROUTES[name] ? name : 'dashboard';
};

function App() {
  const [auth, setAuth] = useState({ state: 'loading' });
  const [route, setRoute] = useState(currentRoute());

  useEffect(() => {
    api('/auth/me')
      .then((d) => {
        setCsrfToken(d.csrfToken);
        setAuth({ state: 'in', user: d.user });
      })
      .catch((e) => setAuth({ state: 'out', setupRequired: !!e.body?.setupRequired, offline: e.status === 0 }));

    const onHash = () => setRoute(currentRoute());
    const onUnauthorized = () => setAuth({ state: 'out' });
    window.addEventListener('hashchange', onHash);
    window.addEventListener('nova:unauthorized', onUnauthorized);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('nova:unauthorized', onUnauthorized);
    };
  }, []);

  if (auth.state === 'loading') return html`<div class="center muted">Laden…</div>`;
  if (auth.state === 'out')
    return html`<${LoginPage}
      setupRequired=${auth.setupRequired}
      offline=${auth.offline}
      onLogin=${(d) => {
        setCsrfToken(d.csrfToken);
        setAuth({ state: 'in', user: d.user });
      }}
    />`;

  const Page = ROUTES[route].component;
  const logout = async () => {
    try {
      await api('/auth/logout', { method: 'POST' });
    } finally {
      setCsrfToken(null);
      setAuth({ state: 'out' });
    }
  };
  return html`<${Layout} route=${route} routes=${ROUTES} user=${auth.user} onLogout=${logout}>
    <${Page} />
  <//>`;
}

render(html`<${App} />`, document.getElementById('app'));

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
