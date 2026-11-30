// Duimpje omhoog/omlaag bij een signaal (fase 8), met optioneel een korte opmerking.
// Nogmaals op dezelfde duim drukken = je feedback weghalen.
import { useState } from 'preact/hooks';
import { api, html } from '../lib.js';

export function Feedback({ signalId, initial = null, compact = false }) {
  const [fb, setFb] = useState(initial);
  const [comment, setComment] = useState(initial?.comment ?? '');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const send = async (vote, text = comment) => {
    setBusy(true);
    setError(null);
    try {
      if (vote == null) {
        await api(`/feedback/${signalId}`, { method: 'DELETE' });
        setFb(null);
        setComment('');
        setEditing(false);
      } else {
        const d = await api(`/feedback/${signalId}`, { method: 'PUT', body: { vote, ...(text.trim() ? { comment: text.trim() } : {}) } });
        setFb(d.feedback);
        if (!compact && !fb) setEditing(true); // na een eerste duim: kans om iets te noteren
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const press = (vote) => send(fb?.vote === vote ? null : vote);

  const thumbs = html`<span class="fb">
    <button class=${`fb-btn ${fb?.vote === 1 ? 'on up' : ''}`} disabled=${busy} onClick=${() => press(1)} aria-pressed=${fb?.vote === 1}
      title="Goed signaal" aria-label="Duim omhoog voor dit signaal">👍</button>
    <button class=${`fb-btn ${fb?.vote === -1 ? 'on down' : ''}`} disabled=${busy} onClick=${() => press(-1)} aria-pressed=${fb?.vote === -1}
      title="Slecht signaal" aria-label="Duim omlaag voor dit signaal">👎</button>
  </span>`;
  if (compact) return html`${thumbs}${error && html`<span class="error small"> ${error}</span>`}`;

  return html`<div class="fb-box">
    <div class="fb-row">
      <span class="small muted">Wat vind je van dit signaal?</span>
      ${thumbs}
      ${fb && !editing && html`<button class="btn btn-ghost btn-sm" onClick=${() => setEditing(true)}>${fb.comment ? 'Opmerking wijzigen' : 'Opmerking toevoegen'}</button>`}
    </div>
    ${fb?.comment && !editing && html`<p class="small muted">Jouw opmerking: ${fb.comment}</p>`}
    ${editing &&
    html`<form class="fb-row" onSubmit=${(e) => { e.preventDefault(); send(fb.vote).then(() => setEditing(false)); }}>
      <input class="fb-input" maxLength="280" placeholder="Korte opmerking (optioneel)" value=${comment} onInput=${(e) => setComment(e.currentTarget.value)} />
      <button class="btn btn-sm" disabled=${busy}>Bewaren</button>
      <button type="button" class="btn btn-ghost btn-sm" onClick=${() => setEditing(false)}>Klaar</button>
    </form>`}
    <p class="small muted">Je feedback helpt Nova leren, maar weegt minder dan wat de koers echt deed.</p>
    ${error && html`<p class="error small">${error}</p>`}
  </div>`;
}
