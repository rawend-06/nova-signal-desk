// Tabbladen binnen een pagina (links, zodat "terug" gewoon werkt).
import { html } from '../lib.js';

export function Tabs({ label, base, tabs, active }) {
  return html`<nav class="filters" aria-label=${label}>
    ${tabs.map((t) => html`<a class=${`chip ${t.key === active ? 'on' : ''}`} aria-current=${t.key === active ? 'page' : null} href=${t.key ? `${base}/${t.key}` : base}>${t.label}</a>`)}
  </nav>`;
}
