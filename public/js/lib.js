// Gedeelde hulpmiddelen voor de front-end: html-templates, API-client en opmaak.
import { h } from 'preact';
import htm from 'htm';

export const html = htm.bind(h);

// ── API ──
let csrfToken = null;
export const setCsrfToken = (t) => {
  csrfToken = t;
};

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error ?? `Fout ${status}`);
    this.status = status;
    this.body = body;
  }
}

export async function api(path, { method = 'GET', body } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && csrfToken) headers['X-CSRF-Token'] = csrfToken;
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, { error: 'Geen verbinding met de server.' });
  }
  const data = res.headers.get('content-type')?.includes('application/json') ? await res.json() : null;
  if (!res.ok) {
    if (res.status === 401 && path !== '/auth/login' && path !== '/auth/me')
      window.dispatchEvent(new CustomEvent('nova:unauthorized'));
    throw new ApiError(res.status, data);
  }
  return data;
}

// ── Opmaak (Nederlands, tijdzone Europe/Brussels) ──
const TZ = 'Europe/Brussels';
const dtf = new Intl.DateTimeFormat('nl-BE', { dateStyle: 'short', timeStyle: 'short', timeZone: TZ });
const rtf = new Intl.RelativeTimeFormat('nl', { numeric: 'auto' });

export const fmtDateTime = (ms) => (ms ? dtf.format(new Date(ms)) : '—');

export function fmtAgo(ms) {
  if (!ms) return 'nooit';
  const diff = (ms - Date.now()) / 1000;
  const abs = Math.abs(diff);
  if (abs < 45) return diff < 0 ? 'zonet' : 'zo meteen';
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  return rtf.format(Math.round(diff / 86400), 'day');
}

export function fmtDuration(ms) {
  if (ms == null) return '—';
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1).replace('.', ',')} s`;
  return `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`;
}

export function fmtBytes(b) {
  if (b == null) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (b >= 1024 && i < units.length - 1) {
    b /= 1024;
    i++;
  }
  return `${b.toFixed(i >= 3 ? 1 : 0).replace('.', ',')} ${units[i]}`;
}

export const fmtPrice = (p) => {
  if (p == null) return '—';
  if (p >= 100) return p.toLocaleString('nl-BE', { maximumFractionDigits: 0 });
  if (p >= 1) return p.toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return p.toLocaleString('nl-BE', { maximumSignificantDigits: 3 });
};
// ── Weergavevaluta (standaard euro) ──
// Koersen komen in dollar van de server; bedragen van je portfolio in euro. Hier worden ze omgerekend.
const CURRENCY_KEY = 'nova.currency';
let currency = { code: 'USD', rate: null };
try {
  currency = { ...currency, ...JSON.parse(localStorage.getItem(CURRENCY_KEY) ?? '{}') };
} catch {
  /* geen opslag */
}
export function setCurrency(next) {
  currency = { code: next.code === 'EUR' && next.eurPerUsd > 0 ? 'EUR' : 'USD', rate: next.eurPerUsd ?? null };
  try {
    localStorage.setItem(CURRENCY_KEY, JSON.stringify(currency));
  } catch {
    /* geen opslag */
  }
}
export const priceUnit = () => currency.code;
export const priceSymbol = () => (currency.code === 'EUR' ? '€' : '$');
/** Een dollarkoers in de gekozen valuta (getal). */
export const convertUsd = (v) => (v == null || currency.code === 'USD' ? v : v * currency.rate);
/** Een dollarkoers in de gekozen valuta, als tekst zonder eenheid. */
export const fmtUsd = (v) => fmtPrice(convertUsd(v));
/** Een eurobedrag in de gekozen valuta, met teken. */
export function fmtMoney(eurValue) {
  const usd = currency.code === 'USD' && currency.rate > 0;
  const symbol = usd ? '$' : '€';
  if (eurValue == null) return `${symbol} —`;
  const v = usd ? eurValue / currency.rate : eurValue;
  return `${symbol} ${v.toLocaleString('nl-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export const fmtPct = (v) =>
  v == null ? '—' : `${v > 0 ? '+' : ''}${v.toLocaleString('nl-BE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
export const tone = (v) => (v > 0 ? 'pos' : v < 0 ? 'neg' : '');

export const STATUS_LABELS = {
  ok: { text: 'OK', tone: 'good' },
  partial: { text: 'Gedeeltelijk', tone: 'warn' },
  running: { text: 'Bezig', tone: 'info' },
  failed: { text: 'Mislukt', tone: 'bad' },
  error: { text: 'Fout', tone: 'bad' },
  timeout: { text: 'Time-out', tone: 'bad' },
  skipped: { text: 'Overgeslagen', tone: 'warn' },
  disabled: { text: 'Uit', tone: 'muted' },
  invalid: { text: 'Ongeldig', tone: 'bad' },
};

export function StatusBadge({ status }) {
  const s = STATUS_LABELS[status] ?? { text: status ?? '—', tone: 'muted' };
  return html`<span class="badge badge-${s.tone}">${s.text}</span>`;
}
