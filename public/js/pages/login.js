import { useState } from 'preact/hooks';
import { api, html } from '../lib.js';
import { Disclaimer } from '../components/layout.js';

export function LoginPage({ onLogin, setupRequired, offline }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [needCode, setNeedCode] = useState(false); // tweede stap (tweestapsverificatie)
  const [error, setError] = useState(offline ? 'Geen verbinding met de server.' : null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onLogin(await api('/auth/login', { method: 'POST', body: { username, password, ...(needCode && code.trim() ? { code: code.trim() } : {}) } }));
    } catch (err) {
      setCode('');
      if (err.body?.totpRequired) {
        // Wachtwoord klopt: bewaren en de code vragen. De eerste keer is dat geen fout.
        setError(needCode ? err.message : null);
        setNeedCode(true);
      } else {
        setError(err.message);
        setPassword('');
        setNeedCode(false);
      }
    } finally {
      setBusy(false);
    }
  };

  return html`
    <div class="login-wrap">
      <form class="card login" onSubmit=${submit}>
        <div class="login-head">
          <img src="/icons/icon.svg" alt="" width="56" height="56" />
          <h1>Nova Signal Desk</h1>
        </div>
        ${setupRequired &&
        html`<p class="notice">
          Er is nog geen gebruiker. Maak er een aan op de server:<br />
          <code>docker compose run --rm -it app node scripts/create-user.js jouwnaam</code>
        </p>`}
        <label>
          Gebruikersnaam
          <input
            name="username"
            autocomplete="username"
            autocapitalize="none"
            required
            value=${username}
            onInput=${(e) => setUsername(e.currentTarget.value)}
          />
        </label>
        <label>
          Wachtwoord
          <input
            name="password"
            type="password"
            autocomplete="current-password"
            required
            value=${password}
            onInput=${(e) => setPassword(e.currentTarget.value)}
          />
        </label>
        ${needCode &&
        html`<label>
          Code uit je authenticator-app
          <input
            name="code"
            inputmode="numeric"
            autocomplete="one-time-code"
            autocapitalize="none"
            maxlength="32"
            ref=${(el) => el && !el.dataset.focused && ((el.dataset.focused = '1'), el.focus())}
            value=${code}
            onInput=${(e) => setCode(e.currentTarget.value)}
          />
          <span class="small">Telefoon niet bij de hand? Vul een herstelcode in.</span>
        </label>`}
        ${error && html`<p class="error" role="alert">${error}</p>`}
        <button class="btn btn-primary" type="submit" disabled=${busy}>${busy ? 'Bezig…' : 'Inloggen'}</button>
        <${Disclaimer} />
      </form>
    </div>
  `;
}
