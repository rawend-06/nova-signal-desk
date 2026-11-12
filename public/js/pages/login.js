import { useState } from 'preact/hooks';
import { api, html } from '../lib.js';
import { Disclaimer } from '../components/layout.js';

export function LoginPage({ onLogin, setupRequired, offline }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(offline ? 'Geen verbinding met de server.' : null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onLogin(await api('/auth/login', { method: 'POST', body: { username, password } }));
    } catch (err) {
      setError(err.message);
      setPassword('');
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
        ${error && html`<p class="error" role="alert">${error}</p>`}
        <button class="btn btn-primary" type="submit" disabled=${busy}>${busy ? 'Bezig…' : 'Inloggen'}</button>
        <${Disclaimer} />
      </form>
    </div>
  `;
}
