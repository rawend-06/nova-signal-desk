// Chat met Nova (fase 6): vragen over de actuele cijfers, optioneel met een foto van een grafiek.
// Het antwoord wordt op de server op de achtergrond geschreven; deze pagina haalt het op (polling).
import { useEffect, useRef, useState } from 'preact/hooks';
import { api, html, fmtAgo } from '../lib.js';

const SUGGESTIONS = [
  'Wat is het advies voor BTC en waarom?',
  'Leg de RSI van BTC eens uit',
  'Wat als BTC onder steun zakt?',
  'Welke munten zijn nu het interessantst?',
  'Hoe staat mijn crypto ervoor?',
  'Ik heb 0,5 SOL gekocht aan 180 dollar',
  'Hoe betrouwbaar is het model tot nu toe?',
  'Wat doen de agents op dit moment?',
];
const MAX_SIDE = 1280;
const POLL_MS = 2000;

/** Verkleint een foto in de browser (max. 1280 px, JPEG): sneller te versturen en te analyseren. */
async function toDataUrl(file) {
  if (!/^image\/(png|jpe?g|webp)$/i.test(file.type)) throw new Error('Kies een PNG-, JPEG- of WebP-afbeelding.');
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return canvas.toDataURL('image/jpeg', 0.85);
}

function Bubble({ m, onConfirm }) {
  const mine = m.role === 'user';
  const meta = m.meta;
  return html`<div class=${`bubble ${mine ? 'me' : 'nova'}`}>
    <div class="who small muted">${mine ? 'Jij' : '🌟 Nova'} · ${fmtAgo(m.ts)}</div>
    ${m.status === 'pending'
      ? html`<p class="muted">Nova denkt na… <span class="small">(op een gewone server-CPU kan dit een minuut duren)</span></p>`
      : html`<p class="text">${m.content}</p>`}
    ${mine && meta?.image && html`<p class="small muted">📷 met afbeelding</p>`}
    ${meta?.proposal &&
    (meta.confirmed
      ? meta.proposal.alert
        ? html`<p class="small"><a href="#/dashboard/watchlist">Bekijk de watchlist →</a></p>`
        : html`<p class="small"><a href="#/portfolio">Bekijk in Mijn crypto →</a></p>`
      : html`<button class="btn btn-primary btn-sm" onClick=${() => onConfirm(m.id)}>Bevestigen</button>`)}
    ${!mine && meta && meta.source !== 'portfolio' && meta.source !== 'watch' && m.status === 'done' &&
    html`<p class="small muted">
      ${meta.source === 'ai' ? `AI (${meta.model}${meta.durationMs ? `, ${Math.round(meta.durationMs / 1000)} s` : ''})` : 'automatisch uit de gegevens (AI niet bereikbaar)'}
      ${meta.used?.length ? ` · gebruikte gegevens: ${meta.used.join(', ')}` : ''}
      ${meta.note ? ` · ${meta.note}` : ''}
    </p>`}
  </div>`;
}

// `param` = een vooraf ingevulde vraag (knoppen in de Waarom-sectie); je verstuurt hem zelf.
export function ChatPage({ param }) {
  const [messages, setMessages] = useState([]);
  const [ai, setAi] = useState(null);
  const [text, setText] = useState(param ?? '');
  const [image, setImage] = useState(null);
  const [error, setError] = useState(null);
  const [sending, setSending] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const last = useRef(0);
  const timer = useRef(null);
  const bottom = useRef(null);
  const file = useRef(null);

  const merge = (incoming) =>
    setMessages((cur) => {
      const byId = new Map(cur.map((m) => [m.id, m]));
      for (const m of incoming) byId.set(m.id, m);
      const list = [...byId.values()].sort((a, b) => a.id - b.id);
      // Vanaf het eerste wachtende bericht blijven opvragen, zodat het antwoord verschijnt zodra het klaar is.
      const firstPending = list.find((m) => m.status === 'pending');
      last.current = firstPending ? firstPending.id - 1 : (list.at(-1)?.id ?? 0);
      return list;
    });

  const poll = async () => {
    clearTimeout(timer.current);
    try {
      const d = await api(`/chat?after=${last.current}`);
      setAi(d.ai);
      merge(d.messages);
      if (d.busy) timer.current = setTimeout(poll, POLL_MS);
    } catch (e) {
      setError(e.message);
    }
  };

  useEffect(() => {
    api('/chat')
      .then((d) => {
        setAi(d.ai);
        setLoaded(true);
        merge(d.messages);
        if (d.busy) timer.current = setTimeout(poll, POLL_MS);
      })
      .catch((e) => {
        setError(e.message);
        setLoaded(true);
      });
    return () => clearTimeout(timer.current);
  }, []);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [messages.length, messages.at(-1)?.status]);

  const busy = messages.some((m) => m.status === 'pending');

  const send = async (message) => {
    const q = (message ?? text).trim();
    if (!q || sending || busy) return;
    setSending(true);
    setError(null);
    try {
      await api('/chat', { method: 'POST', body: { message: q, ...(image ? { image } : {}) } });
      setText('');
      setImage(null);
      await poll();
    } catch (e) {
      setError(e.message);
    } finally {
      setSending(false);
    }
  };

  const pick = async (e) => {
    const f = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!f) return;
    try {
      setImage(await toDataUrl(f));
      setError(null);
    } catch (err) {
      setError(err.message);
    }
  };

  const confirmProposal = async (id) => {
    setError(null);
    try {
      await api(`/chat/${id}/confirm`, { method: 'POST' });
    } catch (e) {
      setError(e.message);
    }
    // Het bericht is ter plekke aangepast: opnieuw ophalen.
    await api('/chat').then((d) => merge(d.messages)).catch(() => {});
  };

  const clear = async () => {
    if (!confirm('Het hele gesprek wissen?')) return;
    await api('/chat', { method: 'DELETE' });
    clearTimeout(timer.current);
    last.current = 0;
    setMessages([]);
  };

  return html`
    <section class="page-head">
      <h1>Chat met Nova</h1>
      ${messages.length > 0 && html`<button class="btn btn-ghost btn-sm" onClick=${clear}>Gesprek wissen</button>`}
    </section>
    <p class="muted small">
      Nova beantwoordt vragen over de gegevens in deze app (signalen, koersen, sentiment, track record, je eigen posities). Ze verzint geen cijfers en
      geeft geen financieel advies. Een aankoop of verkoop kun je hier melden; die wordt pas opgeslagen als je bevestigt. Je gesprek blijft 90 dagen op je eigen server.
    </p>
    ${ai && !ai.up && html`<p class="notice warn">De AI (Ollama) is nu niet bereikbaar. Nova antwoordt dan met de ruwe gegevens bij je vraag. ${ai.error ?? ''}</p>`}
    ${ai?.up && ai.modelInstalled === false && html`<p class="notice warn">Het model <code>${ai.model}</code> is niet geïnstalleerd in Ollama (<code>ollama pull ${ai.model}</code>).</p>`}

    <section class="card chat">
      ${!loaded && html`<p class="muted">Laden…</p>`}
      ${loaded && messages.length === 0 &&
      html`<p class="muted">Stel een vraag of kies een voorbeeld:</p>
        <div class="filters">${SUGGESTIONS.map((s) => html`<button class="chip" disabled=${busy || sending} onClick=${() => send(s)}>${s}</button>`)}</div>`}
      <div class="bubbles" aria-live="polite">${messages.map((m) => html`<${Bubble} key=${m.id} m=${m} onConfirm=${confirmProposal} />`)}</div>
      <div ref=${bottom}></div>
    </section>

    <form class="composer" onSubmit=${(e) => { e.preventDefault(); send(); }}>
      ${error && html`<p class="error small">${error}</p>`}
      ${image && html`<div class="attach"><img src=${image} alt="Bijgevoegde afbeelding" /><button type="button" class="btn btn-ghost btn-sm" onClick=${() => setImage(null)}>Verwijder foto</button></div>`}
      <div class="composer-row">
        <input ref=${file} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange=${pick} />
        <button type="button" class="btn btn-ghost" title="Foto van een grafiek toevoegen" aria-label="Foto toevoegen" onClick=${() => file.current.click()}>📷</button>
        <textarea
          rows="1"
          maxlength="1000"
          placeholder=${image ? 'Wat wil je weten over deze afbeelding?' : 'Vraag iets aan Nova…'}
          aria-label="Je vraag"
          value=${text}
          onInput=${(e) => setText(e.currentTarget.value)}
          onKeyDown=${(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
        ></textarea>
        <button type="submit" class="btn btn-primary" disabled=${!text.trim() || sending || busy}>${busy ? 'Even geduld…' : 'Stuur'}</button>
      </div>
      ${image && html`<p class="muted small">Een afbeelding wordt door een klein AI-model beschreven. Dat is een indruk, geen analyse waar je een beslissing op baseert; cijfers uit de foto worden niet gecontroleerd.</p>`}
    </form>
  `;
}
