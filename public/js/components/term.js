// Het "?"-icoontje bij een term (fase 9): één zin uitleg uit de woordenlijst.
// De uitleg verschijnt onderaan het scherm (past ook op een gsm); tik ernaast of druk Escape om te sluiten.
import { useEffect, useRef, useState } from 'preact/hooks';
import { html } from '../lib.js';
import { GLOSSARY, splitTerms } from '../glossary.js';

export function Term({ k }) {
  const t = GLOSSARY[k];
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => {
      if (e.type === 'keydown' ? e.key === 'Escape' : !ref.current?.contains(e.target)) setOpen(false);
    };
    // In de "capture"-fase, zodat een klik op een ander "?" deze uitleg ook sluit.
    document.addEventListener('click', close, true);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('click', close, true);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  if (!t) return null;
  const toggle = (e) => {
    // Niet ook de omliggende rij of uitklapper bedienen.
    e.preventDefault();
    e.stopPropagation();
    setOpen(!open);
  };
  return html`<span class="term" ref=${ref}
    ><button type="button" class="q" aria-expanded=${open} aria-label=${`Wat betekent ${t.label}?`} onClick=${toggle}>?</button>${open &&
    html`<span class="term-tip" role="status"><strong>${t.label}.</strong> ${t.text}</span>`}</span
  >`;
}

/**
 * Maakt per kaart een functie die in gewone tekst bij elke term (de eerste keer) een "?" zet.
 * Gebruik: const ex = explainer(); … html`<li>${ex(tekst)}</li>`
 */
export function explainer() {
  const seen = new Set();
  return (text) => splitTerms(text, seen).map((p) => html`${p.text}${p.key && html`<${Term} k=${p.key} />`}`);
}
