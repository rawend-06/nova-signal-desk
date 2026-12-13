// Kaart "Back-ups" op de Systeem-pagina: overzicht, nu maken, downloaden en terugzetten.
import { useEffect, useState } from 'preact/hooks';
import { api, html, fmtBytes, fmtDateTime } from '../lib.js';

const label = (f) => f.retention ?? (f.kind === 'nova' ? 'extra (tijdelijk)' : 'veiligheidskopie');

export function Backups() {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(null); // { kind: 'download' | 'restore', name }
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState(null);

  const load = () => api('/backups').then(setData).catch((e) => setMsg({ error: e.message }));
  useEffect(() => {
    load();
  }, []);

  const make = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api('/backups', { method: 'POST', body: {} });
      setMsg({ ok: `Back-up gemaakt en gecontroleerd: ${r.name}` });
    } catch (e) {
      setMsg({ error: e.message });
    } finally {
      setBusy(false);
      load();
    }
  };

  const ask = (kind, name) => {
    setAsking(kind ? { kind, name } : null);
    setPassword('');
    setCode('');
    setMsg(null);
  };
  const secrets = () => ({ password, ...(code.trim() ? { code: code.trim() } : {}) });

  const submit = async (e) => {
    e.preventDefault();
    const { kind, name } = asking;
    if (!password || (data.needsCode && !code.trim())) return setMsg({ error: data.needsCode ? 'Vul je wachtwoord en code in.' : 'Vul je wachtwoord in.' });
    setBusy(true);
    setMsg(null);
    try {
      if (kind === 'download') {
        const { url } = await api(`/backups/${encodeURIComponent(name)}/download`, { method: 'POST', body: secrets() });
        ask(null);
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        document.body.append(a);
        a.click();
        a.remove();
        setMsg({ ok: `Download van ${name} gestart.` });
      } else {
        const r = await api(`/backups/${encodeURIComponent(name)}/restore`, { method: 'POST', body: { confirm: name, ...secrets() } });
        ask(null);
        setMsg({
          ok: r.restarting
            ? 'De app herstart nu en zet de back-up terug. Daarna moet je opnieuw inloggen.'
            : 'Klaargezet. Herstart de app om de back-up terug te zetten.',
        });
        // Na een herstart blijft de knop uit: de pagina vraagt vanzelf om opnieuw in te loggen.
        if (r.restarting) return undefined;
        load();
      }
    } catch (err) {
      setMsg({ error: err.message });
      setCode('');
    }
    setBusy(false);
    return undefined;
  };

  if (!data) return html`<section class="card"><h2>Back-ups</h2>${msg?.error ? html`<p class="error small">${msg.error}</p>` : html`<p class="muted">Laden…</p>`}</section>`;

  return html`<section class="card">
    <h2>Back-ups</h2>
    <p class="muted small">
      Elke nacht (<code>${data.cron}</code>) maakt de app een kopie van de database en controleert die. Bewaard: de laatste 7 dagen en
      daarvoor 4 weken. Map: <code class="break">${data.dir}</code>. Een back-up op dezelfde schijf beschermt niet tegen een kapotte schijf: download er
      af en toe een naar een ander toestel, en bewaar die veilig (al je gegevens zitten erin, ook de gegevens om in te loggen).
    </p>
    ${data.pending && html`<p class="warn-text small">Klaargezet om terug te zetten bij de volgende start: ${data.pending}</p>`}
    <p>
      <button class="btn" onClick=${make} disabled=${busy}>${busy ? 'Bezig…' : 'Nu een back-up maken'}</button>
      ${msg?.ok && html` <span class="pos small" role="status">${msg.ok}</span>`}
      ${msg?.error && !asking && html` <span class="error small" role="alert">${msg.error}</span>`}
    </p>
    ${asking &&
    html`<form class="notice warn" role="alertdialog" aria-label=${asking.kind === 'restore' ? 'Back-up terugzetten' : 'Back-up downloaden'} onSubmit=${submit} novalidate>
      <p><strong>${asking.name} ${asking.kind === 'restore' ? 'terugzetten?' : 'downloaden'}</strong></p>
      <p class="small">
        ${asking.kind === 'restore'
          ? 'Alles wat na dat moment is toegevoegd verdwijnt uit de app. De huidige gegevens worden eerst bewaard als veiligheidskopie. De app herstart, en je logt opnieuw in met het wachtwoord en de tweestapsverificatie van toen (stond die toen uit, dan staat ze weer uit).'
          : 'Het bestand bevat al je gegevens. Bevestig dat jij het bent.'}
      </p>
      <div class="form-grid">
        <label>Je wachtwoord<input type="password" autocomplete="current-password" value=${password} onInput=${(e) => setPassword(e.currentTarget.value)} /></label>
        ${data.needsCode &&
        html`<label>Code uit de app<input inputmode="numeric" autocomplete="one-time-code" autocapitalize="none" value=${code} onInput=${(e) => setCode(e.currentTarget.value)} /></label>`}
        <div class="form-foot">
          <button class="btn btn-primary" disabled=${busy}>${busy ? 'Bezig…' : asking.kind === 'restore' ? 'Ja, terugzetten' : 'Downloaden'}</button>
          <button type="button" class="btn btn-ghost" onClick=${() => ask(null)} disabled=${busy}>Annuleren</button>
        </div>
      </div>
      ${msg?.error && html`<p class="error small" role="alert">${msg.error}</p>`}
    </form>`}
    ${data.files.length === 0
      ? html`<p class="muted small">Nog geen back-ups.</p>`
      : html`<div class="table-wrap"><table>
          <thead><tr><th>Back-up</th><th>Acties</th></tr></thead>
          <tbody>${data.files.map(
            (f) => html`<tr key=${f.name}>
              <td title=${f.name}>${fmtDateTime(f.ts)}<br /><span class="muted small">${label(f)} · ${fmtBytes(f.size)}</span></td>
              <td class="actions">
                <button class="btn btn-sm" onClick=${() => ask('download', f.name)} disabled=${busy} aria-label=${`Download ${f.name}`}>Download</button>${' '}
                <button class="btn btn-sm btn-ghost" onClick=${() => ask('restore', f.name)} disabled=${busy} aria-label=${`Zet ${f.name} terug`}>Terugzetten</button>
              </td>
            </tr>`,
          )}</tbody>
        </table></div>`}
  </section>`;
}
