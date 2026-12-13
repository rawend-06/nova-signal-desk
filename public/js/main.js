import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { api, html, priceUnit, setCsrfToken, setCurrency } from './lib.js';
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
import { clearSnapshot, isOffline, loadSnapshot } from './offline.js';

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
  const [guard, setGuard] = useState(null); // nepgeld-modus, verlieslimiet-pauze en weergavevaluta
  const signedIn = auth.state === 'in';

  const applyGuard = (state) => {
    setCurrency(state.currency);
    setGuard(state);
  };
  useEffect(() => {
    if (!signedIn) return undefined;
    const load = () => api('/guard').then(applyGuard).catch(() => {});
    load();
    window.addEventListener('nova:guard', load);
    return () => window.removeEventListener('nova:guard', load);
  }, [signedIn, route.name, route.param]);

  useEffect(() => {
    const connect = () =>
      api('/auth/me')
        .then((d) => {
          setCsrfToken(d.csrfToken);
          setAuth({ state: 'in', user: d.user });
        })
        .catch((e) => {
          if (e.status === 401) clearSnapshot();
          // Zonder verbinding: het bewaarde dashboard tonen, als dat er is.
          if (isOffline(e) && loadSnapshot()) return setAuth({ state: 'offline' });
          return setAuth({ state: 'out', setupRequired: !!e.body?.setupRequired, offline: isOffline(e) });
        });
    connect();
    window.addEventListener('online', connect);

    const onHash = () => setRoute(currentRoute());
    const onUnauthorized = () => {
      clearSnapshot();
      setAuth({ state: 'out' });
    };
    window.addEventListener('hashchange', onHash);
    window.addEventListener('nova:unauthorized', onUnauthorized);
    return () => {
      window.removeEventListener('online', connect);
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

  if (auth.state === 'offline')
    return html`<${Layout} route=${route.name} routes=${ROUTES} user=${null} offline=${true}>
      ${route.name === 'dashboard'
        ? html`<${DashboardPage} />`
        : html`<p class="notice warn">📴 Geen verbinding. Alleen het <a href="#/dashboard">Dashboard</a> is offline te bekijken.</p>`}
    <//>`;

  const Page = ROUTES[route.name].component;
  const logout = async () => {
    try {
      await api('/auth/logout', { method: 'POST' });
    } finally {
      clearSnapshot();
      setCsrfToken(null);
      setAuth({ state: 'out' });
    }
  };
  const toggleCurrency = async () => {
    const code = guard?.currency.chosen === 'EUR' ? 'USD' : 'EUR';
    applyGuard(await api('/guard/currency', { method: 'PUT', body: { code } }));
  };
  // De pagina opnieuw opbouwen als de valuta wijzigt, zodat alle bedragen meeveranderen.
  return html`<${Layout} route=${route.name} routes=${ROUTES} user=${auth.user} onLogout=${logout} guard=${guard} onCurrency=${toggleCurrency}>
    <${Page} key=${`${route.name}/${route.param}/${priceUnit()}`} param=${route.param} />
  <//>`;
}

render(html`<${App} />`, document.getElementById('app'));

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
