// Weergavevaluta (fase 11, punt 5): alles in euro met de echte wisselkoers, met de optie om dollar te tonen.
// Koersen en niveaus worden intern altijd in dollar bewaard; hier worden ze enkel voor de weergave omgerekend.
// Is er (nog) geen wisselkoers, dan tonen we eerlijk dollar in plaats van te gokken.
import { money } from '../explain/why.js';

const KEY = 'display_currency';
export const CURRENCIES = ['EUR', 'USD'];

export function createCurrency({ settings, marketRepo }) {
  const chosen = () => (settings.get(KEY, 'EUR') === 'USD' ? 'USD' : 'EUR');

  /** { code, rate, convert(usd), num(usd), price(usd) } voor dit moment. */
  function view() {
    const rate = marketRepo.latestEurRate()?.eurPerUsd ?? null;
    const code = chosen() === 'EUR' && rate > 0 ? 'EUR' : 'USD';
    const convert = (usd) => (usd == null || code === 'USD' ? usd : usd * rate);
    const num = (usd) => (usd == null ? '—' : money(convert(usd)));
    return { code, rate, convert, num, price: (usd) => `${num(usd)} ${code}` };
  }

  return { chosen, view, set: (code) => settings.set(KEY, code === 'USD' ? 'USD' : 'EUR') };
}
