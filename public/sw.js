// Service worker (fase 14): offline app-shell en pushmeldingen.
// Strategie:
//   - app-shell (HTML/CSS/JS/vendor/iconen): eerst netwerk, bij geen verbinding uit de cache
//   - /api/*: nooit cachen (privédata). Het dashboard bewaart zelf de laatste gegevens (js/offline.js).
const CACHE = 'nova-shell-v12';
// Alles wat nodig is om de app zonder verbinding te openen (een test bewaakt dat deze lijst volledig is).
const SHELL = [
  '/',
  '/css/app.css',
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/vendor/preact.mjs',
  '/vendor/hooks.mjs',
  '/vendor/htm.mjs',
  '/vendor/lightweight-charts.mjs',
  '/js/main.js',
  '/js/lib.js',
  '/js/offline.js',
  '/js/glossary.js',
  '/js/numbers.js',
  '/js/components/backups.js',
  '/js/components/chart.js',
  '/js/components/feedback.js',
  '/js/components/layout.js',
  '/js/components/limits.js',
  '/js/components/overview.js',
  '/js/components/push.js',
  '/js/components/security.js',
  '/js/components/signals.js',
  '/js/components/term.js',
  '/js/components/why.js',
  '/js/pages/agents.js',
  '/js/pages/chat.js',
  '/js/pages/coin.js',
  '/js/pages/dashboard.js',
  '/js/pages/learning.js',
  '/js/pages/login.js',
  '/js/components/tabs.js',
  '/js/pages/watchlist.js',
  '/js/pages/scan.js',
  '/js/pages/weekly.js',
  '/js/pages/journal.js',
  '/js/pages/calculator.js',
  '/js/pages/tax.js',
  '/js/components/tokens.js',
  '/js/pages/discovery.js',
  '/js/pages/hype.js',
  '/js/pages/paper.js',
  '/js/pages/portfolio.js',
  '/js/pages/system.js',
  '/js/pages/trackrecord.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/health') return;
  const key = req.mode === 'navigate' ? '/' : req;

  event.respondWith(
    fetch(req)
      .then(async (res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(key, copy));
          return res;
        }
        // De proxy kan de app niet bereiken: liever de bewaarde versie dan een foutpagina.
        if (res.status >= 502 && res.status <= 504) return (await caches.match(key)) ?? res;
        return res;
      })
      .catch(() => caches.match(key)),
  );
});

// ── Pushmeldingen ──
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data?.json() ?? {};
  } catch {
    data = { body: event.data?.text() };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'Nova Signal Desk', {
      body: data.body || '',
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
      data: { url: data.url || '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // Alleen paden binnen de eigen app openen.
  const target = new URL(event.notification.data?.url || '/', self.location.origin);
  if (target.origin !== self.location.origin) return;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      const open = windows[0];
      if (open) return open.focus().then((w) => w.navigate(target.href));
      return self.clients.openWindow(target.href);
    }),
  );
});
