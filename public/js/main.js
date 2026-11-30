import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { api, html, setCsrfToken } from './lib.js';
import { Layout } from './components/layout.js';
import { LoginPage } from './pages/login.js';
import { DashboardPage } from './pages/dashboard.js';
import { AgentsPage } from './pages/agents.js';
import { TrackRecordPage } from './pages/trackrecord.js';
import { LearningPage } from './pages/learning.js';
import { PortfolioPage } from './pages/portfolio.js';
import { CoinPage } from './pages/coin.js';
import { ChatPage } from './pages/chat.js';
import { SystemPage } from './pages/system.js';

const ROUTES = {
  dashboard: { title: 'Dashboard', component: DashboardPage },
  portfolio: { title: 'Mijn crypto', short: 'Crypto', component: PortfolioPage },
  chat: { title: 'Chat', component: ChatPage },
  munt: { title: 'Munt', component: CoinPage, tab: 'dashboard' }, // #/munt/BTC: geen eigen tab
  agents: { title: 'Agents', component: AgentsPage },
  trackrecord: { title: 'Track record', short: 'Record', component: TrackRecordPage },
  geleerd: { title: 'Geleerd', component: LearningPage },
  systeem: { title: 'Systeem', component: SystemPage },
};

// '#/munt/BTC' → { name: 'munt', param: 'BTC' }
const currentRoute = () => {
  const [name, param] = location.hash.replace(/^#\/?/, '').split('/');
  return ROUTES[name] ? { name, param: param ? decodeURIComponent(param) : null } : { name: 'dashboard', param: null };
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

  const Page = ROUTES[route.name].component;
  const logout = async () => {
    try {
      await api('/auth/logout', { method: 'POST' });
    } finally {
      setCsrfToken(null);
      setAuth({ state: 'out' });
    }
  };
  return html`<${Layout} route=${route.name} routes=${ROUTES} user=${auth.user} onLogout=${logout}>
    <${Page} key=${`${route.name}/${route.param}`} param=${route.param} />
  <//>`;
}

render(html`<${App} />`, document.getElementById('app'));

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
