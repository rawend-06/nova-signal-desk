// Systeem-pagina → "Beveiliging": tweestapsverificatie instellen/uitzetten, herstelcodes en actieve sessies.
import { useEffect, useState } from 'preact/hooks';
import { api, html, fmtAgo, fmtDateTime } from '../lib.js';

const grouped = (secret) => secret.replace(/(.{4})/g, '$1 ').trim();

/** Korte naam van een apparaat uit de user-agent. */
function device(ua) {
  if (!ua) return 'onbekend apparaat';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : null;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : null;
  return [browser, os].filter(Boolean).join(' op ') || ua.slice(0, 40);
}

function Field({ label, ...props }) {
  return html`<label>${label}<input ...${props} /></label>`;
}

function RecoveryCodes({ codes, onDone }) {
  return html`<div class="notice warn">
    <p><strong>Bewaar deze herstelcodes nu.</strong> Ze verschijnen maar één keer. Elke code werkt één keer en komt van pas als je telefoon weg is. Bewaar ze niet alleen op je telefoon (bv. in een wachtwoordmanager of op papier).</p>
    <ul class="codes">${codes.map((c) => html`<li><code>${c}</code></li>`)}</ul>
    <button class="btn btn-primary btn-sm" onClick=${onDone}>Ik heb ze bewaard</button>
  </div>`;
}

function TwoFactor({ status, reload }) {
  const [view, setView] = useState(null); // null | 'start' | 'confirm' | 'disable' | 'recovery'
  const [secret, setSecret] = useState(null);
  const [codes, setCodes] = useState(null);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const open = (v) => {
    setView(v);
    setPassword('');
    setCode('');
    setError(null);
  };
  const run = (fn) => async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err.message);
      setCode('');
    } finally {
      setBusy(false);
    }
  };
  const post = (path, body) => api(`/security/2fa/${path}`, { method: 'POST', body });

  const start = run(async () => {
    setSecret(await post('start', { password }));
    open('confirm');
  });
  const confirmCode = run(async () => {
    const d = await post('confirm', { code });
    setSecret(null);
    setCodes(d.recoveryCodes);
    open(null);
    await reload();
  });
  const disable = run(async () => {
    await post('disable', { password, code });
    open(null);
    await reload();
  });
  const renew = run(async () => {
    const d = await post('recovery', { password, code });
    setCodes(d.recoveryCodes);
    open(null);
    await reload();
  });

  const passwordField = html`<${Field} label="Je wachtwoord" type="password" autocomplete="current-password" value=${password} onInput=${(e) => setPassword(e.currentTarget.value)} />`;
  const codeField = (label) =>
    html`<${Field} label=${label} inputmode="numeric" autocomplete="one-time-code" autocapitalize="none" value=${code} onInput=${(e) => setCode(e.currentTarget.value)} />`;
  const form = (onSubmit, fields, button) => html`<form class="form-grid" onSubmit=${onSubmit}>
    ${fields}
    <div class="form-foot">
      <button class="btn btn-primary btn-sm" disabled=${busy}>${busy ? 'Bezig…' : button}</button>
      <button type="button" class="btn btn-ghost btn-sm" onClick=${() => { setSecret(null); open(null); }}>Annuleren</button>
    </div>
    ${error && html`<p class="error small" role="alert">${error}</p>`}
  </form>`;

  return html`<div>
    <h3>Tweestapsverificatie</h3>
    ${!status.readable &&
    html`<p class="notice bad small">⚠️ De 2FA-sleutel is niet te lezen (<code>data/secret.key</code> ontbreekt of past niet). Codes uit je app werken niet; log in met een herstelcode, zet de verificatie uit en stel ze opnieuw in.</p>`}
    <p class="small">
      ${status.enabled
        ? html`<span class="badge badge-good">aan</span> sinds ${fmtDateTime(status.since)}. Bij het inloggen is naast je wachtwoord een code uit je authenticator-app nodig. Herstelcodes over: ${status.recoveryCodesLeft}.`
        : html`<span class="badge badge-warn">uit</span> Zet dit aan: dan is een gelekt of geraden wachtwoord alleen niet genoeg. Werkt met elke gratis authenticator-app (bv. Aegis, 2FAS, Google Authenticator).`}
    </p>
    ${status.enabled && status.recoveryCodesLeft <= 2 && html`<p class="notice warn small">Je herstelcodes zijn bijna op: maak nieuwe.</p>`}
    ${codes && html`<${RecoveryCodes} codes=${codes} onDone=${() => setCodes(null)} />`}

    ${view === null &&
    !codes &&
    (status.enabled
      ? html`<div class="row-actions">
          <button class="btn btn-sm" onClick=${() => open('recovery')}>Nieuwe herstelcodes</button>
          <button class="btn btn-sm btn-ghost" onClick=${() => open('disable')}>Uitzetten</button>
        </div>`
      : html`<button class="btn btn-sm" onClick=${() => open('start')}>Tweestapsverificatie instellen</button>`)}

    ${view === 'start' && form(start, passwordField, 'Verder')}
    ${view === 'confirm' &&
    secret &&
    html`<ol class="small steps">
        <li>Open je authenticator-app en voeg een account toe. Op deze telefoon: <a href=${secret.uri}>open in de app</a>. Op een ander toestel: kies "sleutel invoeren" en typ deze sleutel (type: op tijd gebaseerd):<br /><code class="secret">${grouped(secret.secret)}</code></li>
        <li>Vul hieronder de code van 6 cijfers in die de app toont.</li>
      </ol>
      ${form(confirmCode, codeField('Code uit de app'), 'Inschakelen')}`}
    ${view === 'disable' && form(disable, html`${passwordField}${codeField('Code uit de app of herstelcode')}`, 'Uitzetten')}
    ${view === 'recovery' &&
    html`<p class="small muted">Je oude herstelcodes werken daarna niet meer.</p>
      ${form(renew, html`${passwordField}${codeField('Code uit de app')}`, 'Nieuwe codes maken')}`}
  </div>`;
}

export function SecurityCard() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [msg, setMsg] = useState(null);
  const load = () => api('/security').then(setData).catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);

  const endOthers = async () => {
    try {
      const d = await api('/security/sessions/end-others', { method: 'POST' });
      setMsg(`${d.ended} andere sessie(s) uitgelogd.`);
      await load();
    } catch (e) {
      setError(e.message);
    }
  };

  if (!data) return html`<section class="card"><h2>Beveiliging</h2><p class=${error ? 'error' : 'muted'}>${error ?? 'Laden…'}</p></section>`;
  const others = data.sessions.filter((s) => !s.current).length;
  return html`<section class="card">
    <h2>Beveiliging</h2>
    <${TwoFactor} status=${data.twoFactor} reload=${load} />
    <h3>Ingelogde apparaten</h3>
    <ul class="plain small">
      ${data.sessions.map(
        (s) => html`<li><strong>${device(s.userAgent)}</strong>${s.current ? html` <span class="badge badge-info">dit apparaat</span>` : ''}
          <span class="muted"> · ${s.ip ?? 'onbekend adres'} · ingelogd ${fmtDateTime(s.createdAt)} · laatst actief ${fmtAgo(s.lastSeenAt)}</span></li>`,
      )}
    </ul>
    ${others > 0 && html`<button class="btn btn-sm" onClick=${endOthers}>Alle andere apparaten uitloggen</button>`}
    ${msg && html`<p class="pos small" role="status">${msg}</p>`}
    ${error && html`<p class="error small" role="alert">${error}</p>`}
    <p class="muted small">Zie je hier iets wat je niet herkent? Log de andere apparaten uit en wijzig je wachtwoord op de server (README, "Gebruiker aanmaken").</p>
  </section>`;
}
