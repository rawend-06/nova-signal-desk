// Kaart "Back-ups" op de Systeem-pagina: overzicht, nu maken, downloaden en terugzetten.
import { useEffect, useState } from 'preact/hooks';
import { api, html, fmtBytes, fmtDateTime } from '../lib.js';

const label = (f) => f.retention ?? (f.kind === 'nova' ? 'extra (tijdelijk)' : 'veiligheidskopie');

export function Backups() {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(null); // naam van de back-up waarvoor we om bevestiging vragen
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

  const restore = async (name) => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api(`/backups/${encodeURIComponent(name)}/restore`, { method: 'POST', body: { confirm: name } });
      setMsg({
        ok: r.restarting
          ? 'De app herstart nu en zet de back-up terug. Daarna moet je opnieuw inloggen.'
          : 'Klaargezet. Herstart de app om de back-up terug te zetten.',
      });
      // Na een herstart blijft de knop uit: de pagina vraagt vanzelf om opnieuw in te loggen.
      if (r.restarting) return;
      load();
    } catch (e) {
      setMsg({ error: e.message });
    }
    setAsking(null);
    setBusy(false);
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
      ${msg?.error && html` <span class="error small" role="alert">${msg.error}</span>`}
    </p>
    ${asking &&
    html`<div class="notice warn" role="alertdialog" aria-label="Back-up terugzetten">
      <p><strong>${asking} terugzetten?</strong></p>
      <p class="small">
        Alles wat na dat moment is toegevoegd verdwijnt uit de app. De huidige gegevens worden eerst bewaard als veiligheidskopie.
        De app herstart, en je logt opnieuw in met het wachtwoord en de tweestapsverificatie van toen (stond die toen uit, dan staat ze weer uit).
      </p>
      <p>
        <button class="btn btn-primary" onClick=${() => restore(asking)} disabled=${busy}>Ja, terugzetten</button>${' '}
        <button class="btn btn-ghost" onClick=${() => setAsking(null)} disabled=${busy}>Annuleren</button>
      </p>
    </div>`}
    ${data.files.length === 0
      ? html`<p class="muted small">Nog geen back-ups.</p>`
      : html`<div class="table-wrap"><table>
          <thead><tr><th>Back-up</th><th>Acties</th></tr></thead>
          <tbody>${data.files.map(
            (f) => html`<tr key=${f.name}>
              <td title=${f.name}>${fmtDateTime(f.ts)}<br /><span class="muted small">${label(f)} · ${fmtBytes(f.size)}</span></td>
              <td class="actions">
                <a class="btn btn-sm" href=${`/api/backups/${encodeURIComponent(f.name)}/download`} download=${f.name} aria-label=${`Download ${f.name}`}>Download</a>${' '}
                <button class="btn btn-sm btn-ghost" onClick=${() => setAsking(f.name)} disabled=${busy} aria-label=${`Zet ${f.name} terug`}>Terugzetten</button>
              </td>
            </tr>`,
          )}</tbody>
        </table></div>`}
  </section>`;
}
