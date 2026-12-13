// Pushmeldingen op dit toestel aan- of uitzetten (fase 14).
import { useEffect, useState } from 'preact/hooks';
import { api, html, fmtDateTime } from '../lib.js';

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const fromBase64Url = (s) => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

/** Korte naam van dit toestel, zodat je ze uit elkaar kan houden. */
function deviceLabel() {
  const ua = navigator.userAgent;
  const system = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Toestel';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'browser';
  return `${system} (${browser})`;
}

/** De service worker, of een fout als die niet binnen 8 s klaar is. */
const worker = () =>
  Promise.race([navigator.serviceWorker.ready, new Promise((_, reject) => setTimeout(() => reject(new Error('De service worker is niet actief. Herlaad de pagina (alleen via https).')), 8000))]);

async function currentSubscription() {
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ?? null;
}

const toBody = (sub) => ({ endpoint: sub.endpoint, keys: { p256dh: sub.toJSON().keys.p256dh, auth: sub.toJSON().keys.auth }, label: deviceLabel() });

export function PushCard() {
  const [data, setData] = useState(null);
  const [here, setHere] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  const load = async () => {
    try {
      let d = await api('/push');
      const sub = supported() ? await currentSubscription() : null;
      // Na opnieuw inloggen hoort dit toestel weer bij de nieuwe sessie.
      if (sub && Notification.permission === 'granted') d = { ...d, ...(await api('/push/subscribe', { method: 'POST', body: toBody(sub) })) };
      setHere(!!sub);
      setData(d);
    } catch (e) {
      setMsg({ error: e.message });
    }
  };
  useEffect(() => {
    load();
  }, []);

  const run = async (fn) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
    } catch (e) {
      setMsg({ error: e.message });
    } finally {
      setBusy(false);
      await load();
    }
  };

  const enable = () =>
    run(async () => {
      if ((await Notification.requestPermission()) !== 'granted') throw new Error('Je browser mag geen meldingen tonen. Sta ze toe in de instellingen van je browser of gsm.');
      const reg = await worker();
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromBase64Url(data.publicKey) });
      await api('/push/subscribe', { method: 'POST', body: toBody(sub) });
      setMsg({ ok: 'Pushmeldingen staan aan op dit toestel.' });
    });
  const disable = () =>
    run(async () => {
      const sub = await currentSubscription();
      if (!sub) return;
      await api('/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } });
      await sub.unsubscribe();
    });
  const test = () =>
    run(async () => {
      await api('/push/test', { method: 'POST', body: {} });
      setMsg({ ok: 'Testmelding verstuurd.' });
    });
  const remove = (id) => run(() => api(`/push/devices/${id}`, { method: 'DELETE' }));

  return html`<section class="card">
    <h2>Pushmeldingen</h2>
    <p class="muted small">Dezelfde meldingen als via Telegram, rechtstreeks op je toestel (ook naast Telegram). Op een iPhone werkt dit pas nadat je de app op je beginscherm hebt gezet.</p>
    ${!supported()
      ? html`<p class="notice warn small">Deze browser ondersteunt geen pushmeldingen. Open de app via https op je gsm en zet ze op je beginscherm.</p>`
      : data &&
        html`<p class="row-actions">
          ${here
            ? html`<button class="btn btn-sm" onClick=${disable} disabled=${busy}>Uitzetten op dit toestel</button>`
            : html`<button class="btn btn-sm btn-primary" onClick=${enable} disabled=${busy}>Aanzetten op dit toestel</button>`}
          ${data.devices.length > 0 && html`<button class="btn btn-sm" onClick=${test} disabled=${busy}>Testmelding</button>`}
        </p>`}
    ${msg?.ok && html`<p class="pos small" role="status">${msg.ok}</p>`}
    ${msg?.error && html`<p class="error small" role="alert">${msg.error}</p>`}
    ${data?.devices.length > 0 &&
    html`<ul class="tx-list">
      ${data.devices.map(
        (d) => html`<li>
          <div><strong>${d.label ?? 'Toestel'}${d.current ? ' (deze sessie)' : ''}</strong><span class="muted small">Aangezet ${fmtDateTime(d.createdAt)}${d.lastOkAt ? ` · laatste melding ${fmtDateTime(d.lastOkAt)}` : ''}</span></div>
          <button class="btn btn-sm btn-ghost" onClick=${() => remove(d.id)} disabled=${busy}>Verwijderen</button>
        </li>`,
      )}
    </ul>`}
  </section>`;
}
